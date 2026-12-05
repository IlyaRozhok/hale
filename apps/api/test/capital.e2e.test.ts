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
 * touched; reading (`GET /today`, `GET /capital`) writes nothing. The total is the rule of domain/capital.ts (the
 * owner's decision of 5 December): own money, the credit card's debt inside it once, plus money set aside, less what is
 * left to repay of every loan taken — not only the loans the limit counts at the moment.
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
  patch: (p: string, b: object = {}) => request(http()).patch(p).set("Authorization", auth).send(b),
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
interface LimitParts { own: number; borrowed: number; obligationsDue: number; free: number; dailyLimit: number }
const limitParts = async (date = TODAY): Promise<LimitParts> =>
  ((await ds.query(`SELECT parts FROM daily_snapshots WHERE local_date=$1`, [date])) as { parts: LimitParts }[])[0]!.parts;
const partsOwn = async (date = TODAY): Promise<number> => (await limitParts(date)).own;
/** The day's limit rows as stored, parts and all. */
const limitRows = async (): Promise<string[]> =>
  ((await ds.query(`SELECT row_to_json(d)::text AS r FROM daily_snapshots d ORDER BY local_date`)) as { r: string }[]).map((x) => x.r);

async function tx(accountId: number, amount: number, type: string, over: { date?: string; needsLabel?: boolean; description?: string; mcc?: number } = {}): Promise<number> {
  seq++;
  const date = over.date ?? TODAY;
  return (
    await ds.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, needs_label, mcc, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,'{}') RETURNING id`,
      [`tx-${seq}`, accountId, `${date}T08:00:00Z`, date, over.description ?? "x", amount, type, over.needsLabel ?? false, over.mcc ?? null],
    )
  )[0].id;
}
/** An income expected on `on`; `receivedAt` marks it received by the owner's hand at that moment. */
async function income(on: string, receivedAt: string | null = null): Promise<void> {
  const exp = (
    await ds.query(
      `INSERT INTO expected_incomes (source, pays_fop_tax, crypto, amount, currency, window_start_day, window_end_day) VALUES ('fop', true, false, 500000,'UAH',1,28) RETURNING id`,
    )
  )[0].id;
  await ds.query(`INSERT INTO income_events (expected_income_id, period, expected_on, status, received_at) VALUES ($1,$2,$3,$4,$5)`, [
    exp, on.slice(0, 7), on, receivedAt ? "received" : "expected", receivedAt,
  ]);
}
/** A monthly bank loan from a bank row (`kind` 'other'), with no return date. */
async function bankLoan(card: number, amount: number, on: string): Promise<void> {
  const t = await tx(card, amount, "loan_in", { date: on });
  await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, kind) VALUES ($1,$2,$3,'other')`, [amount, on, t]);
}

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
    // Partly repaid: what is left of it is owed.
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (300000, '2026-10-20', 100000)`);
    // Fully repaid: nothing is owed.
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount, repaid_at) VALUES (700000, '2026-10-21', 700000, '2026-10-25T10:00:00Z')`);
    // Taken before tracking began and not repaid: never in the limit, and owed all the same.
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (900000, '2025-12-01')`);
  }
  const OWED = 200_000 + 900_000;

  it("are stored apart from own money", async () => {
    await fixture();
    await ensure();
    const r = (await rows())[0]!;
    expect(r).toMatchObject({ cards: -500_000, fop: 300_000, binance: 0, cash: 0, set_aside: 1_000_000 + 4_150_000, credit_used: 500_000, loans: OWED });
    // Own money is the limit's, used credit included.
    expect(r.cards + r.fop + r.binance + r.cash).toBe(await partsOwn());
    expect(r.items).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: -500_000 },
      { group: "own", kind: "fop", name: "Счёт ФОП", uah: 300_000 },
      { group: "setAside", kind: "jar", name: "На отпуск", uah: 1_000_000 },
      { group: "setAside", kind: "manual", name: "Депозит", uah: 4_150_000 },
    ]);
  });

  it("GET /capital gives the day with its total: own money plus set aside less the loans, the card's debt counted once", async () => {
    await fixture();
    await ensure();
    expect(await days(TODAY, TODAY)).toEqual([
      {
        date: TODAY, cards: -500_000, fop: 300_000, binance: 0, cash: 0, setAside: 5_150_000, creditUsed: 500_000, loans: OWED,
        total: -500_000 + 300_000 + 5_150_000 - OWED,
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

describe("what is owed is every loan taken and not repaid, not only the loans the limit counts", () => {
  it("a monthly bank loan with no return date is owed the same before and after the income that takes it out of the limit", async () => {
    const card = await account("black", 5_000_000);
    await bankLoan(card, 500_000, "2026-10-25");
    await income(TODAY);
    at(`${YESTERDAY}T10:00:00Z`);
    await ensure();
    // The day before the income the limit holds the loan back too.
    expect((await limitParts(YESTERDAY)).borrowed).toBe(500_000);

    // The income comes: the limit lets the loan go (Б7), nothing was repaid, and the money is still on the card.
    await ds.query(`UPDATE income_events SET status='received', received_at=$1`, [`${TODAY}T07:00:00Z`]);
    at(`${TODAY}T10:00:00Z`);
    await ensure();
    expect((await limitParts(TODAY)).borrowed).toBe(0);
    expect(await rows()).toMatchObject([
      { date: YESTERDAY, cards: 5_000_000, loans: 500_000 },
      { date: TODAY, cards: 5_000_000, loans: 500_000 },
    ]);
    const [before, after] = await days(YESTERDAY, TODAY);
    expect(before!.total).toBe(4_500_000);
    expect(after!.total).toBe(before!.total);
  });

  it("a person's loan with a return date after the next income is owed from the day it is taken, while the limit does not reserve it yet", async () => {
    await account("black", 1_000_000);
    await income("2026-11-12");
    await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (200000, $1, '2026-11-20')`, [TODAY]);
    await ensure();
    expect(await limitParts()).toMatchObject({ borrowed: 0, obligationsDue: 0, free: 1_000_000 });
    expect(await rows()).toMatchObject([{ date: TODAY, cards: 1_000_000, loans: 200_000 }]);
    expect((await days(TODAY, TODAY))[0]!.total).toBe(800_000);
  });

  it("the day's limit and its parts are the same with these loans and without them", async () => {
    const card = await account("black", 5_000_000);
    await income("2026-10-20", "2026-10-20T09:00:00Z");
    await income("2026-11-12");
    const fixedWith = async (loans: boolean): Promise<{ limit: string[]; owed: number }> => {
      await ds.query(`TRUNCATE loans, daily_snapshots, capital_snapshots RESTART IDENTITY CASCADE`);
      if (loans) {
        await bankLoan(card, 500_000, "2026-10-05"); // monthly, from before the last income
        await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (200000, '2026-10-25', '2026-11-20')`); // due after the income
        await ds.query(`INSERT INTO loans (amount, received_on) VALUES (900000, '2025-12-01')`); // before tracking
      }
      await ensure();
      return { limit: await limitRows(), owed: (await rows())[0]!.loans };
    };
    const without = await fixedWith(false);
    const withLoans = await fixedWith(true);
    expect(without.owed).toBe(0);
    expect(withLoans.owed).toBe(500_000 + 200_000 + 900_000);
    expect(withLoans.limit).toEqual(without.limit);
  });

  it("a bank loan credited to a card in its credit limit is not counted twice: the card's debt falls by it, the loan is owed", async () => {
    // A card with a ₴30,000 limit and ₴20,000 on it: −₴10,000 of own money.
    const card = await account("black", 2_000_000, { creditLimit: 3_000_000 });
    await ensure();
    expect((await days(TODAY, TODAY))[0]).toMatchObject({ cards: -1_000_000, creditUsed: 1_000_000, loans: 0, total: -1_000_000 });
    // «Кредит до завтра» of ₴5,000 comes as an incoming row: the balance rises by it, and the loan is on record.
    await bankLoan(card, 500_000, TODAY);
    await setBalance(card, 2_500_000);
    await ensure();
    // Borrowing changes nothing in the total: ₴5,000 more on the card, ₴5,000 owed.
    expect((await days(TODAY, TODAY))[0]).toMatchObject({ cards: -500_000, creditUsed: 500_000, loans: 500_000, total: -1_000_000 });
  });

  it("a loan given to someone lowers own money by what left the card and changes nothing else: no part holds what is owed to the person", async () => {
    const card = await account("black", 1_000_000);
    await ensure();
    const was = (await days(TODAY, TODAY))[0]!;
    // ₴3,000 lent: the money left the card, and the operation is typed as a loan given.
    await tx(card, -300_000, "loan_out");
    await setBalance(card, 700_000);
    await ensure();
    const now = (await days(TODAY, TODAY))[0]!;
    expect(now).toMatchObject({ cards: 700_000, loans: 0, setAside: 0, total: 700_000 });
    expect(Object.keys(now).sort()).toEqual(Object.keys(was).sort());
    expect(Object.keys(now).sort()).toEqual(["binance", "cards", "cash", "creditUsed", "date", "fop", "items", "loans", "setAside", "total", "writtenAt"]);
  });
});

describe("the owner's check: a credit card, an open loan and hryvnias exchanged for Solana", () => {
  it("the card's debt and the loan are each counted once; the exchange leaves the total as it was once the asset is entered", async () => {
    // A card with a ₴30,000 limit and ₴20,000 on it; Solana kept by hand as $500 at ₴40; ₴5,000 left of a loan taken.
    const card = await account("black", 2_000_000, { creditLimit: 3_000_000 });
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 40)`);
    const solana = (
      await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Solana', 50000, 'USD', false) RETURNING id`)
    )[0].id as number;
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (800000, '2026-10-20', 300000)`);
    const day = async () => (await days(TODAY, TODAY))[0]!;

    // (i) Before the exchange.
    await ensure();
    const i = await day();
    expect(i).toMatchObject({ cards: -1_000_000, fop: 0, binance: 0, cash: 0, setAside: 2_000_000, creditUsed: 1_000_000, loans: 500_000, total: 500_000 });
    // The card's debt is inside own money, the limit's own money, and nowhere else: not in the loans, not taken off again.
    expect(i.cards + i.fop + i.binance + i.cash).toBe(await partsOwn());
    expect(i.total).toBe(i.cards + i.fop + i.binance + i.cash + i.setAside - i.loans);
    expect(i.items).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: -1_000_000 },
      { group: "setAside", kind: "manual", name: "Solana", uah: 2_000_000 },
    ]);

    // (ii) ₴4,000 leave the card to buy Solana; the owner answers «Это мой счёт». The Solana balance is not raised yet.
    const transfer = await tx(card, -400_000, "person_transfer", { needsLabel: true, description: "545708****4563", mcc: 4829 });
    await setBalance(card, 1_600_000);
    const asked = ((await api.get("/today").expect(200)).body.questions as { id: string; kind: string }[]).find((q) => q.kind === "recipient_label")!;
    await api.post("/recipients/label", { counterKey: asked.id.split(":")[1], label: "own_account" }).expect(201);
    expect(await ds.query(`SELECT type FROM transactions WHERE id=$1`, [transfer])).toEqual([{ type: "own_transfer" }]);
    at(`${TODAY}T10:15:00Z`);
    await ensure();
    const ii = await day();
    expect(ii).toMatchObject({ cards: -1_400_000, setAside: 2_000_000, creditUsed: 1_400_000, loans: 500_000, total: 100_000 });
    // A dip of exactly the transfer: not a loss, the asset is simply not entered yet.
    expect(ii.total).toBe(i.total - 400_000);

    // (iii) The Solana balance is raised by the same value: $100 at ₴40.
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 60_000 }).expect(200);
    at(`${TODAY}T10:30:00Z`);
    await ensure();
    const iii = await day();
    expect(iii).toMatchObject({ cards: -1_400_000, setAside: 2_400_000, creditUsed: 1_400_000, loans: 500_000, total: 500_000 });
    expect(iii.total).toBe(i.total);
    // One row for the day throughout: each moment replaced the one before.
    expect(await rows()).toHaveLength(1);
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
