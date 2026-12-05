import type { INestApplication } from "@nestjs/common";
import { capitalDto, type CapitalDayDto } from "@hale/contracts";
import request from "supertest";
import { DataSource as DS, type DataSource } from "typeorm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigratedDatabase, createTestApp, TEST_PASSWORD } from "./app";
import { NotificationsService } from "../src/notifications/notifications.service";
import { Clock } from "../src/time/clock";
import { LimitService } from "../src/today/limit.service";
import { TodayService } from "../src/today/today.service";

/**
 * Task К1: all the money by day. Wherever the day is fixed (the single recalculation point of Б3 and Б4), the day's
 * row of `capital_snapshots` is written or replaced with the latest figures, by kind; a past day's row is never
 * touched; reading (`GET /today`, `GET /capital`) writes nothing. The total is the rule of domain/capital.ts.
 */

let app: INestApplication;
let ds: DataSource;
let auth: string;
let clock: Clock;
let seq = 0;

const http = () => app.getHttpServer();
const api = {
  get: (p: string) => request(http()).get(p).set("Authorization", auth),
  post: (p: string, b: object = {}) => request(http()).post(p).set("Authorization", auth).send(b),
};
const at = (iso: string) => {
  clock.fixed = new Date(iso);
};
const YESTERDAY = "2026-11-01";
const TODAY = "2026-11-02";

beforeAll(async () => {
  const url = await createMigratedDatabase();
  ds = new DS({ type: "postgres", url });
  await ds.initialize();
  app = await createTestApp(url);
  clock = app.get(Clock);
  const login = await request(http()).post("/auth/login").send({ password: TEST_PASSWORD, deviceName: "t" });
  auth = `Bearer ${login.body.token as string}`;
});
afterAll(async () => {
  await app.close();
  await ds.destroy();
});
beforeEach(async () => {
  await ds.query(
    `TRUNCATE jobs, rules, transactions, accounts, fx_rates, income_events, expected_incomes, scheduled_payments,
              recurring_payments, manual_balances, loans, bridge_plans, daily_snapshots, capital_snapshots, goals, cash_cards,
              payment_links, notifications_log
     RESTART IDENTITY CASCADE`,
  );
  await ds.query(
    `UPDATE settings SET lifestyle_cap=100000000, food_floor=45000, tax_rate_bp=600, esv_quarter=0, limit_visual='mercury',
                         cash_start=NULL, cash_started_at=NULL, last_sync_at=NULL, last_contact_at=NULL, tracking_start='2026-01-01'`,
  );
  at(`${TODAY}T10:00:00Z`);
});
afterEach(() => {
  clock.fixed = null;
});

async function account(kind: string, balance: number, over: { creditLimit?: number; title?: string } = {}): Promise<number> {
  seq++;
  return (
    await ds.query(
      `INSERT INTO accounts (external_id, kind, currency, balance, credit_limit, title) VALUES ($1,$2,'UAH',$3,$4,$5) RETURNING id`,
      [`acc-${seq}`, kind, balance, over.creditLimit ?? 0, over.title ?? null],
    )
  )[0].id;
}
const setBalance = (id: number, balance: number) => ds.query(`UPDATE accounts SET balance=$2 WHERE id=$1`, [id, balance]);
const usdRate = () => ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.5)`);

interface Row {
  date: string; cards: number; fop: number; binance: number; cash: number; set_aside: number; credit_used: number; loans: number;
  items: { group: string; kind: string; name: string; uah: number }[]; written_at: Date;
}
const rows = async (): Promise<Row[]> =>
  ds.query(
    `SELECT local_date::text AS date, cards::float8 AS cards, fop::float8 AS fop, binance::float8 AS binance, cash::float8 AS cash,
            set_aside::float8 AS set_aside, credit_used::float8 AS credit_used, loans::float8 AS loans, items, written_at
       FROM capital_snapshots ORDER BY local_date`,
  );
/** Every row as stored, to see that nothing at all moved. */
const raw = async (): Promise<string[]> =>
  ((await ds.query(`SELECT row_to_json(c)::text AS r FROM capital_snapshots c ORDER BY local_date`)) as { r: string }[]).map((x) => x.r);
const partsOwn = async (date = TODAY): Promise<number> =>
  ((await ds.query(`SELECT parts FROM daily_snapshots WHERE local_date=$1`, [date])) as { parts: { own: number } }[])[0]!.parts.own;

const ensure = () => app.get(TodayService).ensureSnapshot();
const days = async (from: string, to: string): Promise<CapitalDayDto[]> => {
  const r = await api.get(`/capital?from=${from}&to=${to}`).expect(200);
  const parsed = capitalDto.safeParse(r.body);
  expect(parsed.success).toBe(true);
  return r.body.days;
};

describe("fixing the day writes the day's money", () => {
  it("by kind, with the same own money the day's limit parts hold", async () => {
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await account("white", 200_000);
    await account("fop", 300_000);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 10000, 'USD')`);
    await usdRate();
    await api.post("/cash/start", { amount: 50_000 }).expect(201);
    await ensure();

    const all = await rows();
    expect(all).toHaveLength(1);
    const r = all[0]!;
    expect(r).toMatchObject({ date: TODAY, cards: 1_200_000, fop: 300_000, binance: 415_000, cash: 50_000, set_aside: 0, credit_used: 0, loans: 0 });
    expect(r.cards + r.fop + r.binance + r.cash).toBe(await partsOwn());
    expect(r.written_at.toISOString()).toBe(`${TODAY}T10:00:00.000Z`);
    expect(r.items).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: 1_000_000 },
      { group: "own", kind: "white", name: "Белая карта", uah: 200_000 },
      { group: "own", kind: "fop", name: "Счёт ФОП", uah: 300_000 },
      { group: "own", kind: "cash", name: "Наличные", uah: 50_000 },
      { group: "own", kind: "binance", name: "Binance", uah: 415_000 },
    ]);
  });

  it("the 15-minute job writes it too, so a day the server runs has its row", async () => {
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await app.get(NotificationsService).tick();
    expect(await rows()).toMatchObject([{ date: TODAY, cards: 1_000_000 }]);
  });

  it("a second recalculation the same day replaces the row with the latest figures; the day's limit stays the morning's", async () => {
    const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await ensure();
    expect(await rows()).toMatchObject([{ date: TODAY, cards: 1_000_000 }]);

    // Money arrives on its own: the limit keeps its morning figures, the day's money is the latest.
    await setBalance(card, 4_700_000);
    at(`${TODAY}T10:15:00Z`);
    await ensure();
    let all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ date: TODAY, cards: 1_700_000 });
    expect(all[0]!.written_at.toISOString()).toBe(`${TODAY}T10:15:00.000Z`);
    expect(await partsOwn()).toBe(1_000_000);

    // A change by the person's hand goes through LimitService: the same write.
    await setBalance(card, 4_500_000);
    at(`${TODAY}T11:00:00Z`);
    await app.get(LimitService).invalidate("settings");
    all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ date: TODAY, cards: 1_500_000 });
    expect(all[0]!.written_at.toISOString()).toBe(`${TODAY}T11:00:00.000Z`);
  });

  it("yesterday's row is not touched by today's recalculations", async () => {
    const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
    at(`${YESTERDAY}T21:30:00Z`); // 23:30 in Kyiv
    await ensure();
    const was = await raw();
    expect(was).toHaveLength(1);

    await setBalance(card, 3_900_000);
    at(`${YESTERDAY}T22:05:00Z`); // 00:05 in Kyiv: the next day
    await ensure();
    await app.get(LimitService).invalidate("settings");
    const now = await raw();
    expect(now).toHaveLength(2);
    expect(now[0]).toBe(was[0]);
    expect(await rows()).toMatchObject([{ date: YESTERDAY, cards: 1_000_000 }, { date: TODAY, cards: 900_000 }]);
  });
});

describe("money set aside and what is owed", () => {
  /** A card ₴5,000 into its credit limit, a jar and a dollar deposit set aside, ₴2,000 still owed on a loan. */
  async function fixture(): Promise<void> {
    await account("black", 2_500_000, { creditLimit: 3_000_000 });
    await account("fop", 300_000);
    await account("jar", 1_000_000, { title: "На отпуск" });
    await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Депозит', 100000, 'USD', false)`);
    await usdRate();
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (300000, '2026-10-20', 100000)`);
    // Repaid, and taken before tracking began: neither is owed in the server's books.
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_at) VALUES (700000, '2026-10-21', '2026-10-25T10:00:00Z')`);
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (900000, '2025-12-01')`);
  }

  it("are stored apart from own money", async () => {
    await fixture();
    await ensure();
    const r = (await rows())[0]!;
    expect(r).toMatchObject({ cards: -500_000, fop: 300_000, binance: 0, cash: 0, set_aside: 1_000_000 + 4_150_000, credit_used: 500_000, loans: 200_000 });
    // Own money is the limit's, used credit included.
    expect(r.cards + r.fop + r.binance + r.cash).toBe(await partsOwn());
    expect(r.items).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: -500_000 },
      { group: "own", kind: "fop", name: "Счёт ФОП", uah: 300_000 },
      { group: "setAside", kind: "jar", name: "На отпуск", uah: 1_000_000 },
      { group: "setAside", kind: "manual", name: "Депозит", uah: 4_150_000 },
    ]);
  });

  it("GET /capital gives the day with its total: own money plus set aside less the loans, the used credit taken off once", async () => {
    await fixture();
    await ensure();
    expect(await days(TODAY, TODAY)).toEqual([
      {
        date: TODAY, cards: -500_000, fop: 300_000, binance: 0, cash: 0, setAside: 5_150_000, creditUsed: 500_000, loans: 200_000,
        total: -500_000 + 300_000 + 5_150_000 - 200_000,
        items: [
          { group: "own", kind: "black", name: "Чёрная карта", uah: -500_000 },
          { group: "own", kind: "fop", name: "Счёт ФОП", uah: 300_000 },
          { group: "setAside", kind: "jar", name: "На отпуск", uah: 1_000_000 },
          { group: "setAside", kind: "manual", name: "Депозит", uah: 4_150_000 },
        ],
        writtenAt: `${TODAY}T10:00:00.000Z`,
      },
    ]);
  });
});

describe("GET /capital", () => {
  const stored = (date: string, cards: number) =>
    ds.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at)
       VALUES ($1,$2,0,0,0,0,0,0,$3)`,
      [date, cards, `${date}T20:00:00Z`],
    );

  it("needs the owner's sign-in", async () => {
    await request(http()).get(`/capital?from=${TODAY}&to=${TODAY}`).expect(401);
  });

  it("gives the days of the span that have rows, both ends counted, oldest first, today's included", async () => {
    await stored("2026-10-29", 100);
    await stored("2026-10-30", 200);
    await stored(YESTERDAY, 300);
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await ensure();

    expect((await days("2026-10-30", TODAY)).map((d) => [d.date, d.total])).toEqual([["2026-10-30", 200], [YESTERDAY, 300], [TODAY, 1_000_000]]);
    expect((await days("2026-10-01", "2026-10-29")).map((d) => d.date)).toEqual(["2026-10-29"]);
    // A span with no rows, and one that reaches past today, are simply what is there.
    expect(await days("2026-09-01", "2026-09-30")).toEqual([]);
    expect((await days(TODAY, "2026-12-31")).map((d) => d.date)).toEqual([TODAY]);
    // The longest span allowed: 400 days, both ends counted.
    expect((await days("2025-09-29", TODAY)).map((d) => d.date)).toEqual(["2026-10-29", "2026-10-30", YESTERDAY, TODAY]);
  });

  it("rejects a bad span", async () => {
    for (const q of [
      "",
      `?from=${TODAY}`,
      `?to=${TODAY}`,
      `?from=${TODAY}&to=${YESTERDAY}`,
      `?from=2025-09-28&to=${TODAY}`, // 401 days
      `?from=2026-02-30&to=2026-03-01`,
      `?from=2026-11&to=2026-12`,
      `?from=${TODAY}&to=${TODAY}&limit=5`,
    ]) {
      expect((await api.get(`/capital${q}`)).status, q).toBe(400);
    }
  });
});

describe("reading writes nothing", () => {
  it("GET /today on a day not fixed yet leaves no row, and GET /capital answers with no days", async () => {
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await api.get("/today").expect(200);
    expect(await days(TODAY, TODAY)).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("GET /today and GET /capital leave a fixed day's row as it is, whatever the money is now", async () => {
    const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await ensure();
    const was = await raw();
    await setBalance(card, 100);
    at(`${TODAY}T12:00:00Z`);
    await api.get("/today").expect(200);
    await days(TODAY, TODAY);
    expect(await raw()).toEqual(was);
  });
});
