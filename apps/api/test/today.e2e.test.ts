import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { DataSource as DS, type DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigratedDatabase, createTestApp, TEST_PASSWORD } from "./app";
import { applySeed, parseSeed } from "../../../scripts/seed-private";
import { PlanService } from "../src/plan/plan.service";
import { Clock } from "../src/time/clock";
import { TodayService } from "../src/today/today.service";
import { ReclassifyService } from "../src/transactions/reclassify.service";
import { shortDate } from "../src/domain/text-format";
import { shelvesDto, type ShelvesDto, type TodayDto, weekSpendDto, type WeekSpendDto } from "@hale/contracts";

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
  delete: (p: string) => request(http()).delete(p).set("Authorization", auth),
};
const at = (iso: string) => {
  clock.fixed = new Date(iso);
};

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
    `TRUNCATE jobs, rules, transactions, accounts, fx_rates, income_events, expected_incomes,
              scheduled_payments, recurring_payments, manual_balances, loans, bridge_plans, daily_snapshots, goals
     RESTART IDENTITY CASCADE`,
  );
  await ds.query(
    `UPDATE settings SET lifestyle_cap=100000000, food_floor=45000, tax_rate_bp=600, esv_quarter=0, cash_start=NULL, cash_started_at=NULL, last_sync_at=NULL, last_contact_at=NULL, tracking_start='2026-01-01', income_added_at=NULL`,
  );
  at("2026-11-02T10:00:00Z");
});

async function account(kind: string, balance: number, over: { currency?: string; creditLimit?: number } = {}): Promise<number> {
  seq++;
  return (
    await ds.query(
      `INSERT INTO accounts (external_id, kind, currency, balance, credit_limit) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [`acc-${seq}`, kind, over.currency ?? "UAH", balance, over.creditLimit ?? 0],
    )
  )[0].id;
}
const setBalance = (id: number, balance: number) => ds.query(`UPDATE accounts SET balance=$2 WHERE id=$1`, [id, balance]);

async function tx(
  accountId: number,
  amount: number,
  type: string,
  over: { date?: string; needsLabel?: boolean; counter?: string | null; description?: string } = {},
): Promise<number> {
  seq++;
  const date = over.date ?? "2026-11-02";
  return (
    await ds.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, counter_name, amount, amount_uah, type, needs_label, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,'{}') RETURNING id`,
      [`tx-${seq}`, accountId, `${date}T10:00:00Z`, date, over.description ?? "x", over.counter ?? null, amount, type, over.needsLabel ?? false],
    )
  )[0].id;
}

/** Expected income plus its event on the given day. */
async function income(source: "fop" | "usdc", on: string, over: { status?: string; start?: number; end?: number } = {}): Promise<number> {
  const exp = (
    await ds.query(
      `INSERT INTO expected_incomes (source, pays_fop_tax, crypto, amount, currency, window_start_day, window_end_day) VALUES ($1,$1='fop',$1='usdc',$2,$3,$4,$5) RETURNING id`,
      [source, 500_000, source === "usdc" ? "USD" : "UAH", over.start ?? 15, over.end ?? 25],
    )
  )[0].id;
  return (
    await ds.query(
      `INSERT INTO income_events (expected_income_id, period, expected_on, status) VALUES ($1,$2,$3,$4) RETURNING id`,
      [exp, on.slice(0, 7), on, over.status ?? "expected"],
    )
  )[0].id;
}
const payment = (name: string, amount: number, due: string, kind = "obligation") =>
  ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ($1,$2,$3,'UAH',$4)`, [kind, name, amount, due]);

/** The day's row is written by the jobs, never by a read (task Б3); `snapshot.e2e.test.ts` checks that. */
const fix = () => app.get(TodayService).ensureSnapshot();
/** What the owner sees: the 15-minute job has fixed the day, then the app read it. */
const today = async () => {
  await fix();
  return (await api.get("/today").expect(200)).body;
};

describe("auth", () => {
  it("requires a token", async () => {
    await request(http()).get("/today").expect(401);
    await request(http()).post("/bridge").send({ dailyAmount: 1 }).expect(401);
  });
});

describe("limit calendar", () => {
  const limit = (date: string, amount: number) => ds.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ($1,$2,'normal')`, [date, amount]);
  const month = async (m: string) => (await api.get(`/today/calendar?month=${m}`).expect(200)).body;

  it("rejects a bad month and requires a token", async () => {
    await api.get("/today/calendar?month=2026-13").expect(400);
    await api.get("/today/calendar").expect(400);
    await request(http()).get("/today/calendar?month=2026-11").expect(401);
  });

  it("colours each past day from its fixed limit and what counted against it, with today apart", async () => {
    const card = await account("black", 1_000_000);
    at("2026-11-05T10:00:00Z");
    await limit("2026-11-01", 100_000);
    await tx(card, -80_000, "spend", { date: "2026-11-01" });
    await limit("2026-11-02", 100_000);
    await tx(card, -90_000, "person_transfer", { date: "2026-11-02" });
    await tx(card, -30_000, "cash_out", { date: "2026-11-02" });
    await limit("2026-11-03", 100_000);
    await tx(card, -160_000, "spend", { date: "2026-11-03" });
    await tx(card, -5_000, "spend", { date: "2026-11-04" }); // no limit that day
    await tx(card, -900_000, "own_transfer", { date: "2026-11-01" }); // does not count
    await tx(card, -900_000, "loan_out", { date: "2026-11-01" });
    await limit("2026-11-05", 100_000);
    await tx(card, -999_000, "spend", { date: "2026-11-05" });
    const body = await month("2026-11");
    expect(body).toMatchObject({ month: "2026-11", today: "2026-11-05" });
    expect(body.days).toEqual([
      { date: "2026-11-01", limit: 100_000, spent: 80_000, status: "within" },
      { date: "2026-11-02", limit: 100_000, spent: 120_000, status: "over" },
      { date: "2026-11-03", limit: 100_000, spent: 160_000, status: "far_over" },
      { date: "2026-11-04", limit: null, spent: 5_000, status: "no_limit" },
      { date: "2026-11-05", limit: 100_000, spent: 999_000, status: "today" },
    ]);
  });

  it("has only the days of that month, none from the future", async () => {
    at("2026-11-02T10:00:00Z");
    expect((await month("2026-11")).days.map((d: { date: string }) => d.date)).toEqual(["2026-11-01", "2026-11-02"]);
    expect((await month("2026-12")).days).toEqual([]);
    expect((await month("2026-02")).days).toHaveLength(28);
  });

  it("gives the current streak, on the calendar and on Today", async () => {
    const card = await account("black", 1_000_000);
    at("2026-11-05T10:00:00Z");
    await limit("2026-11-01", 100_000);
    await tx(card, -200_000, "spend", { date: "2026-11-01" });
    await limit("2026-11-02", 100_000);
    await limit("2026-11-04", 100_000);
    await tx(card, -100_000, "spend", { date: "2026-11-04" });
    expect((await month("2026-11")).streak).toBe(2);
    expect((await today()).streak).toBe(2);
  });
});

describe("goals on the home screen", () => {
  it("lists goals in sort order, in USD cents", async () => {
    await ds.query(`INSERT INTO goals (name, target_cents, saved_cents, sort) VALUES ('Машина',1000000,0,2),('Подушка',500000,50000,1)`);
    const body = await today();
    expect(body.goals).toEqual([
      { id: 2, name: "Подушка", saved: 50000, target: 500000 },
      { id: 1, name: "Машина", saved: 0, target: 1000000 },
    ]);
  });
});

describe("daily limit snapshot", () => {
  it("keeps the limit for the day while leftToday falls, then recomputes and spreads an overspend", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12"); // 10 days
    const a = await today();
    expect(a.state).toMatchObject({ mode: "normal", daysLeft: 10, dailyLimit: 100_000, leftToday: 100_000 });
    expect(a.date).toBe("2026-11-02");

    await tx(card, -30_000, "spend");
    await setBalance(card, 970_000);
    const b = await today();
    expect(b.state.dailyLimit).toBe(100_000);
    expect(b.state.leftToday).toBe(70_000);

    await tx(card, -120_000, "spend");
    await setBalance(card, 850_000);
    expect((await today()).state.leftToday).toBe(-50_000);

    at("2026-11-03T10:00:00Z");
    const c = await today();
    expect(c.state.dailyLimit).toBe(Math.floor(850_000 / 9));
    expect(c.state.leftToday).toBe(c.state.dailyLimit);
    expect(await ds.query(`SELECT 1 FROM daily_snapshots`)).toHaveLength(2);
  });

  it("shares one limit between concurrent first writers and requests", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => fix().then(() => api.get("/today"))));
    for (const r of rs) {
      expect(r.status).toBe(200);
      expect(r.body.state.dailyLimit).toBe(100_000);
    }
    expect(await ds.query(`SELECT 1 FROM daily_snapshots`)).toHaveLength(1);
  });

  it("adds back what was already spent when the first request comes late in the day", async () => {
    const card = await account("black", 970_000);
    await income("fop", "2026-11-12");
    await tx(card, -30_000, "spend");
    const r = await today();
    expect(r.state.dailyLimit).toBe(100_000);
    expect(r.state.leftToday).toBe(70_000);
  });
});

describe("the first day", () => {
  // Anonymised: shapes and arithmetic only.
  const seed = parseSeed(
    JSON.stringify({
      expected_incomes: [{ source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }],
      recurring: [{ name: "Rent", amount: 100_000, currency: "UAH", day_of_month: 6 }],
    }),
  );
  const NOW = new Date("2026-11-02T10:00:00Z");
  // 25 November is 23 days away; the rent on the 6th comes out first.
  const correct = Math.floor((1_000_000 - 100_000) / 23);

  it("before the seed the job freezes a 30-day limit; after seed and restart the same day has the right one", async () => {
    // The 30-day share (333 ₴) is below the plan's recommended sum, which would hide it (Б47 (3)): 1 ₴ here.
    await ds.query(`UPDATE settings SET food_floor=100`);
    await account("black", 1_000_000);
    const before = await today();
    expect(before.state).toMatchObject({ daysLeft: 30, dailyLimit: Math.floor(1_000_000 / 30), needsIncomeDate: true });
    expect(before.questions).toEqual([]);

    await applySeed(ds, seed, NOW);
    expect(await ds.query(`SELECT 1 FROM daily_snapshots`)).toHaveLength(0);
    await app.get(PlanService).onApplicationBootstrap(); // the restart in checklist step 11

    const after = await today();
    expect(after.state).toMatchObject({ daysLeft: 23, dailyLimit: correct, needsIncomeDate: false });
    expect(after.questions).toEqual([]);
  });

  it("a job that freezes the limit between the seed and the generation does not keep it wrong", async () => {
    // The 30-day share (333 ₴) is below the plan's recommended sum, which would hide it (Б47 (3)): 1 ₴ here.
    await ds.query(`UPDATE settings SET food_floor=100`);
    await account("black", 1_000_000);
    await today();
    await applySeed(ds, seed, NOW);
    expect((await today()).state.dailyLimit).toBe(Math.floor(1_000_000 / 30)); // the 15-minute job, nothing generated yet
    await app.get(PlanService).hourlyJob();
    expect((await today()).state).toMatchObject({ daysLeft: 23, dailyLimit: correct });
  });

  it("repeated generation does not rewrite the day's limit or add rows", async () => {
    await account("black", 1_000_000);
    await applySeed(ds, seed, NOW);
    const plan = app.get(PlanService);
    await plan.hourlyJob();
    const fixed = (await today()).state.dailyLimit;
    const count = async () => (await ds.query(`SELECT (SELECT count(*) FROM income_events)::int + (SELECT count(*) FROM scheduled_payments)::int AS n`))[0].n;
    const rows = await count();
    await ds.query(`UPDATE accounts SET balance=500000`);
    await plan.hourlyJob();
    expect(await count()).toBe(rows);
    expect((await today()).state.dailyLimit).toBe(fixed);
  });
});

describe("what counts as spending today", () => {
  it("counts spend with refunds, cash out and labelled or unlabelled person transfers only", async () => {
    const card = await account("black", 5_000_000);
    const jar = await account("jar", 100_000);
    await income("fop", "2026-11-12");
    await tx(card, -10_000, "spend");
    await tx(card, 4_000, "spend"); // refund
    await tx(card, -2_000, "cash_out");
    await tx(card, -3_000, "person_transfer", { counter: "Maria" }); // labelled by a rule
    await tx(card, -5_000, "person_transfer", { counter: "Ivan", needsLabel: true });
    // none of these count
    await tx(card, -50_000, "obligation");
    await tx(card, -60_000, "tax");
    await tx(card, -70_000, "debt_payment");
    await tx(card, -80_000, "own_transfer");
    await tx(card, -90_000, "goal_contribution");
    await tx(card, 40_000, "income");
    await tx(jar, -99_000, "spend");
    await tx(card, -7_000, "spend", { date: "2026-11-01" });
    const r = await today();
    expect(r.state.leftToday).toBe(r.state.dailyLimit - (10_000 - 4_000 + 2_000 + 3_000 + 5_000));
  });
});

describe("borrowed", () => {
  it("does not let a received loan raise free", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const before = await today();
    await setBalance(card, 3_000_000);
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (2000000, '2026-11-02')`);
    const after = await today();
    expect(after.state.free).toBe(before.state.free);
    expect(after.badCases).toHaveLength(1);
  });

  /** A loan from a bank row; `kind` 'other' is the monthly bank loan, 'short' «Кредит до завтра» and the like. */
  async function bankLoan(card: number, amount: number, on: string, kind: "short" | "other", dueOn: string | null = null): Promise<number> {
    const t = await tx(card, amount, "loan_in", { date: on });
    return (
      await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, kind, due_on) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [
        amount, on, t, kind, dueOn,
      ])
    )[0].id;
  }
  async function lastIncomeOn(date: string): Promise<void> {
    await income("fop", date, { status: "received" });
    await ds.query(`UPDATE income_events SET received_at=$1 WHERE status='received'`, [`${date}T09:00:00Z`]);
  }

  it("ignores a monthly bank loan from before the last received income, as before (Б7, option А)", async () => {
    const card = await account("black", 1_000_000);
    await lastIncomeOn("2026-10-20");
    await income("usdc", "2026-11-12");
    await bankLoan(card, 200_000, "2026-10-05", "other");
    await bankLoan(card, 100_000, "2026-10-25", "other");
    const r = await today();
    expect(r.state.free).toBe(1_000_000 - 100_000);
    expect(r.badCases).toHaveLength(1);
    expect(r.badCases[0].text).toContain("1\u00A0000\u00A0₴");
  });

  it("a loan from a person or a short bank loan taken before the last income lowers free until repaid (Б7)", async () => {
    const card = await account("black", 1_000_000);
    await lastIncomeOn("2026-10-20");
    await income("usdc", "2026-11-12");
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (200000, '2026-10-05', 50000)`);
    await bankLoan(card, 100_000, "2026-10-06", "short");
    const r = await today();
    expect(r.state.free).toBe(1_000_000 - 150_000 - 100_000);
    expect(r.badCases).toHaveLength(2);
    await ds.query(`UPDATE loans SET repaid_amount=amount, repaid_at=now()`);
    expect((await today()).state.free).toBe(1_000_000);
  });

  it("a loan with a return date after the next income does not lower today's money; one before it does (Б7)", async () => {
    const card = await account("black", 1_000_000);
    await lastIncomeOn("2026-10-20");
    await income("usdc", "2026-11-12");
    const person = (await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (200000, '2026-10-05', '2026-11-20') RETURNING id`))[0].id;
    // A monthly bank loan from before the last income counts again once it has a date inside the window.
    await bankLoan(card, 100_000, "2026-10-06", "other", "2026-11-10");
    const r = await today();
    expect(r.state.free).toBe(1_000_000 - 100_000);
    expect(r.loansDue).toEqual([]);
    await ds.query(`UPDATE loans SET due_on='2026-11-11' WHERE id=$1`, [person]);
    expect((await today()).state.free).toBe(1_000_000 - 300_000);
    // On the income day itself it is reserved too, as a payment due that day (Б47 (1), option А); the day after is not.
    await ds.query(`UPDATE loans SET due_on='2026-11-12' WHERE id=$1`, [person]);
    expect((await today()).state.free).toBe(1_000_000 - 300_000);
    await ds.query(`UPDATE loans SET due_on='2026-11-13' WHERE id=$1`, [person]);
    expect((await today()).state.free).toBe(1_000_000 - 100_000);
  });

  it("lists the loans due today or overdue, with what is still owed, the oldest date first (Б7)", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const now = (await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (500000, '2026-10-20', '2026-11-02') RETURNING id`))[0].id;
    const late = await bankLoan(card, 300_000, "2026-10-10", "short", "2026-10-28");
    await ds.query(`UPDATE loans SET repaid_amount=100000 WHERE id=$1`, [late]);
    await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (100000, '2026-10-20', '2026-11-03')`);
    await ds.query(`INSERT INTO loans (amount, received_on, due_on, repaid_amount, repaid_at) VALUES (100000, '2026-10-20', '2026-10-30', 100000, now())`);
    await ds.query(`INSERT INTO loans (amount, received_on, due_on) VALUES (100000, '2025-10-20', '2025-11-01')`); // before tracking
    await ds.query(`UPDATE settings SET tracking_start='2026-10-01'`);
    const r = await today();
    expect(r.loansDue).toEqual([
      { id: late, amount: 200_000, dueOn: "2026-10-28" },
      { id: now, amount: 500_000, dueOn: "2026-11-02" },
    ]);
    expect(r.state.free).toBe(1_000_000 - 200_000 - 500_000 - 100_000);
  });

  it("lists only unrepaid loans as bad cases", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await ds.query(`INSERT INTO loans (amount, received_on, repaid_at) VALUES (100000, '2026-11-01', now())`);
    expect((await today()).badCases).toEqual([]);
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (100000, '2026-11-01')`);
    const r = await today();
    expect(r.badCases).toHaveLength(1);
    expect(r.badCases[0].id).toMatch(/^loan:/);
  });

  it("states a loan neutrally and offers removal only for one entered by hand", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const bank = await tx(card, 200_000, "loan_in", { date: "2026-11-01" });
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (1000, '2026-11-01')`);
    await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id) VALUES (500000, '2026-11-02', $1)`, [bank]);
    const r = await today();
    expect(r.badCases[0]).toMatchObject({ text: "Займ 10\u00A0₴ от 1 ноя" });
    expect(r.badCases[0].removableLoanId).toEqual(expect.any(Number));
    expect(r.badCases[1].text).toMatch(/^Займ 5\u00A0000\u00A0₴ от 2 ноя/);
    expect(r.badCases[1].removableLoanId).toBeUndefined();
    for (const b of r.badCases) expect(b.text).not.toMatch(/не хватало/);
  });

  it("offers repaying any open loan, and shows what is still owed after a part was repaid", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const bank = await tx(card, 200_000, "loan_in", { date: "2026-11-01" });
    await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, repaid_amount) VALUES (500000, '2026-11-01', $1, 200000)`, [bank]);
    const id = (await ds.query(`SELECT id FROM loans`))[0].id as number;
    const r = await today();
    expect(r.badCases[0].repayLoan).toEqual({ id, remaining: 300_000, receivedOn: "2026-11-01" });
    expect(r.badCases[0].text).toMatch(/^Займ 5\u00A0000\u00A0₴ от 1 ноя, осталось 3\u00A0000\u00A0₴/);
  });

  it("says by the vocabulary how long the money lasts at this pace after a bank loan (ЯВ19)", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    for (let d = 26; d <= 31; d++) await tx(card, -10_000, "spend", { date: `2026-10-${d}` });
    await tx(card, -10_000, "spend", { date: "2026-11-01" });
    const bank = await tx(card, 200_000, "loan_in", { date: "2026-11-01" });
    await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id) VALUES (500000, '2026-11-01', $1)`, [bank]);
    const r = await today();
    expect(r.runOutOn).not.toBeNull();
    expect(r.badCases[0].text).toBe(`Займ 5\u00A0000\u00A0₴ от 1 ноя. В таком темпе хватит до ${shortDate(r.runOutOn, "2026-11-02")}.`);
  });

  it("adds nothing to a bank loan once the pace does not cover today: no «Свободных денег уже нет» (ЯВ19)", async () => {
    const card = await account("black", 50_000);
    await income("fop", "2026-11-12");
    for (let d = 26; d <= 31; d++) await tx(card, -10_000, "spend", { date: `2026-10-${d}` });
    await tx(card, -10_000, "spend", { date: "2026-11-01" });
    await payment("Rent", 500_000, "2026-11-06");
    const bank = await tx(card, 200_000, "loan_in", { date: "2026-11-01" });
    await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id) VALUES (500000, '2026-11-01', $1)`, [bank]);
    const r = await today();
    expect(r.runOutOn).toBe("2026-11-02");
    expect(r.badCases[0].text).toBe("Займ 5\u00A0000\u00A0₴ от 1 ноя");
  });
});

describe("loan tracking", () => {
  it("an imported loan from before tracking neither alerts nor changes free; a new one does both", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await ds.query(`UPDATE settings SET tracking_start='2026-11-01'`);
    const before = await today();
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (500000, '2025-12-10')`);
    const old = await today();
    expect(old.badCases).toEqual([]);
    expect(old.state.free).toBe(before.state.free);
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (100000, '2026-11-02')`);
    const fresh = await today();
    expect(fresh.badCases).toHaveLength(1);
    expect(fresh.state.free).toBe(before.state.free - 100_000);
  });

  it("a repayment of a short loan (2010 against 2000) leaves nothing borrowed", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const base = await today();
    const plan = app.get(PlanService);
    const loan = await tx(card, 200_000, "loan_in", { description: "Кредит До завтра на 7 днів" });
    await plan.onClassified(loan);
    expect((await ds.query(`SELECT kind FROM loans`))[0].kind).toBe("short");
    const mid = await today();
    expect(mid.state.free).toBe(base.state.free - 200_000);
    const rep = await tx(card, -201_000, "debt_payment", { description: "Погашення Кредит До завтра на 7 днів" });
    await plan.onClassified(rep);
    await plan.onClassified(rep);
    const loans = await ds.query(`SELECT repaid_amount::int AS r, repaid_at IS NOT NULL AS done FROM loans`);
    expect(loans).toEqual([{ r: 200_000, done: true }]);
    const after = await today();
    expect(after.badCases).toEqual([]);
    expect(after.state.free).toBe(base.state.free);
  });

  it("a partial repayment keeps the rest borrowed and covers the oldest loan first", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    const base = await today();
    const plan = app.get(PlanService);
    await plan.onClassified(await tx(card, 200_000, "loan_in", { description: "Кредит До завтра", date: "2026-11-01" }));
    await plan.onClassified(await tx(card, 100_000, "loan_in", { description: "Moneyveo", date: "2026-11-02" }));
    await plan.onClassified(await tx(card, -250_000, "debt_payment", { description: "Погашення Кредит До завтра", date: "2026-11-02" }));
    expect(await ds.query(`SELECT repaid_amount::int AS r, repaid_at IS NOT NULL AS done FROM loans ORDER BY id`)).toEqual([
      { r: 200_000, done: true }, { r: 50_000, done: false },
    ]);
    expect((await today()).state.free).toBe(base.state.free - 50_000);
  });
});

describe("tax reserve and own money", () => {
  // The person here is a fop: an income pays the fop tax (Д4). It has no schedule, so it dates no income and receives no money.
  beforeEach(async () => {
    await ds.query(
      `INSERT INTO expected_incomes (name, pays_fop_tax, amount, currency, schedule, window_start_day, window_end_day) VALUES ('ФОП', true, 0, 'UAH', 'none', 1, 31)`,
    );
  });

  it("subtracts a quarterly estimate, unpaid scheduled tax and takes off unlinked tax payments", async () => {
    await account("black", 1_000_000);
    const fop = await account("fop", 500_000);
    await income("usdc", "2026-11-12");
    await tx(fop, 1_000_000, "income", { date: "2026-10-20" });
    await tx(fop, 900_000, "income", { date: "2026-06-20" }); // earlier quarter
    await payment("War levy", 223_932, "2026-11-20", "tax");
    const base = await today();
    // 6% of 1,000,000 = 60,000
    expect(base.state.free).toBe(1_000_000 + 500_000 - 60_000 - 223_932);
    await tx(fop, -20_000, "tax", { date: "2026-10-25" });
    const paid = await today();
    expect(paid.state.free).toBe(1_000_000 + 500_000 - (60_000 - 20_000) - 223_932);
  });

  it("a bank refund on the fop account is classified as a refund and does not raise the tax base (Б5)", async () => {
    await account("black", 1_000_000);
    const fop = await account("fop", 500_000);
    await income("usdc", "2026-11-12");
    await tx(fop, 1_000_000, "income", { date: "2026-10-20" });
    const base = await today();
    expect(base.state.free).toBe(1_000_000 + 500_000 - 60_000);
    // A refund of a purchase paid from the fop card, as the bank sends it: untyped until classified.
    const refund = (
      await ds.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, mcc, raw)
         VALUES ('tx-refund',$1,'2026-10-28T10:00:00Z','2026-10-28','Повернення платежу skay.ua',200000,200000,4829,'{}') RETURNING id`,
        [fop],
      )
    )[0].id as number;
    await app.get(ReclassifyService).reclassifyIds([refund]);
    // The reserve is still 6% of 1,000,000, not of 1,200,000.
    expect((await today()).state.free).toBe(base.state.free);
    expect(await ds.query(`SELECT type, category FROM transactions WHERE id=$1`, [refund])).toEqual([{ type: "spend", category: "refund" }]);
  });

  describe("a prior quarter's tax paid this quarter", () => {
    const Q3_TAX = 500_000;
    const paidRow = () =>
      ds.query(
        `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, paid_at, tax_quarter)
         VALUES ('tax','Q3 tax',$1,'UAH','2026-11-20','2026-11-20','2026-Q3') RETURNING id`,
        [Q3_TAX],
      );
    const plan = () => app.get(PlanService);

    it("does not reduce this quarter's reserve once its row claims it (bank row first, then the seeded row)", async () => {
      await account("black", 1_000_000);
      const fop = await account("fop", 500_000);
      await income("usdc", "2026-11-12");
      await tx(fop, 1_000_000, "income", { date: "2026-10-05" });
      const t = await tx(fop, -Q3_TAX, "tax", { date: "2026-10-19" });
      expect((await today()).state.free).toBe(1_500_000); // the accrual of 60,000 wiped out by last quarter's payment
      await plan().onClassified(t, "tax");
      const [row] = await paidRow();
      await plan().linkTaxTransactions();
      expect((await ds.query(`SELECT transaction_id FROM scheduled_payments WHERE id=$1`, [row.id]))[0].transaction_id).toBe(t);
      expect((await today()).state.free).toBe(1_500_000 - 60_000);
    });

    it("links at once when the row is already there, keeping its paid date", async () => {
      await account("black", 1_000_000);
      const fop = await account("fop", 500_000);
      await income("usdc", "2026-11-12");
      await tx(fop, 1_000_000, "income", { date: "2026-10-05" });
      const [row] = await paidRow();
      const t = await tx(fop, -Q3_TAX, "tax", { date: "2026-10-19" });
      await plan().onClassified(t, "tax");
      const linked = (await ds.query(`SELECT transaction_id, paid_at::date::text AS d FROM scheduled_payments WHERE id=$1`, [row.id]))[0];
      expect(linked).toEqual({ transaction_id: t, d: "2026-11-20" });
      expect((await today()).state.free).toBe(1_500_000 - 60_000);
    });

    it("still counts a truly unmatched tax payment against this quarter", async () => {
      await account("black", 1_000_000);
      const fop = await account("fop", 500_000);
      await income("usdc", "2026-11-12");
      await tx(fop, 1_000_000, "income", { date: "2026-10-05" });
      // A Q3 row in its window would take a payment of this quarter first (Б30); Q2's window ended on 19 September.
      await ds.query(
        `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, paid_at, tax_quarter)
         VALUES ('tax','Q2 tax',$1,'UAH','2026-08-20','2026-08-20','2026-Q2')`,
        [Q3_TAX],
      );
      const t = await tx(fop, -20_000, "tax", { date: "2026-10-19" });
      await plan().onClassified(t, "tax");
      expect((await today()).state.free).toBe(1_500_000 - (60_000 - 20_000));
    });
  });

  describe("a tax paid in two payments or off the estimate (Б24)", () => {
    // 14 November: Q3 tax (ESV and single tax) is due on the 20th; Q4 is accruing on 1,000,000 of income.
    const plan = () => app.get(PlanService);
    const row = async (sql: string, args: unknown[] = []) => (await ds.query(sql, args))[0];
    const taxRow = async (amount: number, over: { paid?: string; estimate?: boolean; due?: string; quarter?: string; name?: string } = {}) =>
      (
        await ds.query(
          `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, paid_at, tax_quarter, is_estimate)
           VALUES ('tax',$1,$2,'UAH',$3,$4,$5,$6) RETURNING id`,
          [over.name ?? "Q3", amount, over.due ?? "2026-11-20", over.paid ?? null, over.quarter ?? "2026-Q3", over.estimate ?? false],
        )
      )[0].id as number;
    const state = (id: number) =>
      row(`SELECT paid_at IS NOT NULL AS paid, paid_at::date::text AS paid_on, transaction_id FROM scheduled_payments WHERE id=$1`, [id]);
    const links = async (id: number) =>
      ((await ds.query(`SELECT transaction_id FROM payment_links WHERE payment_id=$1 ORDER BY transaction_id`, [id])) as { transaction_id: number }[]).map(
        (r) => r.transaction_id,
      );
    let card: number;
    let fop: number;
    const setup = async () => {
      at("2026-11-14T10:00:00Z");
      card = await account("black", 2_000_000);
      fop = await account("fop", 0);
      await income("usdc", "2026-11-25");
      await tx(fop, 1_000_000, "income", { date: "2026-10-05" }); // Q4 accrual: 6% = 60,000
    };
    /** A tax payment leaves the card; the balance follows it, as a sync would. */
    let spent = 0;
    const pay = async (amount: number, date = "2026-11-14") => {
      spent += amount;
      await setBalance(card, 2_000_000 - spent);
      const t = await tx(card, -amount, "tax", { date });
      await plan().onClassified(t, "tax");
      return t;
    };
    beforeEach(() => {
      spent = 0;
    });

    it("two payments that add up close the row, both linked; free money counts each once", async () => {
      await setup();
      const id = await taxRow(795_000);
      const before = (await today()).state.free;
      expect(before).toBe(2_000_000 - 60_000 - 795_000);
      const first = await pay(571_000);
      expect(await state(id)).toMatchObject({ paid: false, transaction_id: null });
      expect(await links(id)).toEqual([first]);
      // While partly paid the whole row stays reserved: the first payment is not also taken off Q4.
      expect((await today()).state.free).toBe(before - 571_000);
      const second = await pay(224_000);
      expect(await state(id)).toMatchObject({ paid: true, paid_on: "2026-11-14", transaction_id: null });
      expect(await links(id)).toEqual([first, second]);
      expect((await today()).state.free).toBe(before);
      // Nothing is linked twice when the rows are seen again.
      await plan().onClassified(second, "tax");
      await plan().linkTaxTransactions();
      expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(2);
      expect((await today()).state.free).toBe(before);
    });

    it("closing the row gives the day a fresh limit at once", async () => {
      await setup();
      await taxRow(795_000);
      await pay(571_000);
      // The part fixed the day already (Б30); a stale limit shows whether closing fixes it again.
      await ds.query(
        `INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ('2026-11-14', 1, 'normal')
         ON CONFLICT (local_date) DO UPDATE SET daily_limit = 1`,
      );
      await pay(224_000);
      const r = await row(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date='2026-11-14'`);
      expect(r.l).not.toBe(1);
    });

    it("one payment within 10% closes the estimate", async () => {
      await setup();
      const id = await taxRow(760_000, { estimate: true });
      const before = (await today()).state.free;
      const t = await pay(795_000);
      expect(await state(id)).toMatchObject({ paid: true });
      expect(await links(id)).toEqual([t]);
      expect((await today()).state.free).toBe(before - 795_000 + 760_000);
    });

    it("a payment from before the quarter ended does not close the row", async () => {
      await setup();
      const id = await taxRow(795_000);
      await pay(795_500, "2026-09-30");
      expect(await state(id)).toMatchObject({ paid: false, transaction_id: null });
      expect(await links(id)).toEqual([]);
    });

    it("a part linked to an open row is not linked again when seen again", async () => {
      await setup();
      const id = await taxRow(795_000);
      const part = await pay(100_000);
      expect(await links(id)).toEqual([part]);
      await plan().onClassified(part, "tax");
      await plan().linkTaxTransactions();
      expect(await links(id)).toEqual([part]);
      expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(1);
      expect(await state(id)).toMatchObject({ paid: false, transaction_id: null });
    });

    it("a payment far off the row does not close it", async () => {
      await setup();
      const id = await taxRow(795_000);
      const t = await pay(2_000_000);
      expect(await state(id)).toMatchObject({ paid: false, transaction_id: null });
      expect(await links(id)).toEqual([]);
      // It counts against this quarter, as before.
      expect(await row(`SELECT 1 AS x FROM payment_links WHERE transaction_id=$1`, [t])).toBeUndefined();
    });

    it("after a row closes, the next tax payment goes to the next open row; never to next quarter's", async () => {
      await setup();
      const esv = await taxRow(300_000, { name: "ЄСВ" });
      const single = await taxRow(500_000, { name: "ЄП", due: "2026-11-21" });
      const q4 = await taxRow(600_000, { name: "Q4", due: "2027-02-20", quarter: "2026-Q4" });
      const a = await pay(200_000);
      const b = await pay(100_000);
      expect(await state(esv)).toMatchObject({ paid: true });
      expect(await links(esv)).toEqual([a, b]);
      const c = await pay(100_000);
      expect(await links(esv)).toEqual([a, b]);
      expect(await links(single)).toEqual([c]);
      expect(await state(single)).toMatchObject({ paid: false });
      expect(await links(q4)).toEqual([]);
    });

    describe("rows already loaded on 14 November, Q3 closed by hand", () => {
      it("links the two bank rows to the hand-closed row by their sum, keeping its paid date; the Q4 reserve is whole again", async () => {
        await setup();
        const id = await taxRow(760_000, { estimate: true, paid: "2026-11-14T12:00:00Z" });
        // Already loaded and classified, before this rule existed: unlinked.
        const a = await tx(card, -571_000, "tax", { date: "2026-11-14" });
        const b = await tx(card, -224_000, "tax", { date: "2026-11-14" });
        await setBalance(card, 2_000_000 - 795_000);
        // Unlinked, they are taken off Q4's accrual: the reserve falls to 0 (it never goes below).
        const stale = (await today()).state.free;
        expect(stale).toBe(2_000_000 - 795_000);
        await plan().linkTaxTransactions();
        expect(await links(id)).toEqual([a, b]);
        expect(await state(id)).toMatchObject({ paid: true, paid_on: "2026-11-14", transaction_id: null });
        expect((await today()).state.free).toBe(stale - 60_000);
        await plan().linkTaxTransactions();
        expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(2);
      });

      it("two hand-closed rows each take the payment that fits them", async () => {
        await setup();
        const esv = await taxRow(570_702, { paid: "2026-11-14T12:00:00Z", name: "ЄСВ" });
        const single = await taxRow(224_000, { paid: "2026-11-14T12:00:00Z", name: "ЄП" });
        const a = await tx(card, -571_000, "tax", { date: "2026-11-14" });
        const b = await tx(card, -224_000, "tax", { date: "2026-11-14" });
        await plan().linkTaxTransactions();
        expect(await links(esv)).toEqual([a]);
        // The exact amount keeps the old link through the row itself.
        expect(await state(single)).toMatchObject({ paid: true, transaction_id: b });
      });

      it("a hand-closed row takes only what stays within its amount plus 10%; the rest counts against Q4 (Б30)", async () => {
        await setup();
        const id = await taxRow(500_000, { paid: "2026-11-14T12:00:00Z" });
        await tx(card, -571_000, "tax", { date: "2026-11-14" });
        const b = await tx(card, -224_000, "tax", { date: "2026-11-14" });
        await plan().linkTaxTransactions();
        // Newest first: 2,240 goes as a part; 5,710 more would take the row past 5,500.
        expect(await links(id)).toEqual([b]);
        expect(await state(id)).toMatchObject({ paid: true, transaction_id: null });
      });
    });

    describe("a tax paid off its figure, the row closed by hand (Б30)", () => {
      // Q4 accrues on 10,000,000 of income: 6% = 600,000 (6 000 ₴). The Q3 row is 5 000 ₴.
      const big = async () => {
        await setup();
        await tx(fop, 9_000_000, "income", { date: "2026-10-06" });
      };
      const q4Whole = (paid: number) => 2_000_000 - paid - 600_000;
      const markPaid = (id: number) => api.post(`/plan/payments/${id}/mark-paid`).expect(201);
      const staleLimit = () =>
        ds.query(
          `INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ('2026-11-14', 1, 'normal')
           ON CONFLICT (local_date) DO UPDATE SET daily_limit = 1`,
        );
      const limit = async () => (await row(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date='2026-11-14'`)).l as number;
      const closedByLinks = async (id: number) => (await row(`SELECT closed_by_links FROM scheduled_payments WHERE id=$1`, [id])).closed_by_links;

      it("5 500 ₴ on an open 5 000 ₴ row waits; «Оплачено» links it at once and Q4 keeps its whole reserve", async () => {
        await big();
        const id = await taxRow(500_000);
        const t = await pay(550_000);
        // Open rows close only within 20 ₴: the payment is not the row's yet, and the row stays reserved.
        expect(await links(id)).toEqual([]);
        expect(await state(id)).toMatchObject({ paid: false });
        await staleLimit();
        await markPaid(id);
        expect(await links(id)).toEqual([t]);
        expect(await closedByLinks(id)).toBe(false);
        expect(await limit()).not.toBe(1);
        expect((await today()).state.free).toBe(q4Whole(550_000));
      });

      it("«Оплачено» first, then 5 500 ₴: the payment still goes to Q3 and the day is fixed afresh", async () => {
        await big();
        const id = await taxRow(500_000);
        await markPaid(id);
        await staleLimit();
        const t = await pay(550_000);
        expect(await links(id)).toEqual([t]);
        expect(await closedByLinks(id)).toBe(false);
        expect(await limit()).not.toBe(1);
        expect((await today()).state.free).toBe(q4Whole(550_000));
      });

      it("5 600 ₴ is more than the row plus 10%: it counts against Q4, as before", async () => {
        await big();
        const id = await taxRow(500_000);
        await markPaid(id);
        await pay(560_000);
        expect(await links(id)).toEqual([]);
        expect((await today()).state.free).toBe(2_000_000 - 560_000 - 40_000);
      });

      describe("a row paid exactly through its own operation takes a top-up up to 10% (Б43)", () => {
        it("5 000 ₴ exactly, then 300 ₴: the 300 ₴ goes to Q3, not against Q4, and the day is fixed afresh", async () => {
          await big();
          const id = await taxRow(500_000);
          const a = await pay(500_000);
          expect(await state(id)).toMatchObject({ paid: true, transaction_id: a });
          await staleLimit();
          const b = await pay(30_000);
          expect(await links(id)).toEqual([b]);
          expect(await state(id)).toMatchObject({ paid: true, transaction_id: a });
          expect(await closedByLinks(id)).toBe(false);
          expect(await limit()).not.toBe(1);
          expect((await today()).state.free).toBe(q4Whole(530_000));
          // Seen again, nothing changes.
          await plan().hourlyJob();
          expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(1);
          expect((await today()).state.free).toBe(q4Whole(530_000));
        });

        it("a top-up loaded before this rule is reached by the hourly job, even with no other tax row", async () => {
          await big();
          const id = await taxRow(500_000);
          const a = await tx(card, -500_000, "tax", { date: "2026-11-13" });
          const b = await tx(card, -30_000, "tax", { date: "2026-11-14" });
          await ds.query(`UPDATE scheduled_payments SET paid_at='2026-11-13T12:00:00Z', transaction_id=$2 WHERE id=$1`, [id, a]);
          await setBalance(card, 2_000_000 - 530_000);
          expect((await today()).state.free).toBe(2_000_000 - 530_000 - (600_000 - 30_000));
          await staleLimit();
          await plan().hourlyJob();
          expect(await links(id)).toEqual([b]);
          expect(await limit()).not.toBe(1);
          expect((await today()).state.free).toBe(q4Whole(530_000));
        });

        it("600 ₴ on top would pass 5 500 ₴: it counts against Q4, as before", async () => {
          await big();
          const id = await taxRow(500_000);
          await pay(500_000);
          await pay(60_000);
          expect(await links(id)).toEqual([]);
          expect((await today()).state.free).toBe(2_000_000 - 560_000 - (600_000 - 60_000));
        });

        it("an open row of the quarter takes the payment first", async () => {
          await big();
          const esv = await taxRow(500_000, { name: "ЄСВ" });
          const ep = await taxRow(224_000, { name: "ЄП", due: "2026-11-19" });
          await pay(500_000);
          const b = await pay(30_000);
          expect(await links(ep)).toEqual([b]);
          expect(await links(esv)).toEqual([]);
          expect(await state(ep)).toMatchObject({ paid: false });
        });

        it("the exact payment retyped: the row opens again, keeping the 300 ₴ as its part", async () => {
          await big();
          const id = await taxRow(500_000);
          const a = await pay(500_000);
          const b = await pay(30_000);
          await api.patch(`/transactions/${a}`, { type: "spend" }).expect(200);
          expect(await state(id)).toMatchObject({ paid: false, transaction_id: null });
          expect(await links(id)).toEqual([b]);
          // An open row stays reserved whole while partly paid (Б24); the 300 ₴ is still not taken off Q4.
          expect((await today()).state.free).toBe(q4Whole(530_000) - 500_000);
        });
      });

      it("closed by hand, then 3 000 ₴ + 2 500 ₴: both go to Q3, the day is fixed afresh each time, the mark stays", async () => {
        await big();
        const id = await taxRow(500_000);
        await markPaid(id);
        const paidOn = (await row(`SELECT paid_at FROM scheduled_payments WHERE id=$1`, [id])).paid_at as Date;
        await staleLimit();
        const a = await pay(300_000);
        expect(await links(id)).toEqual([a]);
        expect(await limit()).not.toBe(1);
        expect((await today()).state.free).toBe(q4Whole(300_000));
        await staleLimit();
        const b = await pay(250_000);
        expect(await links(id)).toEqual([a, b]);
        expect(await limit()).not.toBe(1);
        expect((await today()).state.free).toBe(q4Whole(550_000));
        expect(await row(`SELECT paid_at, closed_by_links, transaction_id FROM scheduled_payments WHERE id=$1`, [id])).toEqual({
          paid_at: paidOn,
          closed_by_links: false,
          transaction_id: null,
        });
        // Seen again, nothing changes.
        await plan().linkTaxTransactions();
        expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(2);
      });

      it("payments loaded before this rule are reached by the hourly job, which fixes the day afresh", async () => {
        await big();
        const id = await taxRow(500_000, { paid: "2026-11-14T12:00:00Z" });
        // Already loaded and classified by the old rule: unlinked, taken off Q4.
        const a = await tx(card, -300_000, "tax", { date: "2026-11-14" });
        const b = await tx(card, -250_000, "tax", { date: "2026-11-14" });
        await setBalance(card, 2_000_000 - 550_000);
        expect((await today()).state.free).toBe(2_000_000 - 550_000 - 50_000);
        await staleLimit();
        await plan().hourlyJob();
        expect(await links(id)).toEqual([a, b]);
        expect(await state(id)).toMatchObject({ paid: true, paid_on: "2026-11-14", transaction_id: null });
        expect(await closedByLinks(id)).toBe(false);
        expect(await limit()).not.toBe(1);
        expect((await today()).state.free).toBe(q4Whole(550_000));
        // The next run changes nothing.
        await staleLimit();
        await plan().hourlyJob();
        expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(2);
        expect(await limit()).toBe(1);
      });

      it("ЄСВ closed by hand and paid off its figure, a Q4 advance, then ЄП: each row gets its own payment, Q4 only the advance", async () => {
        await big();
        const esv = await taxRow(570_702, { name: "ЄСВ", due: "2026-10-20", paid: "2026-10-20T12:00:00Z" });
        const ep = await taxRow(700_000, { name: "ЄП", due: "2026-11-19" });
        const a = await pay(571_000, "2026-10-18");
        expect(await links(esv)).toEqual([a]);
        expect(await links(ep)).toEqual([]);
        const advance = await pay(190_234, "2026-11-10");
        expect(await state(ep)).toMatchObject({ paid: false });
        const b = await pay(700_000);
        expect(await links(esv)).toEqual([a]);
        expect(await links(ep)).toEqual([b]);
        expect(await state(ep)).toMatchObject({ paid: true, transaction_id: null });
        expect(await state(esv)).toMatchObject({ paid: true, transaction_id: null });
        // The hourly retry leaves the advance with Q4.
        await plan().hourlyJob();
        expect(await row(`SELECT 1 AS x FROM payment_links WHERE transaction_id=$1`, [advance])).toBeUndefined();
        expect((await today()).state.free).toBe(2_000_000 - (571_000 + 190_234 + 700_000) - (600_000 - 190_234));
      });

      it("ЄСВ closed by hand and paid 5 710 ₴ next to an open ЄП of 5 500 ₴: each row gets its own payment (round 3, N1)", async () => {
        await big();
        const esv = await taxRow(570_702, { name: "ЄСВ", due: "2026-10-20", paid: "2026-10-20T12:00:00Z" });
        const ep = await taxRow(550_000, { name: "ЄП", due: "2026-11-19" });
        const a = await pay(571_000, "2026-10-18");
        expect(await links(esv)).toEqual([a]);
        expect(await links(ep)).toEqual([]);
        expect(await state(ep)).toMatchObject({ paid: false });
        const b = await pay(550_000);
        expect(await state(ep)).toMatchObject({ paid: true, transaction_id: b });
        expect(await links(esv)).toEqual([a]);
        expect((await today()).state.free).toBe(q4Whole(571_000 + 550_000));
      });

      describe("a part of an open ЄП that went to the hand-closed ЄСВ comes back (Б42)", () => {
        const rows = async () => ({
          esv: await taxRow(570_702, { name: "ЄСВ", due: "2026-10-20", paid: "2026-10-20T12:00:00Z" }),
          ep: await taxRow(700_000, { name: "ЄП", due: "2026-11-19" }),
        });
        const mark = (id: number) => row(`SELECT paid_at, closed_by_links FROM scheduled_payments WHERE id=$1`, [id]);
        const link = (paymentId: number, txId: number) =>
          ds.query(`INSERT INTO payment_links (payment_id, transaction_id) VALUES ($1,$2)`, [paymentId, txId]);

        it("H1: 6 000 ₴ goes to ЄСВ, then 1 000 ₴ brings it to ЄП, which closes; the day is fixed afresh, ЄСВ keeps its mark", async () => {
          await big();
          const { esv, ep } = await rows();
          const esvMark = await mark(esv);
          const a = await pay(600_000);
          // 6 000 ₴ fits ЄСВ's band (up to 10% over), and ЄП alone it does not pay.
          expect(await links(esv)).toEqual([a]);
          await staleLimit();
          const b = await pay(100_000);
          expect(await links(ep)).toEqual([a, b]);
          expect(await state(ep)).toMatchObject({ paid: true, paid_on: "2026-11-14", transaction_id: null });
          expect(await closedByLinks(ep)).toBe(true);
          expect(await links(esv)).toEqual([]);
          expect(await mark(esv)).toEqual(esvMark);
          expect(await limit()).not.toBe(1);
          expect((await today()).state.free).toBe(q4Whole(700_000));
          // Seen again, nothing moves.
          await plan().hourlyJob();
          expect(await links(ep)).toEqual([a, b]);
          expect(await ds.query(`SELECT 1 FROM payment_links`)).toHaveLength(2);
        });

        it("H7: ЄСВ holds 5 000 ₴ + 1 000 ₴, then 1 240 ₴ closes ЄП 2 240 ₴ with the 1 000 ₴; ЄСВ keeps 5 000 ₴", async () => {
          await big();
          const esv = await taxRow(570_702, { name: "ЄСВ", due: "2026-10-20", paid: "2026-10-20T12:00:00Z" });
          const ep = await taxRow(224_000, { name: "ЄП", due: "2026-11-19" });
          const c = await pay(500_000);
          const a = await pay(100_000);
          expect(await links(esv)).toEqual([c, a]);
          const b = await pay(124_000);
          expect(await links(ep)).toEqual([a, b]);
          expect(await state(ep)).toMatchObject({ paid: true });
          expect(await links(esv)).toEqual([c]);
          expect(await state(esv)).toMatchObject({ paid: true });
        });

        it("the hourly job repairs H1 linked the old way: 6 000 ₴ on ЄСВ, 1 000 ₴ a part of ЄП", async () => {
          await big();
          const { esv, ep } = await rows();
          const esvMark = await mark(esv);
          const a = await tx(card, -600_000, "tax", { date: "2026-11-13" });
          const b = await tx(card, -100_000, "tax", { date: "2026-11-14" });
          await link(esv, a);
          await link(ep, b);
          await setBalance(card, 2_000_000 - 700_000);
          // ЄП, still open, keeps its whole 7 000 ₴ reserved on top of what was paid.
          expect((await today()).state.free).toBe(q4Whole(700_000) - 700_000);
          await staleLimit();
          await plan().hourlyJob();
          expect(await links(ep)).toEqual([a, b]);
          expect(await state(ep)).toMatchObject({ paid: true, paid_on: "2026-11-14", transaction_id: null });
          expect(await closedByLinks(ep)).toBe(true);
          expect(await links(esv)).toEqual([]);
          expect(await mark(esv)).toEqual(esvMark);
          expect(await limit()).not.toBe(1);
          expect((await today()).state.free).toBe(q4Whole(700_000));
          // The next run changes nothing.
          await staleLimit();
          await plan().hourlyJob();
          expect(await links(ep)).toEqual([a, b]);
          expect(await limit()).toBe(1);
        });

        it("the hourly job repairs H7 linked the old way", async () => {
          await big();
          const esv = await taxRow(570_702, { name: "ЄСВ", due: "2026-10-20", paid: "2026-10-20T12:00:00Z" });
          const ep = await taxRow(224_000, { name: "ЄП", due: "2026-11-19" });
          const c = await tx(card, -500_000, "tax", { date: "2026-11-12" });
          const a = await tx(card, -100_000, "tax", { date: "2026-11-13" });
          const b = await tx(card, -124_000, "tax", { date: "2026-11-14" });
          await link(esv, c);
          await link(esv, a);
          await link(ep, b);
          await plan().hourlyJob();
          expect(await links(ep)).toEqual([a, b]);
          expect(await state(ep)).toMatchObject({ paid: true });
          expect(await links(esv)).toEqual([c]);
        });

        it("a sum more than 20 ₴ off ЄП moves nothing", async () => {
          await big();
          const { esv, ep } = await rows();
          const a = await pay(600_000);
          const b = await pay(97_900);
          expect(await links(esv)).toEqual([a]);
          expect(await links(ep)).toEqual([b]);
          expect(await state(ep)).toMatchObject({ paid: false });
          await plan().hourlyJob();
          expect(await links(esv)).toEqual([a]);
          expect(await links(ep)).toEqual([b]);
        });
      });

      it("a tax payment more than 30 days after the row's due date stays with Q4", async () => {
        await big();
        at("2026-12-22T10:00:00Z");
        const id = await taxRow(500_000);
        await markPaid(id);
        await pay(300_000, "2026-12-21");
        expect(await links(id)).toEqual([]);
      });
    });
  });

  describe("quarter rollover", () => {
    const ESV = 570_702;
    const plan = () => app.get(PlanService);
    const setup = async (esv = 0) => {
      await ds.query(`UPDATE settings SET esv_quarter=$1`, [esv]);
      await account("black", 5_000_000);
      const fop = await account("fop", 0);
      await income("usdc", "2027-01-25");
      await tx(fop, 1_000_000, "income", { date: "2026-11-05" }); // 6% = 60,000
    };
    const taxRows = () =>
      ds.query(
        `SELECT name, amount::int AS amount, due_on::text AS due_on, tax_quarter, is_estimate, paid_at FROM scheduled_payments WHERE kind='tax' ORDER BY id`,
      );

    it("keeps the reserve from 31 December to 1 January", async () => {
      await setup();
      at("2026-12-31T10:00:00Z");
      const dec = await today();
      expect(dec.state.free).toBe(5_000_000 - 60_000);
      at("2027-01-01T10:00:00Z");
      expect(await plan().ensureTaxEstimate()).toBe(true);
      expect((await today()).state.free).toBe(dec.state.free);
      expect(await taxRows()).toEqual([
        { name: "Налог за 4 кв. 2026 (оценка)", amount: 60_000, due_on: "2027-02-20", tax_quarter: "2026-Q4", is_estimate: true, paid_at: null },
      ]);
    });

    it("moves the reserve by one day of ESV at most, and is idempotent", async () => {
      await setup(ESV);
      at("2026-12-31T10:00:00Z");
      const dec = await today();
      expect(dec.state.free).toBe(5_000_000 - 60_000 - ESV);
      at("2027-01-01T00:01:00Z");
      await plan().ensureTaxEstimate();
      expect(await plan().ensureTaxEstimate()).toBe(false);
      expect(await taxRows()).toHaveLength(1);
      expect(dec.state.free - (await today()).state.free).toBe(Math.round(ESV / 90));
    });

    it("recomputes a limit fixed just after midnight, before the estimate existed", async () => {
      await setup();
      at("2027-01-01T00:00:00Z"); // 02:00 in Kyiv: the 15-minute job has already fixed the day
      const early = await today();
      expect(early.state.free).toBe(5_000_000);
      await plan().ensureTaxEstimate();
      const after = await today();
      expect(after.state.free).toBe(5_000_000 - 60_000);
      expect(after.state.dailyLimit).toBeLessThan(early.state.dailyLimit);
    });

    it("takes off unmatched payments of the ended quarter, and writes nothing when nothing accrued", async () => {
      await setup();
      const fop = (await ds.query(`SELECT id FROM accounts WHERE kind='fop'`))[0].id;
      await tx(fop, -20_000, "tax", { date: "2026-12-01" });
      at("2027-01-01T10:00:00Z");
      await plan().ensureTaxEstimate();
      expect((await taxRows())[0].amount).toBe(40_000);

      await ds.query(`DELETE FROM scheduled_payments`);
      await ds.query(`DELETE FROM transactions`);
      expect(await plan().ensureTaxEstimate()).toBe(false);
      expect(await taxRows()).toHaveLength(0);
    });

    it("does not count rows entered on 20 December on top of the accrual", async () => {
      await setup();
      at("2026-12-20T10:00:00Z");
      expect((await today()).state.free).toBe(5_000_000 - 60_000);
      await api.post("/plan/payments", { kind: "tax", name: "Q4 tax", amount: 75_000, currency: "UAH", due_on: "2027-02-20" }).expect(201);
      expect((await today()).state.free).toBe(5_000_000 - 75_000);
      expect((await taxRows())[0].tax_quarter).toBe("2026-Q4");
      at("2027-01-01T10:00:00Z");
      expect(await plan().ensureTaxEstimate()).toBe(false); // the real row stands
      expect((await today()).state.free).toBe(5_000_000 - 75_000);
    });

    it("a real row for an ended quarter replaces its estimate, with no gap", async () => {
      await setup();
      at("2027-01-05T10:00:00Z");
      await plan().ensureTaxEstimate();
      const id = (await ds.query(`SELECT id FROM scheduled_payments WHERE is_estimate`))[0].id;
      expect((await today()).state.free).toBe(5_000_000 - 60_000);
      await api.post("/plan/payments", { kind: "tax", name: "Levy", amount: 11_000, currency: "UAH", due_on: "2027-02-20" }).expect(201);
      await api.post("/plan/payments", { kind: "tax", name: "Tax", amount: 52_000, currency: "UAH", due_on: "2027-02-20" }).expect(201);
      expect(await ds.query(`SELECT 1 FROM scheduled_payments WHERE id=$1`, [id])).toHaveLength(0);
      expect((await today()).state.free).toBe(5_000_000 - 63_000);
      expect(await plan().ensureTaxEstimate()).toBe(false);
    });

    it("keeps a bridge plan's credit needed across the rollover", async () => {
      await setup();
      await ds.query(`UPDATE accounts SET balance=10000 WHERE kind='black'`);
      at("2026-12-31T10:00:00Z");
      const before = (await api.post("/bridge/preview", { dailyAmount: 45_000 }).expect(201)).body.creditNeeded as number;
      at("2027-01-01T10:00:00Z");
      await plan().ensureTaxEstimate();
      const after = (await api.post("/bridge/preview", { dailyAmount: 45_000 }).expect(201)).body.creditNeeded as number;
      expect(before - after).toBe(45_000); // one day fewer to the income, nothing else
    });
  });

  it("shows cards, fop, credit and binance converted at the USD rate, and flags a stale rate", async () => {
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await account("white", 200_000);
    await account("fop", 300_000);
    await account("jar", 9_999_999);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 10000, 'USD')`);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Cash box', 50000, 'UAH')`);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Not mine', 77777, 'UAH', false)`);
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.5)`);
    const r = await today();
    expect(r.usdRate).toBe(41.5);
    expect(r.rateStale).toBe(false);
    expect(r.accounts).toMatchObject({ own: 1_000_000 + 200_000 + 300_000 + 415_000 + 50_000, credit: 3_000_000, fop: 300_000, binance: 465_000, cash: 0 });

    await ds.query(`UPDATE fx_rates SET fetched_at='2026-10-20T08:00:00Z'`);
    expect((await today()).rateStale).toBe(true);
  });
});

describe("accounts items (task Б25)", () => {
  it("lists where own money is, place by place, adding up exactly to own money", async () => {
    const black = await account("black", 0, { creditLimit: 3_000_000 }); // the whole credit limit is spent
    const white = await account("white", 1_431_300);
    const fop = await account("fop", 300_000);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 12600, 'USD')`);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Cash box', 50000, 'UAH')`);
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.5)`);
    await api.post("/cash/start", { amount: 3_025_000 }).expect(201);
    const r = await today();
    expect(r.accounts.items).toEqual([
      { kind: "black", name: "Чёрная карта", own: -3_000_000, creditLimit: 3_000_000, id: black, source: "account", countsAsOwn: true },
      { kind: "white", name: "Белая карта", own: 1_431_300, id: white, source: "account", countsAsOwn: true },
      { kind: "fop", name: "Счёт ФОП", own: 300_000, id: fop, source: "account", countsAsOwn: true },
      { kind: "cash", name: "Наличные", own: 3_025_000, source: "cash", countsAsOwn: true },
      { kind: "binance", name: "Binance", own: 522_900, currency: "USD", amount: 12_600, id: 1, source: "manual", countsAsOwn: true },
      { kind: "manual", name: "Cash box", own: 50_000, currency: "UAH", amount: 50_000, id: 2, source: "manual", countsAsOwn: true },
    ]);
    const sum = (r.accounts.items as { own: number }[]).reduce((s, i) => s + i.own, 0);
    expect(sum).toBe(r.accounts.own);
    expect(r.accounts.own).toBe(-3_000_000 + 1_431_300 + 300_000 + 3_025_000 + 522_900 + 50_000);
  });

  it("shows a card with part of its credit limit used as a negative amount with its limit", async () => {
    const black = await account("black", 1_000_000, { creditLimit: 3_000_000 });
    const r = await today();
    expect(r.accounts.items).toEqual([
      { kind: "black", name: "Чёрная карта", own: -2_000_000, creditLimit: 3_000_000, id: black, source: "account", countsAsOwn: true },
    ]);
    expect(r.accounts.own).toBe(-2_000_000);
  });

  it("leaves out cash before the wallet starts and Binance when it is not set", async () => {
    const white = await account("white", 500_000);
    const r = await today();
    expect(r.accounts.items).toEqual([{ kind: "white", name: "Белая карта", own: 500_000, id: white, source: "account", countsAsOwn: true }]);
  });

  it("leaves out empty accounts without a credit limit, and shows a currency account with money in its own currency", async () => {
    const white = await account("white", 975_700);
    await account("fop", 0, { currency: "USD" }); // monobank gives one account per currency
    await account("fop", 0, { currency: "EUR" });
    await account("black", 0, { currency: "USD" });
    const black = await account("black", 0, { creditLimit: 3_000_000 }); // empty, but its limit is spent: it stays
    const fopUsd = await account("fop", 12_345, { currency: "USD" });
    const blackEur = await account("black", 5_000, { currency: "EUR" });
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.5), ('EUR', '2026-11-02T08:00:00Z', 48)`);
    const r = await today();
    expect(r.accounts.items).toEqual([
      { kind: "white", name: "Белая карта", own: 975_700, id: white, source: "account", countsAsOwn: true },
      { kind: "black", name: "Чёрная карта", own: -3_000_000, creditLimit: 3_000_000, id: black, source: "account", countsAsOwn: true },
      { kind: "fop", name: "Счёт ФОП", own: Math.round(12_345 * 41.5), currency: "USD", amount: 12_345, id: fopUsd, source: "account", countsAsOwn: true },
      { kind: "black", name: "Чёрная карта", own: 5_000 * 48, currency: "EUR", amount: 5_000, id: blackEur, source: "account", countsAsOwn: true },
    ]);
    const sum = (r.accounts.items as { own: number }[]).reduce((s, i) => s + i.own, 0);
    expect(sum).toBe(r.accounts.own);
  });
});

describe("which accounts are own money (Д2а)", () => {
  const card = (id: number, over: object = {}) => ({ id, source: "account", countsAsOwn: true, ...over });

  it("a new 'other' card is own money from the start, its credit limit taken off like the black card's", async () => {
    const iron = await account("other", 900_000, { creditLimit: 1_000_000 });
    const platinum = await account("other", 210_000);
    const r = await today();
    expect(r.accounts.items).toEqual([
      { kind: "other", name: "Карта monobank", own: -100_000, creditLimit: 1_000_000, ...card(iron) },
      { kind: "other", name: "Карта monobank", own: 210_000, ...card(platinum) },
    ]);
    expect(r.accounts.own).toBe(110_000);
    expect(r.accounts.credit).toBe(1_000_000);
    expect(r.accounts.setAside).toEqual([]);
  });

  it("a jar stays set aside, by its own title, until the person switches it on", async () => {
    const jar = await account("jar", 2_000_000);
    await ds.query(`UPDATE accounts SET title = 'Отпуск' WHERE id = $1`, [jar]);
    await account("jar", 0); // an empty jar is not a place money lies
    let r = await today();
    expect(r.accounts.items).toEqual([]);
    expect(r.accounts.setAside).toEqual([{ kind: "jar", name: "Отпуск", own: 2_000_000, ...card(jar, { countsAsOwn: false }) }]);
    expect(r.accounts.own).toBe(0);

    await api.patch(`/plan/accounts/${jar}`, { countsAsOwn: true }).expect(200);
    r = (await api.get("/today").expect(200)).body;
    expect(r.accounts.items).toEqual([{ kind: "jar", name: "Отпуск", own: 2_000_000, ...card(jar) }]);
    expect(r.accounts.own).toBe(2_000_000);
  });

  it("an account switched off stops being own money and the day's limit moves at once; its purchases still spend the limit", async () => {
    const black = await account("black", 5_000_000);
    const white = await account("white", 1_000_000);
    await income("fop", "2026-11-12");
    await tx(white, -42_000, "spend");
    const before = await today();
    expect(before.accounts.own).toBe(6_000_000);
    expect(before.state.leftToday).toBe(before.state.dailyLimit - 42_000);

    const res = await api.patch(`/plan/accounts/${white}`, { countsAsOwn: false }).expect(200);
    expect(res.body).toEqual({ id: white, kind: "white", name: "Белая карта", countsAsOwn: false });
    const after = (await api.get("/today").expect(200)).body;
    expect(after.accounts.own).toBe(5_000_000);
    expect(after.accounts.items).toEqual([{ kind: "black", name: "Чёрная карта", own: 5_000_000, ...card(black) }]);
    expect(after.accounts.setAside).toEqual([{ kind: "white", name: "Белая карта", own: 1_000_000, ...card(white, { countsAsOwn: false }) }]);
    // Own money fell by the card's balance (10 000 ₴ over 10 days): the day's row is fixed afresh, not tomorrow.
    expect(after.state.dailyLimit).toBe(before.state.dailyLimit - 100_000);
    expect(after.state.leftToday).toBe(after.state.dailyLimit - 42_000);

    await api.patch(`/plan/accounts/${white}`, { countsAsOwn: true }).expect(200);
    const back = (await api.get("/today").expect(200)).body;
    expect(back.accounts.own).toBe(6_000_000);
    expect(back.state.dailyLimit).toBe(before.state.dailyLimit);
  });

  it("an account the migration marked off stays off, whatever its kind", async () => {
    const white = await account("white", 1_000_000);
    const platinum = await account("other", 210_000);
    await ds.query(`UPDATE accounts SET counts_as_own = false WHERE id = $1`, [platinum]);
    const r = await today();
    expect(r.accounts.own).toBe(1_000_000);
    expect(r.accounts.items).toEqual([{ kind: "white", name: "Белая карта", own: 1_000_000, ...card(white) }]);
    expect(r.accounts.setAside).toEqual([{ kind: "other", name: "Карта monobank", own: 210_000, ...card(platinum, { countsAsOwn: false }) }]);
  });

  /** Switches the account off and reads «Сегодня» as the app does, with the day's row the switch fixed afresh. */
  const switchOff = async (id: number) => {
    await api.patch(`/plan/accounts/${id}`, { countsAsOwn: false }).expect(200);
    return (await api.get("/today").expect(200)).body;
  };
  const neverRaises = (before: { state: Record<string, number> }, after: { state: Record<string, number> }) => {
    for (const k of ["free", "dailyLimit", "leftToday"]) expect(after.state[k], k).toBeLessThanOrEqual(before.state[k]!);
  };

  it("switching off a card in debt hides no debt: own money, the credit and the limit stay as they were", async () => {
    const black = await account("black", 1_000_000, { creditLimit: 3_000_000 });
    const white = await account("white", 500_000);
    await income("fop", "2026-11-12");
    await tx(black, -42_000, "spend");
    const before = await today();
    expect(before.accounts.own).toBe(-1_500_000);
    const after = await switchOff(black);
    neverRaises(before, after);
    expect(after.state).toEqual(before.state);
    expect(after.accounts.own).toBe(-1_500_000);
    expect(after.accounts.credit).toBe(3_000_000);
    // The debt stays among own money, marked as switched off; nothing of the card is set aside.
    expect(after.accounts.items).toEqual([
      { kind: "black", name: "Чёрная карта", own: -2_000_000, creditLimit: 3_000_000, ...card(black, { countsAsOwn: false }) },
      { kind: "white", name: "Белая карта", own: 500_000, ...card(white) },
    ]);
    expect(after.accounts.setAside).toEqual([]);
  });

  it("switching off a card with money above its credit limit sets aside only that money and keeps the credit", async () => {
    const black = await account("black", 4_000_000, { creditLimit: 3_000_000 });
    const white = await account("white", 500_000);
    await income("fop", "2026-11-12");
    await tx(black, -42_000, "spend");
    const before = await today();
    expect(before.accounts.own).toBe(1_500_000);
    const after = await switchOff(black);
    neverRaises(before, after);
    expect(after.state.dailyLimit).toBeLessThan(before.state.dailyLimit);
    // Its purchases still spend the limit.
    expect(after.state.leftToday).toBe(after.state.dailyLimit - 42_000);
    expect(after.accounts.own).toBe(500_000);
    expect(after.accounts.credit).toBe(3_000_000);
    expect(after.accounts.items).toEqual([{ kind: "white", name: "Белая карта", own: 500_000, ...card(white) }]);
    expect(after.accounts.setAside).toEqual([
      { kind: "black", name: "Чёрная карта", own: 1_000_000, creditLimit: 3_000_000, ...card(black, { countsAsOwn: false }) },
    ]);
  });

  it("an 'other' card the migration marked off, in debt: its debt now lowers own money and its limit enters the credit (risk 14)", async () => {
    // Before Д2а such a card was left out whole: its debt was invisible and its limit was not credit.
    const iron = await account("other", 900_000, { creditLimit: 1_000_000 });
    const white = await account("white", 500_000);
    await ds.query(`UPDATE accounts SET counts_as_own = false WHERE id = $1`, [iron]); // as migration 0038 marks it
    const r = await today();
    expect(r.accounts.own).toBe(400_000);
    expect(r.accounts.credit).toBe(1_000_000);
    expect(r.accounts.items).toEqual([
      { kind: "other", name: "Карта monobank", own: -100_000, creditLimit: 1_000_000, ...card(iron, { countsAsOwn: false }) },
      { kind: "white", name: "Белая карта", own: 500_000, ...card(white) },
    ]);
    expect(r.accounts.setAside).toEqual([]);
  });

  it("a switched-off card with its credit limit untouched and nothing owed is set aside at 0 ₴, so it can be switched back (Д2в)", async () => {
    const black = await account("black", 3_000_000, { creditLimit: 3_000_000 });
    const white = await account("white", 500_000);
    await income("fop", "2026-11-12");
    const before = await today();
    const after = await switchOff(black);
    // Nothing of the money moves: a card at zero adds zero, and its limit stays credit.
    expect(after.state).toEqual(before.state);
    expect(after.accounts.own).toBe(before.accounts.own);
    expect(after.accounts.credit).toBe(3_000_000);
    expect(after.accounts.items).toEqual([{ kind: "white", name: "Белая карта", own: 500_000, ...card(white) }]);
    expect(after.accounts.setAside).toEqual([
      { kind: "black", name: "Чёрная карта", own: 0, creditLimit: 3_000_000, ...card(black, { countsAsOwn: false }) },
    ]);
  });

  it("a card spent to exactly zero and switched off is set aside at 0 ₴; an empty jar and an empty own account stay hidden (Д2в)", async () => {
    const white = await account("white", 0);
    const fop = await account("fop", 500_000);
    await account("jar", 0); // switched off by default, empty: not a place money lies
    await account("black", 0, { currency: "USD" }); // own, empty, no limit: monobank's spare currency account
    await income("fop", "2026-11-12");
    const before = await today();
    expect(before.accounts.setAside).toEqual([]);
    const after = await switchOff(white);
    expect(after.state).toEqual(before.state);
    expect(after.accounts.own).toBe(500_000);
    expect(after.accounts.items).toEqual([{ kind: "fop", name: "Счёт ФОП", own: 500_000, ...card(fop) }]);
    expect(after.accounts.setAside).toEqual([{ kind: "white", name: "Белая карта", own: 0, ...card(white, { countsAsOwn: false }) }]);
  });

  it("the person names an account; an empty name gives the default back", async () => {
    const platinum = await account("other", 210_000);
    const res = await api.patch(`/plan/accounts/${platinum}`, { name: "Детская карта" }).expect(200);
    expect(res.body).toEqual({ id: platinum, kind: "other", name: "Детская карта", countsAsOwn: true });
    expect((await today()).accounts.items[0].name).toBe("Детская карта");
    await api.patch(`/plan/accounts/${platinum}`, { name: null }).expect(200);
    expect((await today()).accounts.items[0].name).toBe("Карта monobank");
  });

  it("refuses the wallet, an unknown account and a bad body", async () => {
    await api.post("/cash/start", { amount: 100_000 }).expect(201);
    const cash = (await ds.query(`SELECT id FROM accounts WHERE kind = 'cash'`))[0].id as number;
    const white = await account("white", 1_000);
    await api.patch(`/plan/accounts/${cash}`, { countsAsOwn: false }).expect(400);
    await api.patch(`/plan/accounts/999999`, { countsAsOwn: false }).expect(404);
    await api.patch(`/plan/accounts/${white}`, { countsAsOwn: "no" }).expect(400);
    await api.patch(`/plan/accounts/${white}`, { kind: "black" }).expect(400);
    await api.patch(`/plan/accounts/${white}`, { name: "" }).expect(400);
  });

  it("a balance kept by hand carries its id; one set aside is listed with the set-aside accounts", async () => {
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.5), ('EUR', '2026-11-02T08:00:00Z', 48)`);
    const binance = (await api.post("/plan/manual-balances", { name: "Binance", amount: 12_600, currency: "USD", counts_as_own: true }).expect(201)).body.id;
    const deposit = (await api.post("/plan/manual-balances", { name: "Депозит", amount: 100_000, currency: "EUR", counts_as_own: false }).expect(201)).body.id;
    const r = await today();
    expect(r.accounts.items).toEqual([
      { kind: "binance", name: "Binance", own: 522_900, currency: "USD", amount: 12_600, id: binance, source: "manual", countsAsOwn: true },
    ]);
    expect(r.accounts.setAside).toEqual([
      { kind: "manual", name: "Депозит", own: 4_800_000, currency: "EUR", amount: 100_000, id: deposit, source: "manual", countsAsOwn: false },
    ]);
    expect(r.accounts.own).toBe(522_900);
  });

  it("a balance kept by hand takes only a currency the server can turn into hryvnias", async () => {
    for (const currency of ["UAH", "USD", "EUR"]) {
      await api.post("/plan/manual-balances", { name: currency, amount: 1, currency }).expect(201);
    }
    await api.post("/plan/manual-balances", { name: "x", amount: 1, currency: "XYZ" }).expect(400);
    const id = (await api.post("/plan/manual-balances", { name: "y", amount: 1, currency: "USD" }).expect(201)).body.id;
    await api.patch(`/plan/manual-balances/${id}`, { currency: "XYZ" }).expect(400);
  });
});

describe("bridge mode", () => {
  async function setup() {
    const card = await account("black", 4_032_500, { creditLimit: 3_000_000 });
    await income("fop", "2026-11-20");
    await payment("Rent", 1_700_000, "2026-11-06");
    await payment("Store installment", 529_500, "2026-11-18", "installment");
    return card;
  }
  const plans = () => ds.query(`SELECT daily_amount::int AS daily_amount, credit_plan::int AS credit_plan, closed_on FROM bridge_plans ORDER BY id`);

  it("recommends a plan from the food floor", async () => {
    await setup();
    const r = await today();
    expect(r.state).toMatchObject({ mode: "bridge", daysLeft: 18, free: -1_197_000, dailyLimit: 45_000 });
    expect(r.state.bridge).toMatchObject({ creditNeeded: 2_007_000, shortfall: 0, recommendedDaily: 45_000 });
    expect(r.state.bridge.confirmed).toBe(false);
    expect(await plans()).toHaveLength(0);
  });

  // Б47 (1), option А: what is due on the income day is cash needed before it, like what is due the day before.
  const bridgeOn = async (due: string) => {
    await ds.query(`UPDATE scheduled_payments SET due_on=$1 WHERE name='On income'`, [due]);
    await ds.query(`DELETE FROM daily_snapshots`);
    return (await today()).state.bridge;
  };

  it("a payment due on the income day raises the credit needed like one due the day before", async () => {
    await setup();
    await payment("On income", 500_000, "2026-11-20");
    const onIncome = await bridgeOn("2026-11-20");
    const dayBefore = await bridgeOn("2026-11-19");
    expect(onIncome.creditNeeded).toBe(2_007_000 + 500_000);
    expect(onIncome).toMatchObject({ creditNeeded: dayBefore.creditNeeded, maxDailyWithinCredit: dayBefore.maxDailyWithinCredit });
    expect((await bridgeOn("2026-11-21")).creditNeeded).toBe(2_007_000);
  });

  it("a tax estimate due on the income day is cash needed before it, like one due the day before", async () => {
    await setup();
    await ds.query(
      `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, tax_quarter, is_estimate)
       VALUES ('tax','On income',500000,'UAH','2026-11-20','2026-Q3',true)`,
    );
    const onIncome = await bridgeOn("2026-11-20");
    const dayBefore = await bridgeOn("2026-11-19");
    expect(onIncome).toMatchObject({ creditNeeded: dayBefore.creditNeeded, maxDailyWithinCredit: dayBefore.maxDailyWithinCredit });
    // The day after the income it is an accrual again, not cash needed before the income.
    expect((await bridgeOn("2026-11-21")).creditNeeded).toBeLessThan(onIncome.creditNeeded);
  });

  it("reports the plan as confirmed once one is saved", async () => {
    await setup();
    const saved = await api.post("/bridge", { dailyAmount: 100_000 }).expect(201);
    expect(saved.body.state.bridge.confirmed).toBe(true);
    expect((await today()).state.bridge.confirmed).toBe(true);
  });

  it("cancelling closes the plan and returns to the recommendation; a new plan can follow", async () => {
    await setup();
    await api.post("/bridge", { dailyAmount: 100_000 }).expect(201);
    const cancelled = await api.delete("/bridge").expect(200);
    expect(cancelled.body.state.bridge.confirmed).toBe(false);
    expect(cancelled.body.state.dailyLimit).toBe(45_000);
    expect((await plans())[0].closed_on).not.toBeNull();

    const again = await api.post("/bridge", { dailyAmount: 60_000 }).expect(201);
    expect(again.body.state.bridge.confirmed).toBe(true);
    expect(await plans()).toHaveLength(2);
  });

  it("cancelling with no open plan changes nothing, the day's limit stays fixed", async () => {
    const card = await setup();
    const before = await today();
    await setBalance(card, 4_532_500);
    const r = await api.delete("/bridge").expect(200);
    expect(r.body.state.dailyLimit).toBe(before.state.dailyLimit);
    expect(await plans()).toHaveLength(0);
  });

  it("saves the choice, keeps credit_plan on ordinary spending, and recomputes it on new payments or a new income date", async () => {
    const card = await setup();
    const saved = await api.post("/bridge", { dailyAmount: 100_000 }).expect(201);
    expect(saved.body.state.dailyLimit).toBe(100_000);
    expect(await plans()).toEqual([{ daily_amount: 100_000, credit_plan: 2_997_000, closed_on: null }]);

    await tx(card, -30_000, "spend");
    await setBalance(card, 4_002_500);
    const r = await today();
    expect(r.state.dailyLimit).toBe(100_000);
    expect(r.state.leftToday).toBe(70_000);
    expect((await plans())[0].credit_plan).toBe(2_997_000);

    await payment("Phone", 100_000, "2026-11-10");
    await today();
    // free = 1,002,500 - 1,700,000 - 529,500 - 100,000 = -1,327,000; plus 18 * 100,000
    expect((await plans())[0].credit_plan).toBe(1_327_000 + 1_800_000);

    await ds.query(`UPDATE income_events SET expected_on='2026-11-24'`);
    await today();
    // 22 days left
    expect((await plans())[0].credit_plan).toBe(1_327_000 + 2_200_000);
  });

  it("flags going past the plan as a bad case", async () => {
    const card = await setup();
    await api.post("/bridge", { dailyAmount: 100_000 }).expect(201);
    await tx(card, -10_000, "spend", { date: "2026-11-01" });
    await setBalance(card, 3_000_000 - 2_997_000 - 5_000);
    const r = await today();
    expect(r.state.bridge.overPlan).toBe(true);
    const bad = r.badCases.find((b: { id: string }) => b.id.startsWith("bridge_over_plan:"));
    // the id carries the plan id, so a later plan that goes over alerts again
    expect(bad.id).toBe(`bridge_over_plan:${(await ds.query(`SELECT id FROM bridge_plans`))[0].id}`);
    // ЯВ19: by the vocabulary, «План до дохода»; the minus means the pace covers no day, so no tail follows.
    expect(r.runOutOn).toBe("2026-11-02");
    expect(bad.text).toMatch(/^Минус на картах больше, чем в плане до дохода, на \d[\d\u00A0]*\u00A0₴\.$/);
  });

  it("closes the plan once free is no longer negative", async () => {
    const card = await setup();
    await api.post("/bridge", { dailyAmount: 100_000 }).expect(201);
    await setBalance(card, 10_000_000);
    const r = await today();
    expect(r.state.mode).toBe("normal");
    expect((await plans())[0].closed_on).not.toBeNull();
    expect(r.state.dailyLimit).toBeGreaterThan(100_000);
  });

  it("confirms a plan the credit limit does not cover: the day's limit is the chosen amount (А22)", async () => {
    await setup();
    // 18 * 200,000 + 1,197,000 = 4,797,000 needed, 3,000,000 of credit: 1,797,000 short
    const saved = await api.post("/bridge", { dailyAmount: 200_000 }).expect(201);
    expect(saved.body.state).toMatchObject({ dailyLimit: 200_000, leftToday: 200_000 });
    expect(saved.body.state.bridge).toMatchObject({ confirmed: true, shortfall: 1_797_000 });
    expect(await plans()).toEqual([{ daily_amount: 200_000, credit_plan: 4_797_000, closed_on: null }]);
    expect((await today()).state.dailyLimit).toBe(200_000);
  });

  it("confirms a plan when the account has no credit limit at all (А22)", async () => {
    await setup();
    await ds.query(`UPDATE accounts SET credit_limit=0, balance=1032500`); // the same own money, no credit
    const saved = await api.post("/bridge", { dailyAmount: 10_000 }).expect(201);
    expect(saved.body.state.dailyLimit).toBe(10_000);
    expect(saved.body.state.bridge).toMatchObject({ confirmed: true, shortfall: 1_197_000 + 18 * 10_000 });
    expect((await today()).state.dailyLimit).toBe(10_000);
  });

  it("refuses a malformed plan or a plan outside bridge mode", async () => {
    await setup();
    await api.post("/bridge", { dailyAmount: 0 }).expect(400);
    await api.post("/bridge", { dailyAmount: 1.5 }).expect(400);
    expect(await plans()).toHaveLength(0);
    await ds.query(`UPDATE accounts SET balance=50000000`);
    await api.post("/bridge", { dailyAmount: 100_000 }).expect(409);
  });

  it("keeps the owner's choice when today's own spending caused bridge mode", async () => {
    const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await income("fop", "2026-11-12");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 100_000 });
    await tx(card, -1_100_000, "spend");
    await setBalance(card, 2_900_000);
    const crossed = await today();
    expect(crossed.state.mode).toBe("bridge");
    expect(crossed.state.dailyLimit).toBe(100_000); // fixed for the day until a plan is chosen
    const chosen = await api.post("/bridge", { dailyAmount: 45_000 }).expect(201);
    expect(chosen.body.state.dailyLimit).toBe(45_000);
    expect((await today()).state.dailyLimit).toBe(45_000);
  });

  describe("the day the shortage came on", () => {
    const calendar = async () => (await api.get("/today/calendar?month=2026-11").expect(200)).body;
    const month = async () => (await calendar()).days;
    const fixed = (date: string, amount: number, mode: string) =>
      ds.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ($1,$2,$3)`, [date, amount, mode]);
    /** An ordinary 1 November, then 2 November begins ordinary too: 1 000 ₴ for the day. */
    async function ordinaryMorning() {
      const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
      await income("fop", "2026-11-12");
      at("2026-11-01T10:00:00Z");
      expect((await today()).state.shortageStart).toBeUndefined();
      at("2026-11-02T10:00:00Z");
      const morning = await today();
      expect(morning.state).toMatchObject({ mode: "normal", dailyLimit: 100_000 });
      expect(morning.state.shortageStart).toBeUndefined();
      return card;
    }

    it("while the day keeps its morning limit, names the limit that applies from tomorrow", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      // The numbers are the same as before: only the mark is new.
      const crossed = await today();
      expect(crossed.state).toMatchObject({ mode: "bridge", dailyLimit: 100_000, leftToday: -1_000_000 });
      expect(crossed.state.shortageStart).toEqual({ nextLimit: 45_000 });
      // Today's cell keeps its limit: nothing judges today, and an older app shows it as before.
      expect((await month()).at(-1)).toEqual({ date: "2026-11-02", limit: 100_000, spent: 1_100_000, status: "today", shortageStart: true });
    });

    it("counts the runway's later days by the limit it names for tomorrow, not by the morning one", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      const crossed = await today();
      expect(crossed.state).toMatchObject({ dailyLimit: 100_000, shortageStart: { nextLimit: 45_000 } });
      const free = crossed.state.free;
      // Today is overspent and spends nothing more; each of the nine days to the 12th spends 450 ₴.
      expect(crossed.runway.points.map((p: { balance: number }) => p.balance)).toEqual([
        free,
        free,
        ...Array.from({ length: 9 }, (_, i) => free - (i + 1) * 45_000),
      ]);
      expect(crossed.runway.reserve).toBe(free - 9 * 45_000);
      // Once the plan fixes the day, nothing is named for tomorrow and the day's own limit runs on.
      const chosen = (await api.post("/bridge", { dailyAmount: 60_000 }).expect(201)).body;
      expect(chosen.state.shortageStart).toEqual({});
      expect(chosen.runway.reserve).toBe(chosen.state.free - 9 * 60_000);
    });

    it("once a plan is confirmed the day's limit already is the new one: marked, with no limit for tomorrow to announce", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      await today();
      const chosen = (await api.post("/bridge", { dailyAmount: 60_000 }).expect(201)).body;
      expect(chosen.state).toMatchObject({ dailyLimit: 60_000, leftToday: 60_000 - 1_100_000 });
      expect(chosen.state.shortageStart).toEqual({});
      expect((await today()).state.shortageStart).toEqual({});
    });

    // A day fixed as ordinary and fixed again mid-day onto the shortage's limit: its limit did change.
    // The payment goes in as in the app (the day is fixed afresh over its row, task Б4); a day with no row
    // at all would be read as one that began in shortage (Б47 (4)).
    it("the same when the day's limit was fixed again mid-day as the shortage one", async () => {
      const card = await ordinaryMorning();
      await tx(card, -30_000, "spend");
      await setBalance(card, 3_970_000);
      await api.post("/plan/payments", { kind: "obligation", name: "Rent", amount: 1_700_000, currency: "UAH", due_on: "2026-11-06" }).expect(201);
      const r = await today();
      expect(r.state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: 15_000 });
      expect(r.state.shortageStart).toEqual({});
      // Fixed once more the same day, it is still that day.
      await api.post("/plan/payments", { kind: "obligation", name: "Phone", amount: 10_000, currency: "UAH", due_on: "2026-11-06" }).expect(201);
      expect((await today()).state.shortageStart).toEqual({});
    });

    it("the next day is an ordinary shortage day; the calendar and the streak both leave the marked day unjudged", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      await api.post("/bridge", { dailyAmount: 60_000 }).expect(201);

      at("2026-11-03T10:00:00Z");
      const next = await today();
      expect(next.state).toMatchObject({ mode: "bridge", dailyLimit: 60_000 });
      expect(next.state.shortageStart).toBeUndefined();
      await tx(card, -10_000, "spend", { date: "2026-11-03" });

      at("2026-11-04T10:00:00Z");
      const later = await today();
      const body = await calendar();
      expect(body.days[0]).toMatchObject({ date: "2026-11-01", status: "within" });
      // Grey for the app: no limit to judge the day by, though far more was spent than the new limit.
      expect(body.days[1]).toEqual({ date: "2026-11-02", limit: null, spent: 1_100_000, status: "no_limit", shortageStart: true });
      expect(body.days[2]).toEqual({ date: "2026-11-03", limit: 60_000, spent: 10_000, status: "within" });
      // 1 and 3 November count; the 2nd neither breaks the row nor adds to it.
      expect(body.streak).toBe(2);
      expect(later.streak).toBe(2);

      await tx(card, -70_000, "spend", { date: "2026-11-04" });
      at("2026-11-05T10:00:00Z");
      await today();
      const after = await calendar();
      expect(after.days[3]).toEqual({ date: "2026-11-04", limit: 60_000, spent: 70_000, status: "over" });
      expect(after.streak).toBe(0);
    });

    it("is not marked when the shortage ended the same day", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      expect((await today()).state.shortageStart).toBeDefined();
      await setBalance(card, 4_500_000);
      expect((await today()).state.shortageStart).toBeUndefined();
      at("2026-11-03T10:00:00Z");
      await today();
      expect((await month())[1]).toEqual({ date: "2026-11-02", limit: 100_000, spent: 1_100_000, status: "far_over" });
    });

    it("a day that began in shortage is not marked when the money rises above zero and falls back", async () => {
      const card = await account("black", 2_900_000, { creditLimit: 3_000_000 });
      await income("fop", "2026-11-12");
      await fixed("2026-11-01", 45_000, "bridge");
      expect((await today()).state).toMatchObject({ mode: "bridge", dailyLimit: 45_000 });
      await tx(card, -60_000, "spend");
      await setBalance(card, 2_840_000);
      const over = await today();
      expect(over.state.leftToday).toBe(-15_000);
      expect(over.state.shortageStart).toBeUndefined();

      await setBalance(card, 4_500_000);
      const up = await today();
      expect(up.state).toMatchObject({ mode: "normal", dailyLimit: 45_000, leftToday: -15_000 });
      expect(up.state.shortageStart).toBeUndefined();
      await setBalance(card, 2_840_000);
      const back = await today();
      expect(back.state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: -15_000 });
      expect(back.state.shortageStart).toBeUndefined();

      at("2026-11-03T10:00:00Z");
      const next = await today();
      const body = await calendar();
      expect(body.days[1]).toEqual({ date: "2026-11-02", limit: 45_000, spent: 60_000, status: "over" });
      expect(body.streak).toBe(0);
      expect(next.streak).toBe(0);
    });

    // Pins a known limit, not a wanted behaviour: this is a real transition day and it stays red.
    // Yesterday was a shortage day, today began ordinary, and the day's row was deleted at the moment
    // of crossing (an action in the plan). Nothing stored tells it from a day that began in shortage;
    // telling them apart needs a stored fact, that is a migration.
    it("known limit: after a shortage day, a day re-fixed at the crossing is not marked", async () => {
      const card = await account("black", 4_000_000, { creditLimit: 3_000_000 });
      await income("fop", "2026-11-12");
      await fixed("2026-11-01", 45_000, "bridge");
      expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 100_000 });
      await tx(card, -60_000, "spend");
      await setBalance(card, 3_940_000);
      await payment("Rent", 1_700_000, "2026-11-06");
      await ds.query(`DELETE FROM daily_snapshots WHERE local_date='2026-11-02'`); // what adding a payment in the app does
      const r = await today();
      expect(r.state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: -15_000 });
      expect(r.state.shortageStart).toBeUndefined();

      at("2026-11-03T10:00:00Z");
      await today();
      const body = await calendar();
      expect(body.days[1]).toEqual({ date: "2026-11-02", limit: 45_000, spent: 60_000, status: "over" });
      expect(body.streak).toBe(0);
    });

    it("is not marked on the very first day: there was no limit before it", async () => {
      await setup();
      const r = await today();
      expect(r.state.mode).toBe("bridge");
      expect(r.state.shortageStart).toBeUndefined();
      expect((await month()).at(-1)).toEqual({ date: "2026-11-02", limit: 45_000, spent: 0, status: "today" });
    });

    it("days fixed by the server before this rule stay as they were, in the calendar and in the streak", async () => {
      // As the old server wrote them: the mode a day began in. The shortage came on on the 2nd, the 3rd began in it.
      const card = await account("black", 2_900_000, { creditLimit: 3_000_000 });
      await income("fop", "2026-11-12");
      await fixed("2026-11-01", 100_000, "normal");
      await fixed("2026-11-02", 100_000, "normal");
      await tx(card, -1_100_000, "spend", { date: "2026-11-02" });
      await fixed("2026-11-03", 45_000, "bridge");
      await tx(card, -40_000, "spend", { date: "2026-11-03" });
      at("2026-11-04T10:00:00Z");
      const r = await today();
      expect(r.state.mode).toBe("bridge");
      expect(r.state.shortageStart).toBeUndefined();
      const body = await calendar();
      expect(body.days).toEqual([
        { date: "2026-11-01", limit: 100_000, spent: 0, status: "within" },
        { date: "2026-11-02", limit: 100_000, spent: 1_100_000, status: "far_over" },
        { date: "2026-11-03", limit: 45_000, spent: 40_000, status: "within" },
        { date: "2026-11-04", limit: 45_000, spent: 0, status: "today" },
      ]);
      expect(body.streak).toBe(1);
      expect(r.streak).toBe(1);
    });

    // Б47 (4), the owner's option А: the day's limit never changed, so it is judged by it like any other day.
    it("a day that began in shortage after an ordinary day is an ordinary shortage day, judged and counted", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend"); // late in the evening: no request follows that day
      await setBalance(card, 2_900_000);
      at("2026-11-02T22:05:00Z"); // 00:05 in Kyiv on the 3rd
      const r = await today();
      expect(r.date).toBe("2026-11-03");
      expect(r.state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: 45_000 });
      expect(r.state.shortageStart).toBeUndefined();
      expect((await month())[1]).toEqual({ date: "2026-11-02", limit: 100_000, spent: 1_100_000, status: "far_over" });
      expect((await month())[2]).toEqual({ date: "2026-11-03", limit: 45_000, spent: 0, status: "today" });
      await tx(card, -40_000, "spend", { date: "2026-11-03" });

      at("2026-11-04T10:00:00Z");
      const next = await today();
      const body = await calendar();
      expect(body.days[2]).toEqual({ date: "2026-11-03", limit: 45_000, spent: 40_000, status: "within" });
      // The 2nd breaks the row; the 3rd starts a new one.
      expect(body.streak).toBe(1);
      expect(next.streak).toBe(1);
    });

    it("a day that began in shortage and went over its limit is red in the calendar", async () => {
      const card = await ordinaryMorning();
      await tx(card, -1_100_000, "spend");
      await setBalance(card, 2_900_000);
      at("2026-11-03T10:00:00Z");
      await today();
      await tx(card, -60_000, "spend", { date: "2026-11-03" });
      expect((await today()).state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: -15_000 });
      at("2026-11-04T10:00:00Z");
      await today();
      expect((await month())[2]).toEqual({ date: "2026-11-03", limit: 45_000, spent: 60_000, status: "over" });
    });
  });

  it("does not rewrite the day's limit when a payment appears mid-day, but does when the income date is set", async () => {
    await account("black", 1_000_000);
    const eventId = await income("fop", "2026-11-12");
    expect((await today()).state.dailyLimit).toBe(100_000);
    await payment("Phone", 200_000, "2026-11-05");
    const after = await today();
    expect(after.state.dailyLimit).toBe(100_000);
    expect(after.state.free).toBe(800_000);
    await api.post(`/plan/incomes/${eventId}/date`, { date: "2026-11-07" }).expect(201);
    const moved = await today();
    expect(moved.state.daysLeft).toBe(5);
    expect(moved.state.dailyLimit).toBe(160_000);
  });

  it("leaves credit_plan alone on a rate change or on paying a payment, but not on a new payment", async () => {
    await setup();
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 40)`);
    await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('obligation','Abroad',1000,'USD','2026-11-10')`);
    await api.post("/bridge", { dailyAmount: 45_000 }).expect(201);
    const plan0 = (await plans())[0].credit_plan;
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T09:00:00Z', 41)`);
    await today();
    expect((await plans())[0].credit_plan).toBe(plan0);
    const paidId = (await ds.query(`SELECT id FROM scheduled_payments WHERE name='Abroad'`))[0].id;
    await api.post(`/plan/payments/${paidId}/mark-paid`).expect(201);
    await today();
    expect((await plans())[0].credit_plan).toBe(plan0);
    await payment("Phone", 100_000, "2026-11-10");
    await today();
    expect((await plans())[0].credit_plan).not.toBe(plan0);
  });

  it("falls back to 45,000 a day when no food floor is set", async () => {
    await setup();
    await ds.query(`UPDATE settings SET food_floor=0`);
    const r = await today();
    expect(r.state.bridge.recommendedDaily).toBe(45_000);
    expect(r.state.dailyLimit).toBe(45_000);
  });

  it("leaves accrued quarter tax out of the credit needed (design example)", async () => {
    await setup();
    await ds.query(`UPDATE settings SET esv_quarter=570702`);
    await payment("Q3 levy and ESV", 794_634, "2026-11-20", "tax");
    const p = await api.post("/bridge/preview", { dailyAmount: 45_000 }).expect(201);
    expect(p.body).toEqual({ dailyAmount: 45_000, creditNeeded: 2_801_634, shortfall: 0 });
  });

  it("previews without saving anything", async () => {
    await setup();
    const ok = await api.post("/bridge/preview", { dailyAmount: 100_000 }).expect(201);
    expect(ok.body).toEqual({ dailyAmount: 100_000, creditNeeded: 2_997_000, shortfall: 0 });
    const over = await api.post("/bridge/preview", { dailyAmount: 200_000 }).expect(201);
    expect(over.body).toEqual({ dailyAmount: 200_000, creditNeeded: 4_797_000, shortfall: 1_797_000 });
    expect(await plans()).toHaveLength(0);
    expect(await ds.query(`SELECT 1 FROM daily_snapshots`)).toHaveLength(0);
  });
});

describe("sync status", () => {
  it("marks stale after six hours but still calculates", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await ds.query(`UPDATE settings SET last_sync_at='2026-11-02T03:00:00Z'`);
    const old = await today();
    expect(old.syncStale).toBe(true);
    expect(old.syncedAt).toBe("2026-11-02T03:00:00.000Z");
    expect(old.state.dailyLimit).toBe(100_000);
    await ds.query(`UPDATE settings SET last_sync_at='2026-11-02T08:00:00Z'`);
    expect((await today()).syncStale).toBe(false);
  });

  it("is not stale on a quiet day when the bank still answers the balance refresh", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await ds.query(`UPDATE settings SET last_sync_at='2026-11-01T20:00:00Z', last_contact_at='2026-11-02T09:30:00Z'`);
    const r = await today();
    expect(r.syncStale).toBe(false);
    expect(r.syncedAt).toBe("2026-11-02T09:30:00.000Z");
    await ds.query(`UPDATE settings SET last_contact_at='2026-11-02T03:00:00Z'`);
    expect((await today()).syncStale).toBe(true);
  });
});

describe("questions, upcoming and run-out", () => {
  it("asks about USDC inside its window, once the date is unknown, and about up to three recipients", async () => {
    const card = await account("black", 5_000_000);
    at("2026-11-16T10:00:00Z");
    await income("usdc", "2026-11-25");
    for (const [n, name] of ["A", "B", "C", "D"].entries()) {
      await tx(card, -1_000, "person_transfer", { counter: name, needsLabel: true, date: "2026-11-1" + String(n + 1) });
    }
    await tx(card, -1_000, "person_transfer", { counter: "A", needsLabel: true, date: "2026-11-16" });
    const r = await today();
    const kinds = r.questions.map((q: { kind: string }) => q.kind);
    expect(kinds.filter((k: string) => k === "usdc_arrived")).toHaveLength(1);
    // The card offers «Да, $5,000»: the question carries the expected amount in cents (Б18).
    expect(r.questions.find((q: { kind: string }) => q.kind === "usdc_arrived")).toMatchObject({ text: "Пришло на Binance?", expectedAmount: 500_000 });
    expect(kinds.filter((k: string) => k === "recipient_label")).toHaveLength(3);
    expect(kinds).not.toContain("income_date");

    at("2026-11-02T10:00:00Z");
    expect((await today()).questions.map((q: { kind: string }) => q.kind)).not.toContain("usdc_arrived");
    await ds.query(`DELETE FROM income_events`);
    // needsIncomeDate stays, but with no expected income there is nothing to answer.
    const none = await today();
    expect(none.state.needsIncomeDate).toBe(true);
    expect(none.questions.map((q: { kind: string }) => q.kind)).not.toContain("income_date");
  });

  it("asks only about real names from the last 30 days, with count and total", async () => {
    const card = await account("black", 5_000_000);
    at("2026-11-16T10:00:00Z");
    await tx(card, -100_000, "person_transfer", { counter: "Таечка", needsLabel: true, date: "2026-11-10" });
    await tx(card, -150_000, "person_transfer", { counter: "Таечка", needsLabel: true, date: "2026-11-12" });
    await tx(card, -150_000, "person_transfer", { counter: "Таечка", needsLabel: true, date: "2026-10-01" }); // older than 30 days
    await tx(card, -5_000, "person_transfer", { counter: "Переказ на картку", needsLabel: true, date: "2026-11-14" });
    await tx(card, -5_000, "person_transfer", { counter: "545708****4563", needsLabel: true, date: "2026-11-15" });
    await tx(card, -5_000, "person_transfer", { counter: "Старий Знайомий", needsLabel: true, date: "2026-10-01" });
    const people = (await today()).questions.filter((q: { kind: string }) => q.kind === "recipient_label");
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ subject: "Таечка", text: "Таечка: 2 перевода, 2\u00A0500\u00A0₴, последний 12 ноя" });
  });

  it("money lent does not use up the day's limit", async () => {
    const card = await account("black", 5_000_000);
    at("2026-11-16T10:00:00Z");
    await tx(card, -100_000, "loan_out", { date: "2026-11-16" });
    const { state } = await today();
    expect(state.leftToday).toBe(state.dailyLimit);
  });

  it("a later generic row does not hide a person known by the same IBAN", async () => {
    const card = await account("black", 5_000_000);
    at("2026-11-16T10:00:00Z");
    await tx(card, -1_000, "person_transfer", { counter: "Таечка", needsLabel: true, date: "2026-11-10" });
    await tx(card, -2_000, "person_transfer", { counter: "Переказ на картку", needsLabel: true, date: "2026-11-15" });
    await ds.query(`UPDATE transactions SET counter_iban='UA00PERSON'`);
    const people = (await today()).questions.filter((q: { kind: string }) => q.kind === "recipient_label");
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ subject: "Таечка", text: "Таечка: 2 перевода, 30\u00A0₴, последний 15 ноя" });
  });

  it("a generic text does not use up one of the three question slots", async () => {
    const card = await account("black", 5_000_000);
    at("2026-11-16T10:00:00Z");
    for (const [n, name] of ["Анна", "Борис", "Віра"].entries()) {
      await tx(card, -1_000, "person_transfer", { counter: name, needsLabel: true, date: `2026-11-0${n + 1}` });
    }
    await tx(card, -1_000, "person_transfer", { counter: "Переказ на картку", needsLabel: true, date: "2026-11-15" });
    const people = (await today()).questions.filter((q: { kind: string }) => q.kind === "recipient_label");
    expect(people.map((q: { subject: string }) => q.subject).sort()).toEqual(["Анна", "Борис", "Віра"]);
  });

  describe("a transfer to the owner's account elsewhere (Б10)", () => {
    /** A row as the bank sends it: no type yet, classified by the server. */
    const bankRow = async (
      accountId: number,
      amount: number,
      over: { amountUah?: number; description?: string; time?: string; counterIban?: string; needsLabel?: boolean } = {},
    ) => {
      seq++;
      return (
        await ds.query(
          `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, mcc, amount, amount_uah, type_source, counter_iban, needs_label, raw)
           VALUES ($1,$2,$3,'2026-11-16',$4,4829,$5,$6,'auto',$7,$8,'{}') RETURNING id`,
          [
            `tx-${seq}`, accountId, `2026-11-16T${over.time ?? "09:00:00"}Z`, over.description ?? "Переказ на картку", amount, over.amountUah ?? amount,
            over.counterIban ?? null, over.needsLabel ?? false,
          ],
        )
      )[0].id as number;
    };
    const classifyAll = () => app.get(ReclassifyService).reclassifyPending();
    const typeOf = async (id: number) => (await ds.query(`SELECT type FROM transactions WHERE id=$1`, [id]))[0].type;
    const people = (r: { questions: { id: string; kind: string }[] }) => r.questions.filter((q) => q.kind === "recipient_label");

    it("hryvnia for dollars between own accounts is an own transfer and spends nothing", async () => {
      const card = await account("black", 5_000_000);
      const dollars = await account("black", 50_000, { currency: "USD" });
      at("2026-11-16T10:00:00Z");
      const before = await today();
      // 4 130 ₴ left the card; the $100 that arrived is worth 4 100 ₴ at the day's rate.
      const out = await bankRow(card, -413_000, { time: "09:00:00" });
      const inn = await bankRow(dollars, 10_000, { amountUah: 410_000, time: "09:00:40", description: "З гривневого рахунку" });
      await classifyAll();
      expect([await typeOf(out), await typeOf(inn)]).toEqual(["own_transfer", "own_transfer"]);
      const r = await today();
      expect(r.state.leftToday).toBe(before.state.dailyLimit);
      expect(people(r)).toEqual([]);
    });

    it("a transfer to a masked card with no other leg is asked about, and «Свой счёт» gives the day back", async () => {
      const card = await account("black", 5_000_000);
      at("2026-11-16T10:00:00Z");
      const before = await today();
      const id = await bankRow(card, -500_000, { description: "545708****4563" });
      await classifyAll();
      expect(await typeOf(id)).toBe("person_transfer");
      const asked = await today();
      // Until it is answered the transfer counts, as it did.
      expect(asked.state.leftToday).toBe(before.state.dailyLimit - 500_000);
      expect(people(asked)).toEqual([
        { id: expect.stringMatching(/^recipient_label:[0-9a-f]{16}$/), kind: "recipient_label", subject: "Карта *4563", text: "Перевод 5\u00A0000\u00A0₴ на карту ··4563 (16 ноя)" },
      ]);

      const key = people(asked)[0]!.id.split(":")[1];
      await api.post("/recipients/label", { counterKey: key, label: "own_account" }).expect(201);
      expect(await typeOf(id)).toBe("own_transfer");
      const answered = await today();
      expect(answered.state.leftToday).toBe(before.state.dailyLimit);
      expect(people(answered)).toEqual([]);
    });

    it("asks about a transfer with only a bank text when the bank gives the account it went to", async () => {
      const card = await account("black", 5_000_000);
      at("2026-11-16T10:00:00Z");
      await bankRow(card, -50_000, { counterIban: "UA213223130000026007233566001" });
      await classifyAll();
      expect(people(await today())).toEqual([
        { id: expect.stringMatching(/^recipient_label:/), kind: "recipient_label", subject: "Переказ на картку", text: "Перевод 500\u00A0₴ (16 ноя): Переказ на картку" },
      ]);
    });

    it("does not ask about transfers with only a bank text and no account: one answer would relabel them all", async () => {
      const card = await account("black", 5_000_000);
      at("2026-11-16T10:00:00Z");
      const before = await today();
      const fresh = await bankRow(card, -50_000, { time: "08:00:00" });
      const other = await bankRow(card, -70_000, { time: "09:00:00", description: "Поповнення «На свято»" });
      await classifyAll();
      expect(await ds.query(`SELECT type, needs_label FROM transactions WHERE id = ANY($1) ORDER BY id`, [[fresh, other]])).toEqual([
        { type: "person_transfer", needs_label: false },
        { type: "person_transfer", needs_label: false },
      ]);
      // A row an older classifier marked keeps its flag, and is still not asked about.
      await bankRow(card, -30_000, { time: "09:30:00", needsLabel: true });
      await ds.query(`UPDATE transactions SET type='person_transfer' WHERE type IS NULL`);
      const r = await today();
      expect(people(r)).toEqual([]);
      // They count against the limit, as before.
      expect(r.state.leftToday).toBe(before.state.dailyLimit - 150_000);
    });
  });

  describe("is this credit from Binance", () => {
    const RATE = 40;
    const received = async () => {
      await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-16T09:00:00Z', $1)`, [RATE]);
      const ev = await income("usdc", "2026-11-25");
      await api.post(`/plan/incomes/${ev}/confirm`).expect(201); // 500,000 cents on Binance
      return ev;
    };
    const matchQs = (r: { questions: { id: string; kind: string; text: string }[] }) => r.questions.filter((q) => q.kind === "usdc_match");

    beforeEach(() => at("2026-11-16T10:00:00Z"));

    it("after a match free falls by exactly the amount that was counted twice", async () => {
      const card = await account("black", 1_000_000);
      const ev = await received();
      await setBalance(card, 1_000_000 + 12_000_000); // 120 000 ₴ lands on the card
      const t = await tx(card, 12_000_000, "person_in", { date: "2026-11-16" });

      const before = await today();
      expect(matchQs(before)).toEqual([
        { id: `usdc_match:${ev}:${t}`, kind: "usdc_match", text: "Пришло 120\u00A0000\u00A0₴ (16 ноя). Это вывод с Binance?" },
      ]);
      expect(before.accounts.binance).toBe(500_000 * RATE);

      await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: t }).expect(201);
      const after = await today();
      expect(before.state.free - after.state.free).toBe(12_000_000);
      expect(after.accounts.binance).toBe(500_000 * RATE - 12_000_000);
      expect(matchQs(after)).toEqual([]);
      expect((await api.get("/transactions").expect(200)).body.items[0]).toMatchObject({ id: t, type: "own_transfer" });
    });

    it("answering no leaves free alone and does not ask again", async () => {
      const card = await account("black", 1_000_000);
      await received();
      const t = await tx(card, 100_000, "cash_in", { date: "2026-11-16" });
      const before = await today();
      expect(matchQs(before)).toHaveLength(1);
      await api.post(`/plan/transactions/${t}/not-usdc`).expect(201);
      const after = await today();
      expect(matchQs(after)).toEqual([]);
      expect(after.state.free).toBe(before.state.free);
    });

    it("asks about three at most, the oldest first, then the next", async () => {
      const card = await account("black", 1_000_000);
      await received();
      const ids: number[] = [];
      for (const d of ["10", "11", "12", "13"]) ids.push(await tx(card, 200_000, "person_in", { date: `2026-11-${d}` }));
      const shown = matchQs(await today()).map((q) => Number(q.id.split(":")[2]));
      expect(shown).toEqual(ids.slice(0, 3));
      await api.post(`/plan/transactions/${ids[0]}/not-usdc`).expect(201);
      expect(matchQs(await today()).map((q) => Number(q.id.split(":")[2]))).toEqual(ids.slice(1));
    });

    it("stays silent below 1 000 ₴, with nothing on Binance, without a received event, or for history", async () => {
      const card = await account("black", 1_000_000);
      await tx(card, 500_000, "person_in", { date: "2026-11-16" });
      await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 100, 'USD')`);
      await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-16T09:00:00Z', $1)`, [RATE]);
      expect(matchQs(await today())).toEqual([]); // no USDC received yet

      await ds.query(`DELETE FROM transactions`);
      await ds.query(`DELETE FROM fx_rates`);
      await ds.query(`DELETE FROM manual_balances`);
      await received();
      await tx(card, 99_999, "person_in", { date: "2026-11-16" });
      await tx(card, 500_000, "person_in", { date: "2026-10-31" }); // before the income's month
      expect(matchQs(await today())).toEqual([]);

      const t = await tx(card, 100_000, "person_in", { date: "2026-11-16" });
      expect(matchQs(await today())).toHaveLength(1);
      await ds.query(`UPDATE settings SET tracking_start='2026-11-17'`);
      expect(matchQs(await today())).toEqual([]); // before tracking began
      await ds.query(`UPDATE settings SET tracking_start='2026-01-01'`);
      await ds.query(`UPDATE manual_balances SET amount=0 WHERE name='Binance'`);
      expect(matchQs(await today())).toEqual([]);
      await ds.query(`UPDATE manual_balances SET amount=100 WHERE name='Binance'`);
      await ds.query(`DELETE FROM fx_rates`);
      expect(matchQs(await today())).toEqual([]); // no rate, nothing could be lowered
      expect(t).toBeGreaterThan(0);
    });
  });

  describe("is this the payment (task Б8)", () => {
    type Q = { id: string; kind: string; text: string; detail?: string };
    const paidQs = (r: { questions: Q[] }) => r.questions.filter((q) => q.kind === "payment_paid");
    const plan = async (name: string, amount: number, due: string, kind = "obligation"): Promise<number> =>
      (
        await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ($1,$2,$3,'UAH',$4) RETURNING id`, [
          kind, name, amount, due,
        ])
      )[0].id;
    const limitRow = async () => Number((await ds.query(`SELECT daily_limit FROM daily_snapshots WHERE local_date='2026-11-22'`))[0].daily_limit);

    beforeEach(() => at("2026-11-22T10:00:00Z"));

    it("asks about a payment 20 days overdue with an operation of its amount", async () => {
      const card = await account("black", 5_000_000);
      const rent = await plan("Аренда", 1_700_000, "2026-11-02");
      const t = await tx(card, -1_700_000, "person_transfer", { date: "2026-11-01", description: "Іван П." });
      expect(paidQs(await today())).toEqual([
        { id: `payment_paid:${rent}:${t}`, kind: "payment_paid", text: "Это оплата «Аренда» 17\u00A0000\u00A0₴?", detail: "Іван П. · 1 ноя · срок платежа 2 ноя" },
      ]);
    });

    // Б45: the caption names the payment's due date, so the owner sees which month is asked about.
    it("with October's and November's rent both unpaid, names October's due date for a November transfer", async () => {
      const card = await account("black", 5_000_000);
      const october = await plan("Аренда", 1_000_000, "2026-10-15");
      await plan("Аренда", 1_000_000, "2026-11-15");
      const t = await tx(card, -1_000_000, "person_transfer", { date: "2026-11-12", description: "Іван П." });
      expect(paidQs(await today())).toEqual([
        { id: `payment_paid:${october}:${t}`, kind: "payment_paid", text: "Это оплата «Аренда» 10\u00A0000\u00A0₴?", detail: "Іван П. · 12 ноя · срок платежа 15 окт" },
      ]);
    });

    it("without the operation's description, the caption starts with its date", async () => {
      const card = await account("black", 5_000_000);
      const rent = await plan("Аренда", 1_700_000, "2026-11-02");
      const t = await tx(card, -1_700_000, "person_transfer", { date: "2026-11-01", description: "" });
      expect(paidQs(await today())).toEqual([
        { id: `payment_paid:${rent}:${t}`, kind: "payment_paid", text: "Это оплата «Аренда» 17\u00A0000\u00A0₴?", detail: "1 ноя · срок платежа 2 ноя" },
      ]);
    });

    it("waits while the payment is 10 days overdue, for an operation a week before its due date", async () => {
      // Б31: an operation within five days of the due date is asked about at once; this one is not.
      const card = await account("black", 5_000_000);
      await plan("Аренда", 1_700_000, "2026-11-12");
      await tx(card, -1_700_000, "person_transfer", { date: "2026-11-05" });
      expect(paidQs(await today())).toEqual([]);
    });

    it("does not offer an operation that already paid another payment, nor ask about a tax", async () => {
      const card = await account("black", 5_000_000);
      const rent = await plan("Аренда", 1_700_000, "2026-11-02");
      const other = await plan("Другое", 1_700_000, "2026-11-01");
      const t = await tx(card, -1_700_000, "person_transfer", { date: "2026-11-01" });
      await ds.query(`UPDATE scheduled_payments SET paid_at=now(), transaction_id=$2 WHERE id=$1`, [other, t]);
      expect(paidQs(await today())).toEqual([]);

      // Linked through the «Оплачено» sheet instead.
      await ds.query(`UPDATE scheduled_payments SET transaction_id=NULL WHERE id=$1`, [other]);
      await ds.query(`INSERT INTO payment_links (payment_id, transaction_id) VALUES ($1,$2)`, [other, t]);
      expect(paidQs(await today())).toEqual([]);

      await ds.query(`DELETE FROM scheduled_payments`);
      await plan("Налог", 1_700_000, "2026-11-02", "tax");
      expect(paidQs(await today())).toEqual([]);
      expect(rent).toBeGreaterThan(0);
    });

    it("after «Нет» the pair is not asked again, and the next operation may be", async () => {
      const card = await account("black", 5_000_000);
      const rent = await plan("Аренда", 1_700_000, "2026-11-02");
      const first = await tx(card, -1_700_000, "person_transfer", { date: "2026-11-02" });
      const second = await tx(card, -1_700_000, "cash_out", { date: "2026-11-05" });
      expect(paidQs(await today()).map((q) => q.id)).toEqual([`payment_paid:${rent}:${first}`]);

      await api.post(`/plan/payments/${rent}/not-paid-by`, { transactionId: first }).expect(201);
      await api.post(`/plan/payments/${rent}/not-paid-by`, { transactionId: first }).expect(201); // a second tap changes nothing
      expect(paidQs(await today()).map((q) => q.id)).toEqual([`payment_paid:${rent}:${second}`]);
      await api.post(`/plan/payments/${rent}/not-paid-by`, { transactionId: second }).expect(201);
      expect(paidQs(await today())).toEqual([]);

      await api.post(`/plan/payments/99999/not-paid-by`, { transactionId: first }).expect(404);
      await api.post(`/plan/payments/${rent}/not-paid-by`, { transactionId: 99999 }).expect(404);
      await api.post(`/plan/payments/${rent}/not-paid-by`, {}).expect(400);
    });

    it("after «Да» through the «Оплачено» path the payment is paid, the question gone and the limit fixed afresh", async () => {
      const card = await account("black", 5_000_000);
      const rent = await plan("Аренда", 1_700_000, "2026-11-02");
      const t = await tx(card, -1_700_000, "person_transfer", { date: "2026-11-01" });
      expect(paidQs(await today()).map((q) => q.id)).toEqual([`payment_paid:${rent}:${t}`]);
      const limitBefore = await limitRow();

      await api.post(`/cash/payments/${rent}/links`, { transactionIds: [t] }).expect(201);
      const row = (await ds.query(`SELECT paid_at FROM scheduled_payments WHERE id=$1`, [rent]))[0];
      expect(row.paid_at).not.toBeNull();
      expect(await ds.query(`SELECT payment_id, transaction_id FROM payment_links`)).toEqual([{ payment_id: rent, transaction_id: t }]);
      // The payment no longer holds its money: the day's row is replaced at once, not at midnight.
      expect(await limitRow()).toBeGreaterThan(limitBefore);
      expect(paidQs(await today())).toEqual([]);
    });

    it("asks about two payments at most, the oldest due first", async () => {
      const card = await account("black", 5_000_000);
      const ids: number[] = [];
      for (const [n, due] of ["2026-11-03", "2026-11-01", "2026-11-02"].entries()) {
        ids.push(await plan(`Платёж ${n}`, 100_000 * (n + 1), due));
        await tx(card, -100_000 * (n + 1), "person_transfer", { date: due });
      }
      expect(paidQs(await today()).map((q) => Number(q.id.split(":")[1]))).toEqual([ids[1], ids[2]]);
    });

    describe("a rent paid by a transfer near its due date is asked about at once (Б31)", () => {
      const spent = (r: { state: { dailyLimit: number; leftToday: number } }) => r.state.dailyLimit - r.state.leftToday;

      it("asks on the day of the transfer, the day before the rent is due", async () => {
        const card = await account("black", 20_000_000);
        await income("fop", "2026-12-10");
        const rent = await plan("Аренда", 1_000_000, "2026-11-23");
        const t = await tx(card, -1_000_000, "person_transfer", { date: "2026-11-22", description: "Іван П." });
        const r = await today();
        expect(paidQs(r)).toEqual([
          { id: `payment_paid:${rent}:${t}`, kind: "payment_paid", text: "Это оплата «Аренда» 10\u00A0000\u00A0₴?", detail: "Іван П. · 22 ноя · срок платежа 23 ноя" },
        ]);
        // Until the owner answers, the transfer is today's spending.
        expect(spent(r)).toBe(1_000_000);
      });

      it("takes a transfer up to 20 ₴ short, but not 50 ₴", async () => {
        const card = await account("black", 20_000_000);
        const rent = await plan("Аренда", 1_000_000, "2026-11-23");
        const short = await tx(card, -998_500, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today()).map((q) => q.id)).toEqual([`payment_paid:${rent}:${short}`]);
        await ds.query(`DELETE FROM transactions`);
        await tx(card, -995_000, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);
      });

      it("«Да»: the transfer leaves today's spending and the day is fixed afresh at once", async () => {
        const card = await account("black", 10_000_000);
        await income("fop", "2026-12-10");
        const rent = await plan("Аренда", 1_000_000, "2026-11-23");
        await fix(); // the morning: the rent is reserved, nothing spent yet
        const morning = await limitRow();
        await setBalance(card, 8_970_000);
        const t = await tx(card, -1_000_000, "person_transfer", { date: "2026-11-22" });
        await tx(card, -30_000, "spend", { date: "2026-11-22" });
        const before = await today();
        expect(paidQs(before).map((q) => q.id)).toEqual([`payment_paid:${rent}:${t}`]);
        expect(spent(before)).toBe(1_030_000);
        expect(before.state.leftToday).toBeLessThan(0); // the day is over its limit

        // A stale row, to see the answer itself replace it rather than the next job.
        await ds.query(`UPDATE daily_snapshots SET daily_limit=1 WHERE local_date='2026-11-22'`);
        await api.post(`/cash/payments/${rent}/links`, { transactionIds: [t] }).expect(201);
        // The rent's money was held from the limit all along and left the account once: the limit stays.
        expect(await limitRow()).toBe(morning);
        const after = (await api.get("/today").expect(200)).body;
        expect(spent(after)).toBe(30_000);
        expect(after.state.dailyLimit).toBe(morning);
        expect(after.state.leftToday).toBe(morning - 30_000);
        expect(after.state.leftToday).toBeGreaterThan(0);
        expect(paidQs(after)).toEqual([]);
      });

      it("«Нет»: the pair is not asked again", async () => {
        const card = await account("black", 20_000_000);
        const rent = await plan("Аренда", 1_000_000, "2026-11-23");
        const t = await tx(card, -1_000_000, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today()).map((q) => q.id)).toEqual([`payment_paid:${rent}:${t}`]);
        await api.post(`/plan/payments/${rent}/not-paid-by`, { transactionId: t }).expect(201);
        expect(paidQs(await today())).toEqual([]);
        at("2026-11-26T10:00:00Z");
        expect(paidQs(await today())).toEqual([]);
      });

      it("does not ask about a payment due more than five days ahead, an own transfer or a tax", async () => {
        const card = await account("black", 20_000_000);
        await plan("Аренда", 1_000_000, "2026-11-28");
        await tx(card, -1_000_000, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);

        await ds.query(`DELETE FROM scheduled_payments; DELETE FROM transactions`);
        await plan("Аренда", 1_000_000, "2026-11-23");
        await tx(card, -1_000_000, "own_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);

        await ds.query(`DELETE FROM scheduled_payments; DELETE FROM transactions`);
        await plan("Налог", 1_000_000, "2026-11-23", "tax");
        await tx(card, -1_000_000, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);
      });

      // Б44: a transfer a little above the payment, and a payment in dollars, are asked about too.
      it("takes a transfer up to 20 ₴ above the payment, but not 21 ₴", async () => {
        const card = await account("black", 20_000_000);
        const rent = await plan("Аренда", 1_000_000, "2026-11-23");
        const over = await tx(card, -1_001_500, "person_transfer", { date: "2026-11-22", description: "Іван П." });
        expect(paidQs(await today())).toEqual([
          { id: `payment_paid:${rent}:${over}`, kind: "payment_paid", text: "Это оплата «Аренда» 10\u00A0000\u00A0₴?", detail: "Іван П. · 22 ноя · срок платежа 23 ноя" },
        ]);
        await ds.query(`DELETE FROM transactions`);
        await tx(card, -1_002_100, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);
      });

      it("asks about a $20 payment at 41.5 for a 850 ₴ debit, naming what left the card; not for 880 ₴", async () => {
        const card = await account("black", 20_000_000);
        await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-21T09:00:00Z', 41.5)`);
        const sub = (
          await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('obligation','Подписка',2000,'USD','2026-11-23') RETURNING id`)
        )[0].id as number;
        const t = await tx(card, -85_000, "person_transfer", { date: "2026-11-22", description: "Netflix" });
        expect(paidQs(await today())).toEqual([
          { id: `payment_paid:${sub}:${t}`, kind: "payment_paid", text: "Это оплата «Подписка» 850\u00A0₴?", detail: "Netflix · 22 ноя · срок платежа 23 ноя" },
        ]);
        await ds.query(`DELETE FROM transactions`);
        await tx(card, -88_000, "person_transfer", { date: "2026-11-22" });
        expect(paidQs(await today())).toEqual([]);
      });
    });
  });

  it("converts upcoming foreign payments with the engine and flags a stale rate", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-10-20T08:00:00Z', 40)`);
    await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('obligation','Abroad',1000,'USD','2026-11-10')`);
    const r = await today();
    expect(r.upcoming).toMatchObject([{ name: "Abroad", amount: 40_000 }]);
    expect(r.rateStale).toBe(true);
  });

  it("lists upcoming payments and the date the money runs out", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Rent", 100_000, "2026-11-06");
    await payment("After income", 100_000, "2026-11-15");
    await payment("Paid", 100_000, "2026-11-04");
    await ds.query(`UPDATE scheduled_payments SET paid_at=now() WHERE name='Paid'`);
    // 7 days of 10,000 spend ending yesterday
    for (let d = 26; d <= 31; d++) await tx(card, -10_000, "spend", { date: `2026-10-${d}` });
    await tx(card, -10_000, "spend", { date: "2026-11-01" });
    const r = await today();
    // `paid`: nothing linked yet (task Б9).
    expect(r.upcoming).toEqual([{ id: expect.any(String), name: "Rent", amount: 100_000, dueOn: "2026-11-06", kind: "obligation", currency: "UAH", paid: 0 }]);
    // free = 900,000 / avg 10,000 per day = 90 days after today
    expect(r.runOutOn).toBe("2027-01-31");
    // The money lasts well past the income: no pace line (А24).
    expect(r.pace).toBeUndefined();
  });

  describe("the pace when the money runs out before the income (А24)", () => {
    /** 53 000 ₴ left, income on 25 November (23 days), and 4 600 ₴ spent each of the last 7 days. */
    const week = async (card: number, daily: number) => {
      for (let d = 26; d <= 31; d++) await tx(card, -daily, "spend", { date: `2026-10-${d}` });
      await tx(card, -daily, "spend", { date: "2026-11-01" });
    };
    const fastWeek = async () => {
      const card = await account("black", 5_300_000);
      await income("fop", "2026-11-25");
      await week(card, 460_000);
    };

    it("names the usual day, the day the money runs out, the income and a calm middle step", async () => {
      await fastWeek();
      const r = await today();
      expect(r.state.free).toBe(5_300_000);
      expect(r.state.dailyLimit).toBe(230_434);
      // 53,000 / 4,600 = 11 whole days; (4,600 + 2,304) / 2 → 3 400 ₴, 15 whole days;
      // from tomorrow (53,000 − 2,304.34) / 22 = 2,304.35 → 2 300 ₴ a day until the income.
      expect(r.pace).toEqual({
        avgDaily: 460_000,
        runOutOn: "2026-11-13",
        incomeOn: "2026-11-25",
        hint: { daily: 340_000, lastsUntil: "2026-11-17", untilIncome: 230_000 },
      });
      expect(r.pace.runOutOn).toBe(r.runOutOn);
    });

    it("keeps the hint after a spend today under the limit", async () => {
      await fastWeek();
      const card = (await ds.query(`SELECT id FROM accounts`))[0].id as number;
      expect((await today()).pace.hint).toEqual({ daily: 340_000, lastsUntil: "2026-11-17", untilIncome: 230_000 });
      await tx(card, -15_000, "spend", { date: "2026-11-02" });
      await setBalance(card, 5_285_000);
      const r = await today();
      // The day's limit stays fixed; (52,850 − 2,154.34 left of today's limit) / 22 = 2,304.35 → 2 300 ₴.
      expect(r.state.dailyLimit).toBe(230_434);
      expect(r.pace).toEqual({
        avgDaily: 460_000,
        runOutOn: "2026-11-13",
        incomeOn: "2026-11-25",
        hint: { daily: 340_000, lastsUntil: "2026-11-17", untilIncome: 230_000 },
      });
    });

    it("keeps the hint after a spend today over the limit, with what lasts from tomorrow", async () => {
      await fastWeek();
      const card = (await ds.query(`SELECT id FROM accounts`))[0].id as number;
      await today();
      await tx(card, -300_000, "spend", { date: "2026-11-02" });
      await setBalance(card, 5_000_000);
      const r = await today();
      expect(r.state.dailyLimit).toBe(230_434);
      // 50,000 / 4,600 = 10 whole days; at 3 400 ₴, 14; nothing is left of today's limit: 50,000 / 22 = 2,272.73 → 2 200 ₴.
      expect(r.pace).toEqual({
        avgDaily: 460_000,
        runOutOn: "2026-11-12",
        incomeOn: "2026-11-25",
        hint: { daily: 340_000, lastsUntil: "2026-11-16", untilIncome: 220_000 },
      });
    });

    it("leaves the limit as it was", async () => {
      const card = await account("black", 5_300_000);
      await income("fop", "2026-11-25");
      await week(card, 10_000);
      const calm = await today();
      await ds.query(`DELETE FROM transactions`);
      await ds.query(`DELETE FROM daily_snapshots`);
      await week(card, 460_000);
      const fast = await today();
      expect(calm.pace).toBeUndefined();
      expect(fast.pace).toBeDefined();
      expect(fast.state.dailyLimit).toBe(calm.state.dailyLimit);
    });

    it("is absent without a known income date", async () => {
      await fastWeek();
      await ds.query(`DELETE FROM income_events`);
      const r = await today();
      expect(r.runOutOn).toBe("2026-11-13");
      expect(r.pace).toBeUndefined();
    });

    it("is absent when nothing was spent", async () => {
      await account("black", 5_300_000);
      await income("fop", "2026-11-25");
      expect((await today()).pace).toBeUndefined();
    });
  });
});

describe("runway to the next income", () => {
  it("draws the money day by day: down by the limit, a step on the payment's day", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Rent", 100_000, "2026-11-06");
    await payment("After income", 100_000, "2026-11-15");
    await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('tax','ЄП',50000,'UAH','2026-11-08')`);
    const r = await today();
    const limit = r.state.dailyLimit;
    const run = r.runway;
    expect(run.endOn).toBe("2026-11-12");
    expect(run.incomeOn).toBe("2026-11-12");
    expect(run.points).toHaveLength(11);
    expect(run.points[0]).toEqual({ date: "2026-11-02", balance: r.state.free + 100_000 });
    expect(run.points[4]).toEqual({ date: "2026-11-06", balance: r.state.free + 100_000 - 4 * limit });
    expect(run.points[5]).toEqual({ date: "2026-11-07", balance: r.state.free - 5 * limit });
    expect(run.reserve).toBe(r.state.free - 10 * limit);
    expect(run.points[10]).toEqual({ date: "2026-11-12", balance: run.reserve });
    expect(run.zeroOn).toBeNull();
    // Taxes are inside the reserve, payments after the income are not in this stretch.
    expect(run.events).toEqual([{ id: r.upcoming.find((u: { name: string }) => u.name === "Rent").id, date: "2026-11-06", name: "Rent", amount: 100_000 }]);
  });

  // Б47 (1), the owner's option А of 18 November: a payment due on the income day is reserved in advance.
  it("a payment due on the income day lowers today's limit like one the day before, and is listed and drawn", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("On income", 100_000, "2026-11-12");
    const onIncome = await today();

    await ds.query(`UPDATE scheduled_payments SET due_on='2026-11-11'`);
    await ds.query(`DELETE FROM daily_snapshots`);
    const dayBefore = await today();
    expect(onIncome.state.free).toBe(1_000_000 - 100_000);
    expect(onIncome.state.dailyLimit).toBe(dayBefore.state.dailyLimit);
    expect(onIncome.state.free).toBe(dayBefore.state.free);

    const id = onIncome.upcoming[0].id;
    expect(onIncome.upcoming).toMatchObject([{ id, name: "On income", amount: 100_000, dueOn: "2026-11-12" }]);
    const run = onIncome.runway;
    expect(run.events).toEqual([{ id, date: "2026-11-12", name: "On income", amount: 100_000 }]);
    expect(run.points[0]).toEqual({ date: "2026-11-02", balance: onIncome.state.free + 100_000 });
    // It leaves before the income: the reserve on the income day is the same as with the payment a day earlier.
    expect(run.points.at(-1)).toEqual({ date: "2026-11-12", balance: run.reserve });
    expect(run.reserve).toBe(dayBefore.runway.reserve);
    expect(run.reserve).toBe(onIncome.state.free - 10 * onIncome.state.dailyLimit);
  });

  it("a payment due the day after the income is still outside the stretch", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("After income", 100_000, "2026-11-13");
    const r = await today();
    expect(r.state.free).toBe(1_000_000);
    expect(r.upcoming).toEqual([]);
    expect(r.runway.events).toEqual([]);
  });

  it("on the income day itself, a payment due that day is still reserved", async () => {
    at("2026-11-12T10:00:00Z");
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Today", 100_000, "2026-11-12");
    const r = await today();
    expect(r.state.free).toBe(900_000);
    expect(r.upcoming).toMatchObject([{ name: "Today", dueOn: "2026-11-12" }]);
    expect(r.runway.points).toEqual([{ date: "2026-11-12", balance: 900_000 }]);
  });

  it("counts what is already spent today and puts an overdue payment on today", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-04");
    await payment("Late", 30_000, "2026-10-28");
    await tx(card, -10_000, "spend", { date: "2026-11-02" });
    const r = await today();
    expect(r.runway.events).toEqual([{ id: r.upcoming[0].id, date: "2026-11-02", name: "Late", amount: 30_000 }]);
    expect(r.runway.points.map((p: { balance: number }) => p.balance)).toEqual([
      r.state.free + 30_000,
      r.state.free - r.state.leftToday,
      r.state.free - r.state.leftToday - r.state.dailyLimit,
    ]);
  });

  it("looks 30 days ahead without an income date and names the day the money ends", async () => {
    await account("black", 100_000);
    await payment("Big", 500_000, "2026-11-10");
    const r = await today();
    expect(r.state.mode).toBe("bridge");
    expect(r.runway.incomeOn).toBeNull();
    expect(r.runway.endOn).toBe("2026-12-02");
    expect(r.runway.points).toHaveLength(31);
    expect(r.runway.reserve).toBeLessThan(0);
    expect(r.runway.zeroOn).not.toBeNull();
    // 1 000 ₴ at 450 ₴ a day: the third day, the 4th, spends the last of it.
    expect(r.runway.zeroOn).toBe("2026-11-04");
  });
});

// СБ3, the owner's answer «12А»: next to the line by the limit, the same stretch at the usual pace.
describe("the usual-pace line to the next income (СБ3)", () => {
  /** The 7 days before 2 November, `daily` kopecks spent on each: the usual day. */
  const week = async (card: number, daily: number) => {
    for (let d = 26; d <= 31; d++) await tx(card, -daily, "spend", { date: `2026-10-${d}` });
    await tx(card, -daily, "spend", { date: "2026-11-01" });
  };
  const balances = (line: { points: { balance: number }[] }) => line.points.map((p) => p.balance);

  it("goes down by the usual day, a step on the payment's day, and leaves the line by the limit as it was", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Rent", 100_000, "2026-11-06");
    await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('tax','ЄП',50000,'UAH','2026-11-08')`);
    const before = await today();
    expect(before.runway.usual).toEqual({ points: before.runway.points, reserve: before.runway.reserve, zeroOn: before.runway.zeroOn });

    await week(card, 30_000);
    const r = await today();
    const free = r.state.free;
    const usual = r.runway.usual;
    expect(Object.keys(usual).sort()).toEqual(["points", "reserve", "zeroOn"]);
    expect(usual.points.map((p: { date: string }) => p.date)).toEqual(r.runway.points.map((p: { date: string }) => p.date));
    // 300 ₴ a day for 10 days; the rent leaves on the 6th; the tax is inside the reserve and is not a step.
    expect(usual.points[0]).toEqual({ date: "2026-11-02", balance: free + 100_000 });
    expect(usual.points[4]).toEqual({ date: "2026-11-06", balance: free + 100_000 - 4 * 30_000 });
    expect(usual.points[5]).toEqual({ date: "2026-11-07", balance: free - 5 * 30_000 });
    expect(usual.reserve).toBe(free - 10 * 30_000);
    expect(usual.points[10]).toEqual({ date: "2026-11-12", balance: usual.reserve });
    expect(usual.zeroOn).toBeNull();
    // The last week's spending moved nothing the app already draws: the limit, the free money, the line by the limit.
    expect(r.state).toEqual(before.state);
    expect({ ...r.runway, usual: null }).toEqual({ ...before.runway, usual: null });
    expect(r.runway.reserve).toBe(free - 10 * r.state.dailyLimit);
    expect(Object.keys(r.runway).sort()).toEqual(["endOn", "events", "incomeOn", "points", "reserve", "usual", "zeroOn"]);
  });

  it("what is left on the income day goes below zero, and the day the money ends is named", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await week(card, 300_000);
    const r = await today();
    expect(r.state.free).toBe(1_000_000);
    // 3 000 ₴ a day from 10 000 ₴: 7 000, 4 000, 1 000 — the 5th spends more than is left.
    expect(balances(r.runway.usual).slice(0, 5)).toEqual([1_000_000, 700_000, 400_000, 100_000, -200_000]);
    expect(r.runway.usual.reserve).toBe(1_000_000 - 10 * 300_000);
    expect(r.runway.usual.zeroOn).toBe("2026-11-05");
    // By the limit the same money lasts until the income.
    expect(r.runway.reserve).toBeGreaterThanOrEqual(0);
    expect(r.runway.zeroOn).toBeNull();
  });

  it("on the income day itself is a single point, a payment due that day already out of it", async () => {
    at("2026-11-12T10:00:00Z");
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Today", 100_000, "2026-11-12");
    for (let d = 5; d <= 11; d++) await tx(card, -30_000, "spend", { date: `2026-11-${String(d).padStart(2, "0")}` });
    const r = await today();
    expect(r.runway.usual).toEqual({ points: [{ date: "2026-11-12", balance: 900_000 }], reserve: 900_000, zeroOn: null });
    expect(r.runway.points).toEqual([{ date: "2026-11-12", balance: 900_000 }]);
  });

  it("puts an overdue payment on today", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-04");
    await payment("Late", 30_000, "2026-10-28");
    await week(card, 50_000);
    const r = await today();
    expect(r.runway.events).toEqual([{ id: r.upcoming[0].id, date: "2026-11-02", name: "Late", amount: 30_000 }]);
    expect(balances(r.runway.usual)).toEqual([r.state.free + 30_000, r.state.free - 50_000, r.state.free - 2 * 50_000]);
  });

  it("today takes what is left of the usual day after what is already spent, and nothing once it is passed", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-04");
    await week(card, 50_000);
    await tx(card, -10_000, "spend", { date: "2026-11-02" });
    const part = await today();
    // 500 ₴ is the usual day and 100 ₴ of it are spent: 400 ₴ more today, 500 ₴ tomorrow.
    expect(balances(part.runway.usual)).toEqual([part.state.free, part.state.free - 40_000, part.state.free - 40_000 - 50_000]);
    // The line by the limit counts today by the limit, as before.
    expect(balances(part.runway)).toEqual([part.state.free, part.state.free - part.state.leftToday, part.state.free - part.state.leftToday - part.state.dailyLimit]);

    await tx(card, -70_000, "spend", { date: "2026-11-02" });
    const over = await today();
    expect(balances(over.runway.usual)).toEqual([over.state.free, over.state.free, over.state.free - 50_000]);
  });

  it("without a spending history goes by the limit: the same points, remainder and last day as the line by the limit", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Rent", 100_000, "2026-11-06");
    // Spent today, and more than a week ago: neither is in the 7 days before today.
    await tx(card, -10_000, "spend", { date: "2026-11-02" });
    await tx(card, -500_000, "spend", { date: "2026-10-25" });
    const r = await today();
    expect(r.runway.points).toHaveLength(11);
    expect(r.runway.usual).toEqual({ points: r.runway.points, reserve: r.runway.reserve, zeroOn: r.runway.zeroOn });
  });

  it("is absent without an income date: there is no graph then (ЯВ20б), and the line by the limit is as before", async () => {
    const card = await account("black", 1_000_000);
    await week(card, 30_000);
    const r = await today();
    expect(r.runway.incomeOn).toBeNull();
    expect(r.runway.points).toHaveLength(31);
    expect(r.runway).not.toHaveProperty("usual");
    expect(Object.keys(r.runway).sort()).toEqual(["endOn", "events", "incomeOn", "points", "reserve", "zeroOn"]);
  });

  it("is absent too when the only income date has passed", async () => {
    const card = await account("black", 1_000_000);
    await income("fop", "2026-10-20");
    await week(card, 30_000);
    const r = await today();
    expect(r.runway.incomeOn).toBeNull();
    expect(r.runway).not.toHaveProperty("usual");
  });
});

describe("the days of this week and the usual day (СБ7а)", () => {
  /** The answer's week, checked against the contract. */
  const weekOf = (r: TodayDto): WeekSpendDto => {
    expect(weekSpendDto.safeParse(r.week).success).toBe(true);
    return r.week!;
  };
  const dates = (w: WeekSpendDto) => w.days.map((d) => d.date);
  const sums = (w: WeekSpendDto) => w.days.map((d) => d.spent);
  /** The day headers of «Траты» in «Операции» («из лимита»), signed as the operations are: spending is below zero. */
  const headers = async (from: string, to: string) =>
    (await api.get(`/transactions?group=spend&from=${from}&to=${to}`).expect(200)).body.dayTotals as Record<string, number>;
  /** Every day with a sum is its header in «Операции» with the sign turned; a day the list has no header for is 0. */
  const expectMatchesOperations = async (w: WeekSpendDto) => {
    const drawn = w.days.filter((d) => d.spent !== undefined);
    const totals = await headers(drawn[0]!.date, drawn[drawn.length - 1]!.date);
    for (const d of drawn) expect({ date: d.date, spent: d.spent }).toEqual({ date: d.date, spent: d.date in totals ? -totals[d.date]! : 0 });
    // Nothing the list has a header for is missing from the week.
    expect(Object.keys(totals).filter((date) => !drawn.some((d) => d.date === date))).toEqual([]);
  };

  it("a week with spending: every day from Monday to today has what counted against the limit, as in «Операции»; the later days have no sum", async () => {
    at("2026-11-05T10:00:00Z"); // Thursday
    const card = await account("black", 5_000_000);
    const jar = await account("jar", 100_000);
    await income("fop", "2026-11-12");
    await tx(card, -120_000, "spend", { date: "2026-11-02" });
    await tx(card, -30_000, "cash_out", { date: "2026-11-02" });
    await tx(card, -5_000, "person_transfer", { date: "2026-11-04", counter: "Ivan", needsLabel: true });
    await tx(card, -45_000, "spend", { date: "2026-11-05" });
    // None of these count against the limit; they stand on the «Траты» list but not in its day header.
    await tx(card, -500_000, "obligation", { date: "2026-11-03" });
    await tx(card, -60_000, "tax", { date: "2026-11-04" });
    await tx(card, -70_000, "debt_payment", { date: "2026-11-05" });
    await tx(card, -80_000, "own_transfer", { date: "2026-11-05" });
    await tx(card, 400_000, "income", { date: "2026-11-03" });
    await tx(jar, -99_000, "spend", { date: "2026-11-02" });
    // Last week is not this week.
    await tx(card, -7_000, "spend", { date: "2026-11-01" });

    const r = await today();
    const w = weekOf(r);
    expect(w.days).toEqual([
      { date: "2026-11-02", spent: 150_000 },
      { date: "2026-11-03", spent: 0 },
      { date: "2026-11-04", spent: 5_000 },
      { date: "2026-11-05", spent: 45_000 },
      { date: "2026-11-06" },
      { date: "2026-11-07" },
      { date: "2026-11-08" },
    ]);
    for (const d of w.days.slice(4)) expect(d).not.toHaveProperty("spent");
    // Today's sum is the «потрачено» the limit is counted from.
    expect(w.days[3]!.spent).toBe(r.state.dailyLimit - r.state.leftToday);
    await expectMatchesOperations(w);
    expect(await headers("2026-11-02", "2026-11-05")).toEqual({ "2026-11-02": -150_000, "2026-11-04": -5_000, "2026-11-05": -45_000 });
  });

  it("a week with nothing spent: the days up to today are 0, not absent", async () => {
    at("2026-11-04T10:00:00Z");
    const card = await account("black", 1_000_000);
    await tx(card, -30_000, "spend", { date: "2026-10-30" });
    const w = weekOf(await today());
    expect(sums(w)).toEqual([0, 0, 0, undefined, undefined, undefined, undefined]);
    expect(await headers("2026-11-02", "2026-11-04")).toEqual({});
  });

  it("on Monday the week has one day with a sum", async () => {
    const card = await account("black", 1_000_000);
    await tx(card, -10_000, "spend", { date: "2026-11-02" });
    await tx(card, -90_000, "spend", { date: "2026-11-01" });
    const w = weekOf(await today());
    expect(dates(w)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    expect(sums(w)).toEqual([10_000, undefined, undefined, undefined, undefined, undefined, undefined]);
    await expectMatchesOperations(w);
  });

  it("on Sunday all seven days have a sum", async () => {
    at("2026-11-08T10:00:00Z");
    const card = await account("black", 1_000_000);
    for (let d = 2; d <= 8; d++) await tx(card, -d * 1_000, "spend", { date: `2026-11-0${d}` });
    const w = weekOf(await today());
    expect(dates(w)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    expect(sums(w)).toEqual([2_000, 3_000, 4_000, 5_000, 6_000, 7_000, 8_000]);
    await expectMatchesOperations(w);
  });

  it("the week is Kyiv's: half past midnight on Monday in Kyiv is a new week, though it is still Sunday in UTC", async () => {
    at("2026-11-08T22:30:00Z"); // 00:30 on Monday 9 November in Kyiv
    const card = await account("black", 1_000_000);
    await tx(card, -50_000, "spend", { date: "2026-11-08" });
    await tx(card, -3_000, "spend", { date: "2026-11-09" });
    const r = await today();
    expect(r.date).toBe("2026-11-09");
    const w = weekOf(r);
    expect(dates(w)).toEqual(["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"]);
    expect(sums(w)).toEqual([3_000, undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it("crosses the end of a month", async () => {
    at("2026-12-02T10:00:00Z"); // Wednesday; the week began on Monday 30 November
    const card = await account("black", 1_000_000);
    await tx(card, -30_000, "spend", { date: "2026-11-30" });
    await tx(card, -20_000, "spend", { date: "2026-12-01" });
    await tx(card, -1_000, "spend", { date: "2026-11-29" });
    const w = weekOf(await today());
    expect(dates(w)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(sums(w)).toEqual([30_000, 20_000, 0, undefined, undefined, undefined, undefined]);
    await expectMatchesOperations(w);
  });

  it("crosses the end of a year", async () => {
    at("2027-01-01T10:00:00Z"); // Friday; the week began on Monday 28 December 2026
    const card = await account("black", 1_000_000);
    await tx(card, -40_000, "spend", { date: "2026-12-28" });
    await tx(card, -90_000, "spend", { date: "2026-12-31" });
    await tx(card, -15_000, "spend", { date: "2027-01-01" });
    await tx(card, -1_000, "spend", { date: "2026-12-27" });
    const w = weekOf(await today());
    expect(dates(w)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(sums(w)).toEqual([40_000, 0, 0, 90_000, 15_000, undefined, undefined]);
    await expectMatchesOperations(w);
  });

  it("a refund on the day of the purchase lowers that day; a day of refunds alone is below zero, as its header in «Операции» is above it", async () => {
    at("2026-11-04T10:00:00Z");
    const card = await account("black", 1_000_000);
    await tx(card, -10_000, "spend", { date: "2026-11-02" });
    await tx(card, 4_000, "spend", { date: "2026-11-02" }); // refund
    await tx(card, 2_500, "spend", { date: "2026-11-03" }); // a refund of an earlier purchase
    const w = weekOf(await today());
    expect(sums(w).slice(0, 3)).toEqual([6_000, -2_500, 0]);
    expect(await headers("2026-11-02", "2026-11-04")).toEqual({ "2026-11-02": -6_000, "2026-11-03": 2_500 });
    await expectMatchesOperations(w);
  });

  it("the usual day is the average of the 7 days before today, the one the usual-pace line and the pace go by", async () => {
    at("2026-11-04T10:00:00Z");
    const card = await account("black", 200_000);
    await income("fop", "2026-11-12");
    // 28 October – 3 November, 700 ₴ a day: partly last week, partly this one. Today is left out.
    for (const date of ["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]) await tx(card, -70_000, "spend", { date });
    await tx(card, -500_000, "spend", { date: "2026-10-27" });
    await tx(card, -10_000, "spend", { date: "2026-11-04" });
    const r = await today();
    const w = weekOf(r);
    expect(w.usualDaily).toBe(70_000);
    expect(sums(w)).toEqual([70_000, 70_000, 10_000, undefined, undefined, undefined, undefined]);
    // The same figure as the pace's usual day, and the step of the usual-pace line after today.
    expect(r.pace!.avgDaily).toBe(70_000);
    const usual = r.runway!.usual!.points;
    expect(usual[1]!.balance - usual[2]!.balance).toBe(70_000);
  });

  it("a person without a spending history has no usual day at all, and still has the week", async () => {
    at("2026-11-04T10:00:00Z");
    const card = await account("black", 1_000_000);
    // Spent today, and more than a week ago: neither is in the 7 days before today.
    await tx(card, -10_000, "spend", { date: "2026-11-04" });
    await tx(card, -500_000, "spend", { date: "2026-10-27" });
    const w = weekOf(await today());
    expect(w).not.toHaveProperty("usualDaily");
    expect(Object.keys(w)).toEqual(["days"]);
    expect(sums(w)).toEqual([0, 0, 10_000, undefined, undefined, undefined, undefined]);

    await ds.query(`TRUNCATE transactions RESTART IDENTITY CASCADE`);
    const empty = weekOf(await today());
    expect(empty).not.toHaveProperty("usualDaily");
    expect(sums(empty)).toEqual([0, 0, 0, undefined, undefined, undefined, undefined]);
  });

  it("is one more field of the answer: the fields an older app reads are all there, and today's figures are as before", async () => {
    at("2026-11-05T10:00:00Z");
    const card = await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    await payment("Rent", 100_000, "2026-11-09");
    for (const date of ["2026-11-02", "2026-11-03", "2026-11-04"]) await tx(card, -30_000, "spend", { date });
    await tx(card, -12_000, "spend", { date: "2026-11-05" });
    const r = await today();
    expect(r.week).toBeDefined();
    // An older app reads the answer by the fields it knows; `week` is the only new one.
    expect(Object.keys(r).sort()).toEqual(
      ["accounts", "badCases", "date", "goals", "limitVisual", "loansDue", "notSetUp", "questions", "rateStale", "runOutOn", "runway", "shelves", "state", "streak", "syncStale", "syncedAt", "taxes", "upcoming", "usdRate", "week"].sort(),
    );
    expect(r.state.leftToday).toBe(r.state.dailyLimit - 12_000);
    expect(r.runway.usual.points[1].balance - r.runway.usual.points[2].balance).toBe(r.week.usualDaily);
  });
});

describe("settings preview", () => {
  const recurring = (kind: string, amount: number) =>
    ds.query(`INSERT INTO recurring_payments (kind, name, amount, currency, day_of_month) VALUES ($1,'x',$2,'UAH',6)`, [kind, amount]);
  const preview = async (cap: number) => (await api.post("/settings/preview", { lifestyleCap: cap }).expect(201)).body;

  async function seed() {
    await account("black", 30_000_000);
    await income("fop", "2026-11-12"); // 10 days, 5 000 ₴ expected
    await income("usdc", "2026-11-20"); // $5,000 expected
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 40)`);
    await recurring("obligation", 2_000_000);
    await recurring("tax", 999_999); // recurring tax is not an obligation here: tax comes from the rate
  }

  it("computes the daily limit and what is left for goals under a cap, saving nothing", async () => {
    await seed();
    const before = (await api.get("/settings").expect(200)).body;

    // income 500,000 + 500,000 * 40 = 20,500,000; tax 6% of FOP 500,000 = 30,000; recurring 2,000,000; cap 3,000,000
    const wide = await preview(3_000_000);
    expect(wide).toEqual({ dailyLimit: 100_000, leftForGoalsMonthly: 15_470_000, rateStale: false });
    const roomy = await preview(100_000_000);
    expect(roomy.leftForGoalsMonthly).toBe(0); // floored, never negative
    expect(roomy.dailyLimit).toBeGreaterThan(wide.dailyLimit);

    expect((await api.get("/settings").expect(200)).body).toEqual(before);
    await api.post("/settings/preview", { lifestyleCap: -1 }).expect(400);
    await api.post("/settings/preview", {}).expect(400);
  });

  it("subtracts installments due this month, paid or not, and ignores other months", async () => {
    await seed();
    await payment("Phone", 1_000_000, "2026-11-18", "installment");
    await payment("Laptop", 400_000, "2026-11-05", "installment");
    await ds.query(`UPDATE scheduled_payments SET paid_at=now() WHERE name='Laptop'`);
    await payment("Later", 700_000, "2026-12-05", "installment");
    await payment("Rent", 700_000, "2026-11-05", "obligation");
    expect((await preview(3_000_000)).leftForGoalsMonthly).toBe(15_470_000 - 1_400_000);
  });

  it("subtracts tax on FOP income and a third of the quarterly ESV", async () => {
    await seed();
    await ds.query(`UPDATE settings SET tax_rate_bp=1000, esv_quarter=300000`);
    // tax 10% of 500,000 = 50,000; ESV 100,000
    expect((await preview(3_000_000)).leftForGoalsMonthly).toBe(20_500_000 - 50_000 - 100_000 - 2_000_000 - 3_000_000);
  });

  it("uses a template for a source with no event yet, and skips a source whose events are all in other months", async () => {
    await account("black", 30_000_000);
    await ds.query(`INSERT INTO expected_incomes (source, pays_fop_tax, crypto, amount, currency, window_start_day, window_end_day) VALUES ('fop', true, false, 1000000, 'UAH', 15, 25)`);
    await ds.query(`UPDATE settings SET tax_rate_bp=0`);
    const low = await preview(100_000);
    expect(low.leftForGoalsMonthly).toBe(900_000); // template counted: 1,000,000 - cap 100,000
    await ds.query(`INSERT INTO income_events (expected_income_id, period, expected_on, status) VALUES (1, '2026-10', '2026-10-20', 'received')`);
    expect((await preview(100_000)).leftForGoalsMonthly).toBe(0); // only October has an event: no income this month
  });

  it("flags the figure when a foreign amount has no rate instead of silently using 0", async () => {
    await account("black", 30_000_000);
    await income("usdc", "2026-11-20");
    const r = await preview(100_000);
    expect(r.rateStale).toBe(true);
    expect(r.leftForGoalsMonthly).toBe(0);
  });
});

describe("an expected income's window dates its events (Б28)", () => {
  const add = async (start: number, end: number) =>
    (await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: start, window_end_day: end }).expect(201))
      .body.id as number;
  const events = async () =>
    (await ds.query(`SELECT period, expected_on::text AS on FROM income_events ORDER BY period`)) as { period: string; on: string }[];
  const eventId = async (period: string) => (await ds.query(`SELECT id FROM income_events WHERE period=$1`, [period]))[0].id as number;
  /** What the app reads, with no job in between: the limit must already be fixed afresh. */
  const read = async () => (await api.get("/today").expect(200)).body.state;

  it("a new income with a 5–10 window is expected on the 10th, and the limit divides by the days to it", async () => {
    await account("black", 1_000_000);
    await add(5, 10);
    expect(await events()).toEqual([
      { period: "2026-11", on: "2026-11-10" },
      { period: "2026-12", on: "2026-12-10" },
    ]);
    expect((await today()).state).toMatchObject({ daysLeft: 8, dailyLimit: Math.floor(1_000_000 / 8) });
  });

  it("editing the window moves the events still expected and fixes the limit afresh at once", async () => {
    await account("black", 1_000_000);
    const id = await add(5, 10);
    expect((await today()).state.dailyLimit).toBe(Math.floor(1_000_000 / 8));
    await api.patch(`/plan/expected-incomes/${id}`, { window_start_day: 12, window_end_day: 15 }).expect(200);
    expect(await events()).toEqual([
      { period: "2026-11", on: "2026-11-15" },
      { period: "2026-12", on: "2026-12-15" },
    ]);
    expect(await read()).toMatchObject({ daysLeft: 13, dailyLimit: Math.floor(1_000_000 / 13) });
  });

  it("a date the owner set stays where he put it when the window changes", async () => {
    await account("black", 1_000_000);
    const id = await add(12, 15);
    await api.post(`/plan/incomes/${await eventId("2026-11")}/date`, { date: "2026-11-20" }).expect(201);
    await api.patch(`/plan/expected-incomes/${id}`, { window_start_day: 5, window_end_day: 10 }).expect(200);
    expect(await events()).toEqual([
      { period: "2026-11", on: "2026-11-20" },
      { period: "2026-12", on: "2026-12-10" },
    ]);
    expect(await read()).toMatchObject({ daysLeft: 18 });
  });

  it("a received income keeps its date", async () => {
    await account("black", 1_000_000);
    const id = await add(5, 10);
    await ds.query(`UPDATE income_events SET status='received', received_at='2026-11-01T10:00:00Z' WHERE period='2026-11'`);
    await api.patch(`/plan/expected-incomes/${id}`, { window_start_day: 12, window_end_day: 15 }).expect(200);
    expect(await events()).toEqual([
      { period: "2026-11", on: "2026-11-10" },
      { period: "2026-12", on: "2026-12-15" },
    ]);
  });

  it("a change that leaves the window alone leaves the dates alone", async () => {
    await account("black", 1_000_000);
    const id = await add(5, 10);
    await ds.query(`UPDATE income_events SET expected_on='2026-11-09' WHERE period='2026-11'`);
    await api.patch(`/plan/expected-incomes/${id}`, { amount: 600_000 }).expect(200);
    expect((await events())[0]!.on).toBe("2026-11-09");
  });
});

describe("a fop income smaller than expected still counts as the month's income (Б33)", () => {
  it("the next income date moves to next month's event: the morning limit holds that day, the next days divide by the days to it", async () => {
    // The 36-day share (330 ₴) is below the plan's recommended sum, which would hide it (Б47 (3)): 1 ₴ here.
    await ds.query(`UPDATE settings SET food_floor=100`);
    await account("black", 1_000_000);
    const fop = await account("fop", 0);
    at("2026-11-18T08:00:00Z");
    await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
    const morning = (await today()).state;
    expect(morning).toMatchObject({ daysLeft: 7, needsIncomeDate: false });

    // 2 000 ₴ against an expected 5 000 ₴, as the bank sends it: untyped until classified.
    const t = (
      await ds.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, mcc, raw)
         VALUES ('tx-small-income',$1,'2026-11-18T09:00:00Z','2026-11-18','From client',200000,200000,4829,'{}') RETURNING id`,
        [fop],
      )
    )[0].id as number;
    await setBalance(fop, 200_000);
    await app.get(ReclassifyService).reclassifyIds([t]);
    expect(await ds.query(`SELECT period, status FROM income_events ORDER BY period`)).toEqual([
      { period: "2026-11", status: "received" },
      { period: "2026-12", status: "expected" },
    ]);
    // Money that arrives on its own does not move the day's limit (LimitService): it holds until tomorrow.
    expect((await today()).state.dailyLimit).toBe(morning.dailyLimit);

    at("2026-11-19T08:00:00Z");
    const next = (await today()).state;
    expect(next).toMatchObject({ daysLeft: 36, needsIncomeDate: false });
    expect(next.dailyLimit).toBe(Math.floor(next.free / 36));

    // After the November date has passed, nothing hangs on the old event: no 30-day horizon, no question about it.
    at("2026-11-28T08:00:00Z");
    const late = await today();
    expect(late.state).toMatchObject({ daysLeft: 27, needsIncomeDate: false });
    expect(late.state.dailyLimit).toBe(Math.floor(late.state.free / 27));
    expect(late.questions.map((q: { kind: string }) => q.kind)).not.toContain("income_date");
  });

  describe("a monthly bank loan taken before a small income still counts (Б7 boundary)", () => {
    /** October's income came on 20 October; 50 000 ₴ is expected in a 15–25 window; 30 000 ₴ monthly bank loan on 3 November. */
    async function setup(card: number): Promise<number> {
      const fop = await account("fop", 0);
      at("2026-11-02T08:00:00Z");
      await api.post("/plan/expected-incomes", { source: "fop", amount: 5_000_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
      await ds.query(
        `INSERT INTO income_events (expected_income_id, period, expected_on, status, received_at)
         SELECT id, '2026-10', '2026-10-25', 'received', '2026-10-20T09:00:00Z' FROM expected_incomes`,
      );
      const lt = await tx(card, 3_000_000, "loan_in", { date: "2026-11-03" });
      await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, kind) VALUES (3000000,'2026-11-03',$1,'other')`, [lt]);
      return fop;
    }
    async function fopIncome(fop: number, amount: number, date: string, balance: number): Promise<void> {
      seq++;
      const t = (
        await ds.query(
          `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, mcc, raw)
           VALUES ($1,$2,$3,$4,'From client',$5,$5,4829,'{}') RETURNING id`,
          [`tx-${seq}`, fop, `${date}T09:00:00Z`, date, amount],
        )
      )[0].id as number;
      await setBalance(fop, balance);
      await app.get(ReclassifyService).reclassifyIds([t]);
    }

    it("2 000 ₴ of 50 000 ₴ leaves the loan in free money; once half has come it stops counting, as before", async () => {
      const card = await account("black", 4_000_000);
      const fop = await setup(card);
      await fopIncome(fop, 200_000, "2026-11-06", 200_000);
      at("2026-11-07T08:00:00Z");
      const small = (await today()).state;
      // 40 000 ₴ + 2 000 ₴ − the 30 000 ₴ loan − 6% tax on 2 000 ₴.
      expect(small.free).toBe(4_000_000 + 200_000 - 3_000_000 - 12_000);
      expect(small.dailyLimit).toBeLessThanOrEqual(66_000);

      await fopIncome(fop, 2_500_000, "2026-11-07", 2_700_000);
      at("2026-11-08T08:00:00Z");
      expect((await today()).state.free).toBe(4_000_000 + 2_700_000 - 162_000);
    });

    it("in bridge mode a small income does not close the plan", async () => {
      const card = await account("black", 3_200_000, { creditLimit: 3_000_000 });
      const fop = await setup(card);
      at("2026-11-05T08:00:00Z");
      expect((await today()).state.mode).toBe("bridge");
      await api.post("/bridge", { dailyAmount: 45_000 }).expect(201);

      await fopIncome(fop, 200_000, "2026-11-05", 200_000);
      await fix();
      const same = (await api.get("/today").expect(200)).body.state;
      expect(same).toMatchObject({ mode: "bridge", dailyLimit: 45_000 });
      expect(await ds.query(`SELECT closed_on FROM bridge_plans`)).toEqual([{ closed_on: null }]);
      at("2026-11-06T08:00:00Z");
      expect((await today()).state.mode).toBe("bridge");
      expect(await ds.query(`SELECT closed_on FROM bridge_plans`)).toEqual([{ closed_on: null }]);
    });

    it("an expected income set up after a small income this month does not drop the loan either", async () => {
      const card = await account("black", 4_000_000);
      const fop = await account("fop", 0);
      at("2026-11-02T08:00:00Z");
      const lt = await tx(card, 3_000_000, "loan_in", { date: "2026-11-03" });
      await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, kind) VALUES (3000000,'2026-11-03',$1,'other')`, [lt]);
      await fopIncome(fop, 200_000, "2026-11-06", 200_000);
      at("2026-11-07T08:00:00Z");
      await api.post("/plan/expected-incomes", { source: "fop", amount: 5_000_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
      await app.get(PlanService).hourlyJob();
      expect((await ds.query(`SELECT status FROM income_events WHERE period='2026-11'`))[0].status).toBe("received");
      expect((await today()).state.free).toBe(4_000_000 + 200_000 - 3_000_000 - 12_000);
    });
  });
});

describe("last month's fop income that arrives early next month closes last month (Б46)", () => {
  async function fopIncome(fop: number, amount: number, date: string): Promise<void> {
    seq++;
    const t = (
      await ds.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, mcc, raw)
         VALUES ($1,$2,$3,$4,'From client',$5,$5,4829,'{}') RETURNING id`,
        [`tx-${seq}`, fop, `${date}T09:00:00Z`, date, amount],
      )
    )[0].id as number;
    await app.get(ReclassifyService).reclassifyIds([t]);
  }

  it("October's money on 2 November leaves November dated by its own window, with no 30-day horizon and no question", async () => {
    await account("black", 1_000_000);
    const fop = await account("fop", 0);
    at("2026-11-02T08:00:00Z");
    await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 25, window_end_day: 28 }).expect(201);
    await ds.query(
      `INSERT INTO income_events (expected_income_id, period, expected_on, status) SELECT id, '2026-10', '2026-10-28', 'expected' FROM expected_incomes`,
    );

    await fopIncome(fop, 300_000, "2026-11-02");
    expect(await ds.query(`SELECT period, status FROM income_events ORDER BY period`)).toEqual([
      { period: "2026-10", status: "received" },
      { period: "2026-11", status: "expected" },
      { period: "2026-12", status: "expected" },
    ]);

    at("2026-11-03T08:00:00Z");
    const next = await today();
    expect(next.state).toMatchObject({ daysLeft: 25, needsIncomeDate: false });
    expect(next.questions.map((q: { kind: string }) => q.kind)).not.toContain("income_date");

    // November's own money in its window receives November; the next date is December's.
    await fopIncome(fop, 450_000, "2026-11-26");
    at("2026-11-27T08:00:00Z");
    expect((await today()).state).toMatchObject({ daysLeft: 31, needsIncomeDate: false });
  });

  it("after the hourly repair of the old rule's state, the next date is November's window, not December's", async () => {
    await account("black", 1_000_000);
    const fop = await account("fop", 0);
    at("2026-11-02T08:00:00Z");
    await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 25, window_end_day: 28 }).expect(201);
    seq++;
    const late = (
      await ds.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, mcc, type, category, raw)
         VALUES ($1,$2,'2026-11-02T09:00:00Z','2026-11-02','From client',300000,300000,4829,'income','income','{}') RETURNING id`,
        [`tx-${seq}`, fop],
      )
    )[0].id as number;
    // What the calendar-month rule left: October waiting with a past date, November received by October's money.
    await ds.query(
      `INSERT INTO income_events (expected_income_id, period, expected_on, status) SELECT id, '2026-10', '2026-10-28', 'expected' FROM expected_incomes`,
    );
    await ds.query(
      `UPDATE income_events SET status='received', received_at='2026-11-02T09:00:00Z', amount_uah=300000, matched_transaction_id=$1 WHERE period='2026-11'`,
      [late],
    );

    at("2026-11-18T08:00:00Z");
    await app.get(PlanService).hourlyJob();
    at("2026-11-19T08:00:00Z");
    const next = await today();
    expect(next.state).toMatchObject({ daysLeft: 9, needsIncomeDate: false });
    expect(next.questions.map((q: { kind: string }) => q.kind)).not.toContain("income_date");
  });
});

// Б47 (3), the owner's option А of 18 November: near zero the ordinary limit is not below the plan's recommended sum.
describe("near zero free money the limit does not jump (Б47 (3))", () => {
  it("100 ₴ free over 10 days gives 450 ₴, not 10 ₴; the runway shows the days running into the credit", async () => {
    await account("black", 10_000);
    await income("fop", "2026-11-12");
    const r = await today();
    expect(r.state).toMatchObject({ mode: "normal", daysLeft: 10, free: 10_000, dailyLimit: 45_000, leftToday: 45_000, bridge: null });
    expect(r.state.shortageStart).toBeUndefined();
    // Every day spends 450 ₴ from 100 ₴: the runway goes below zero at once, as it does in the shortage mode.
    expect(r.runway.reserve).toBe(10_000 - 10 * 45_000);
    expect(r.runway.zeroOn).toBe("2026-11-02");
    expect(r.badCases).toEqual([]);
  });

  it("the next morning at −100 ₴ is the shortage mode on the same 450 ₴: an ordinary shortage day, no new limit", async () => {
    const card = await account("black", 10_000);
    await income("fop", "2026-11-12");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 45_000 });
    at("2026-11-03T10:00:00Z");
    await setBalance(card, -10_000);
    const next = await today();
    expect(next.state).toMatchObject({ mode: "bridge", free: -10_000, dailyLimit: 45_000 });
    expect(next.state.bridge.recommendedDaily).toBe(45_000);
    // The day began in shortage on the limit the day before had (Б47 (4)): an ordinary shortage day.
    expect(next.state.shortageStart).toBeUndefined();
  });

  it("the lifestyle cap still caps the limit below the recommended sum", async () => {
    await ds.query(`UPDATE settings SET lifestyle_cap=900000`);
    await account("black", 10_000);
    await income("fop", "2026-11-12");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 30_000 });
  });

  const calendarDay = async (date: string) =>
    ((await api.get("/today/calendar?month=2026-11").expect(200)).body.days as { date: string }[]).find((d) => d.date === date);

  it("an overspend that crosses into shortage on the same 450 ₴ is not the day the shortage came on: it is judged", async () => {
    const card = await account("black", 10_000);
    await income("fop", "2026-11-12");
    at("2026-11-01T10:00:00Z");
    await today();
    at("2026-11-02T10:00:00Z");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 45_000 });
    await tx(card, -200_000, "spend");
    await setBalance(card, -190_000);
    const crossed = await today();
    expect(crossed.state).toMatchObject({ mode: "bridge", dailyLimit: 45_000, leftToday: -155_000 });
    expect(crossed.state.shortageStart).toBeUndefined();
    expect(await ds.query(`SELECT mode FROM daily_snapshots WHERE local_date='2026-11-02'`)).toEqual([{ mode: "bridge" }]);
    at("2026-11-03T10:00:00Z");
    await today();
    expect(await calendarDay("2026-11-02")).toEqual({ date: "2026-11-02", limit: 45_000, spent: 200_000, status: "far_over" });
  });

  it("choosing a plan with another sum that day makes it the day the shortage came on", async () => {
    // 100 ₴ of own money on top of a 30 000 ₴ credit limit, so a plan can be confirmed.
    const card = await account("black", 3_010_000, { creditLimit: 3_000_000 });
    await income("fop", "2026-11-12");
    at("2026-11-01T10:00:00Z");
    await today();
    at("2026-11-02T10:00:00Z");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 45_000 });
    await tx(card, -200_000, "spend");
    await setBalance(card, 2_810_000);
    expect((await today()).state.shortageStart).toBeUndefined();
    const chosen = (await api.post("/bridge", { dailyAmount: 30_000 }).expect(201)).body;
    expect(chosen.state).toMatchObject({ mode: "bridge", dailyLimit: 30_000, shortageStart: {} });
  });

  it("when the owner's cap holds the ordinary limit below 450 ₴, crossing into shortage is still the day it came on", async () => {
    await ds.query(`UPDATE settings SET lifestyle_cap=900000`);
    const card = await account("black", 10_000);
    await income("fop", "2026-11-12");
    at("2026-11-01T10:00:00Z");
    await today();
    at("2026-11-02T10:00:00Z");
    expect((await today()).state).toMatchObject({ mode: "normal", dailyLimit: 30_000 });
    await tx(card, -200_000, "spend");
    await setBalance(card, -190_000);
    const crossed = await today();
    expect(crossed.state).toMatchObject({ mode: "bridge", dailyLimit: 30_000, shortageStart: { nextLimit: 45_000 } });
    at("2026-11-03T10:00:00Z");
    await today();
    expect(await calendarDay("2026-11-02")).toMatchObject({ date: "2026-11-02", shortageStart: true });
  });
});

describe("taxes are optional (Д4)", () => {
  const plan = () => app.get(PlanService);
  const taxRows = () => ds.query(`SELECT name, amount::int AS amount FROM scheduled_payments WHERE kind='tax' ORDER BY id`);
  /** Money on the fop account this quarter and a quarterly ESV, with no income that pays the fop tax. */
  const setup = async () => {
    await ds.query(`UPDATE settings SET esv_quarter=570702`);
    await account("black", 1_000_000);
    const fop = await account("fop", 500_000);
    await income("usdc", "2026-11-12");
    await tx(fop, 1_000_000, "income", { date: "2026-10-20" });
  };

  it("with no income paying the fop tax, nothing is held back, no estimate is written and taxes are off", async () => {
    await setup();
    const day = await today();
    expect(day.state.free).toBe(1_500_000);
    expect(day.taxes).toBe(false);
    at("2027-01-01T10:00:00Z");
    expect(await plan().ensureTaxEstimate()).toBe(false);
    await plan().dailyTaxEstimateJob();
    expect(await taxRows()).toEqual([]);
  });

  it("a tax payment entered before stays reserved and shown until it is paid", async () => {
    await setup();
    await payment("War levy", 223_932, "2026-11-20", "tax");
    const day = await today();
    expect(day.state.free).toBe(1_500_000 - 223_932);
    expect(day.taxes).toBe(true);
    const id = (await ds.query(`SELECT id FROM scheduled_payments WHERE kind='tax'`))[0].id as number;
    await api.post(`/plan/payments/${id}/mark-paid`).expect(201);
    expect((await today()).taxes).toBe(false);
    expect(await taxRows()).toHaveLength(1);
  });

  it("an income marked as paying the fop tax turns the reserve and the estimate on", async () => {
    await setup();
    await api
      .post("/plan/expected-incomes", { name: "ФОП", amount: 6_000_000, currency: "UAH", schedule: "monthly", window_start_day: 25, window_end_day: 28, pays_fop_tax: true })
      .expect(201);
    const day = await today();
    // 6% of 1,000,000 and the ESV accrued over 33 of the quarter's 92 days.
    expect(day.state.free).toBe(1_500_000 - 60_000 - Math.round((570_702 * 33) / 92));
    expect(day.taxes).toBe(true);
    at("2027-01-01T10:00:00Z");
    expect(await plan().ensureTaxEstimate()).toBe(true);
    expect(await taxRows()).toEqual([{ name: "Налог за 4 кв. 2026 (оценка)", amount: 60_000 + 570_702 }]);
  });
});

describe("not set up yet (ЯВ20а)", () => {
  const monthly = { name: "Доход", amount: 6_000_000, currency: "UAH", schedule: "monthly", window_start_day: 5, window_end_day: 5 };
  const add = async (body: object = monthly): Promise<number> => (await api.post("/plan/expected-incomes", body).expect(201)).body.id;

  it("a new person: no income ever added, though the bank already sent money and operations", async () => {
    const card = await account("black", 1_000_000);
    await tx(card, -20_000, "spend");
    expect((await today()).notSetUp).toBe(true);
  });

  it("ends with the first income, which the day then runs to", async () => {
    await account("black", 1_000_000);
    await add();
    const day = await today();
    expect(day.notSetUp).toBe(false);
    expect(day.runway.incomeOn).toBe("2026-11-05");
  });

  it("does not come back when the income's date has passed and nothing came", async () => {
    await account("black", 1_000_000);
    await add();
    at("2026-11-20T10:00:00Z");
    const day = await today();
    expect(day.notSetUp).toBe(false);
  });

  it("does not come back when the only income is deleted", async () => {
    await account("black", 1_000_000);
    const id = await add();
    await api.delete(`/plan/expected-incomes/${id}`).expect(200);
    expect(await ds.query(`SELECT id FROM expected_incomes`)).toEqual([]);
    expect((await today()).notSetUp).toBe(false);
  });

  it("an income without a schedule ends it too", async () => {
    await account("black", 1_000_000);
    await add({ name: "Подработка", amount: 1_000_000, currency: "UAH", schedule: "none" });
    expect((await today()).notSetUp).toBe(false);
  });

  it("an income written straight into the database (a seed) ends it", async () => {
    await account("black", 1_000_000);
    await income("fop", "2026-11-12");
    expect((await today()).notSetUp).toBe(false);
  });

  it("changes nothing the day is computed from", async () => {
    await account("black", 1_000_000);
    const fresh = await today();
    await ds.query(`UPDATE settings SET income_added_at='2026-11-01T10:00:00Z'`);
    await ds.query(`DELETE FROM daily_snapshots`);
    const marked = await today();
    expect(marked.notSetUp).toBe(false);
    expect({ ...marked, notSetUp: true }).toEqual(fresh);
  });
});

describe("the three shelves of «Сегодня» (СБ1)", () => {
  const DAY = "2026-11-02";
  const sum = (xs: { own: number }[]) => xs.reduce((t, x) => t + x.own, 0);
  /** The stored day of «Мои деньги», as `GET /capital` gives it. */
  const storedCapital = async () => (await api.get(`/capital?from=${DAY}&to=${DAY}`).expect(200)).body.days[0] as Record<string, number>;

  /** The identities of the owner's answer «13А», and that every figure is the answer's own, in whole kopecks. */
  function expectAddsUp(r: TodayDto): ShelvesDto {
    expect(shelvesDto.safeParse(r.shelves).success).toBe(true);
    const s = r.shelves!;
    const c = s.capital;
    expect(s.free).toBe(r.state.free);
    expect(s.free + s.promised).toBe(r.accounts.own);
    expect(s.setAside).toBe(sum(r.accounts.setAside!));
    expect(s.free + s.promised + s.setAside).toBe(r.accounts.own + sum(r.accounts.setAside!));
    expect(c.cards + c.fop + c.binance + c.cash).toBe(r.accounts.own);
    expect(c.setAside).toBe(s.setAside);
    expect(c.total).toBe(c.cards + c.fop + c.binance + c.cash + c.setAside - c.loans);
    expect(s.free + s.promised + s.setAside - c.loans).toBe(c.total);
    return s;
  }

  it("one point: free, promised and set aside divide the money on the accounts; less the loans left they are «Мои деньги»", async () => {
    await account("white", 5_400_000);
    await account("fop", 1_800_000);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 900000, 'UAH')`);
    await api.post("/cash/start", { amount: 300_000 }).expect(201);
    await account("jar", 11_000_000);
    await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Депозит', 1000000, 'UAH', false)`);
    await income("usdc", "2026-11-12");
    await payment("Квартира", 2_000_000, "2026-11-05");
    // A loan the limit reserves, and one from before tracking that it does not count: both are still owed.
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (700000, '2026-11-01'), (500000, '2025-12-01')`);

    const r = await today();
    const s = expectAddsUp(r);
    expect(r.accounts.own).toBe(8_400_000);
    // Promised is the payment and the loan the limit reserves (₴7,000), not the ₴12,000 owed on both loans.
    expect(s).toEqual({
      free: 8_400_000 - 2_000_000 - 700_000,
      promised: 2_000_000 + 700_000,
      setAside: 12_000_000,
      capital: { cards: 5_400_000, fop: 1_800_000, binance: 900_000, cash: 300_000, setAside: 12_000_000, creditUsed: 0, loans: 1_200_000, total: 8_400_000 + 12_000_000 - 1_200_000 },
    });
    // The day has just been fixed from the same facts: the live figures are the stored day's.
    expect(await storedCapital()).toMatchObject(s.capital);
  });

  it("promised holds the tax reserve too, and a currency account at the day's rate keeps the kopecks whole", async () => {
    await ds.query(
      `INSERT INTO expected_incomes (name, pays_fop_tax, amount, currency, schedule, window_start_day, window_end_day) VALUES ('ФОП', true, 0, 'UAH', 'none', 1, 31)`,
    );
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-11-02T08:00:00Z', 41.37)`);
    await account("black", 1_000_001);
    const fop = await account("fop", 12_345, { currency: "USD" });
    await account("jar", 3_333, { currency: "USD" });
    await income("usdc", "2026-11-12");
    await tx(fop, 1_000_050, "income", { date: "2026-10-20" });
    await payment("War levy", 223_932, "2026-11-20", "tax");

    const r = await today();
    const s = expectAddsUp(r);
    expect(r.state.parts.taxReserve).toBeGreaterThan(223_932);
    expect(s.promised).toBe(r.state.parts.taxReserve);
    expect(s.setAside).toBe(Math.round(3_333 * 41.37));
  });

  it("is of one moment: money that moved after the day was fixed moves the shelves and the live «Мои деньги» together, not the morning's parts or the stored day", async () => {
    const card = await account("white", 5_000_000);
    const jar = await account("jar", 2_000_000);
    await income("usdc", "2026-11-12");
    await payment("Квартира", 1_500_000, "2026-11-05");
    const morning = await today();
    expectAddsUp(morning);
    expect(morning.shelves).toMatchObject({ free: 3_500_000, promised: 1_500_000, setAside: 2_000_000, capital: { total: 7_000_000 } });

    // The bank reports ₴4,000 moved from the card into the jar and a loan taken; no job has fixed the day since.
    await setBalance(card, 4_600_000);
    await setBalance(jar, 2_400_000);
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (300000, '2025-12-01')`);
    const now: TodayDto = (await api.get("/today").expect(200)).body;
    const s = expectAddsUp(now);
    expect(s).toMatchObject({ free: 3_100_000, promised: 1_500_000, setAside: 2_400_000 });
    expect(s.capital).toMatchObject({ cards: 4_600_000, setAside: 2_400_000, loans: 300_000, total: 6_700_000 });
    // The limit's parts are the morning's and the stored day is the last one written: neither is where the shelves come from.
    expect(now.state.parts!.own).toBe(5_000_000);
    expect(now.state.parts!.free).toBe(3_500_000);
    expect(await storedCapital()).toMatchObject({ cards: 5_000_000, setAside: 2_000_000, loans: 0, total: 7_000_000 });
  });

  it("free money below zero: the shelf is below zero as `state.free` is, and promised is more than own money", async () => {
    await account("white", 1_000_000);
    await account("jar", 400_000);
    await income("usdc", "2026-11-12");
    await payment("Квартира", 2_500_000, "2026-11-05");
    const r = await today();
    expect(r.state.mode).toBe("bridge");
    expect(expectAddsUp(r)).toMatchObject({ free: -1_500_000, promised: 2_500_000, setAside: 400_000, capital: { total: 1_400_000 } });
  });

  it("own money below zero: a card in its credit limit; the used credit is counted once", async () => {
    await account("black", 2_000_000, { creditLimit: 3_000_000 });
    await account("jar", 500_000);
    await income("usdc", "2026-11-12");
    await payment("Интернет", 400_000, "2026-11-05");
    await ds.query(`INSERT INTO loans (amount, received_on) VALUES (200000, '2025-12-01')`);
    const r = await today();
    expect(r.accounts.own).toBe(-1_000_000);
    expect(expectAddsUp(r)).toEqual({
      free: -1_400_000,
      promised: 400_000,
      setAside: 500_000,
      capital: { cards: -1_000_000, fop: 0, binance: 0, cash: 0, setAside: 500_000, creditUsed: 1_000_000, loans: 200_000, total: -700_000 },
    });
  });

  it("with nothing set aside the third shelf is zero, and without loans the shelves add up to «Мои деньги»", async () => {
    await account("white", 1_000_000);
    await income("usdc", "2026-11-12");
    await payment("Интернет", 300_000, "2026-11-05");
    const r = await today();
    expect(r.accounts.setAside).toEqual([]);
    const s = expectAddsUp(r);
    expect(s).toMatchObject({ free: 700_000, promised: 300_000, setAside: 0, capital: { loans: 0, total: 1_000_000 } });
    expect(s.free + s.promised + s.setAside).toBe(s.capital.total);
  });

  it("with no accounts at all every figure is zero", async () => {
    const r = await today();
    expect(expectAddsUp(r)).toEqual({ free: 0, promised: 0, setAside: 0, capital: { cards: 0, fop: 0, binance: 0, cash: 0, setAside: 0, creditUsed: 0, loans: 0, total: 0 } });
  });

  it("an older app reads the answer as before: `shelves` is the only new key of СБ1 (`week` came with СБ7а), and nothing else of the answer depends on it", async () => {
    await account("white", 1_000_000);
    await account("jar", 400_000);
    await income("usdc", "2026-11-12");
    const r = await today();
    expect(Object.keys(r).sort()).toEqual(
      ["accounts", "badCases", "date", "goals", "limitVisual", "loansDue", "notSetUp", "questions", "rateStale", "runOutOn", "runway", "shelves", "state",
        "streak", "syncStale", "syncedAt", "taxes", "upcoming", "usdRate", "week"],
    );
    // The figures an app from before СБ1 draws are the ones it drew: own money and free money are not derived from the shelves.
    expect(r.state.free).toBe(1_000_000);
    expect(r.accounts).toMatchObject({ own: 1_000_000, credit: 0, fop: 0, binance: 0, cash: 0 });
  });

  it("choosing and cancelling a shortage plan answer with the day's shelves too", async () => {
    await account("white", 1_000_000);
    await income("usdc", "2026-11-12");
    await payment("Квартира", 2_500_000, "2026-11-05");
    await fix();
    const chosen: TodayDto = (await api.post("/bridge", { dailyAmount: 45_000 }).expect(201)).body;
    expect(expectAddsUp(chosen)).toMatchObject({ free: -1_500_000, promised: 2_500_000, setAside: 0 });
    const cancelled: TodayDto = (await api.delete("/bridge").expect(200)).body;
    expect(expectAddsUp(cancelled)).toEqual(chosen.shelves);
  });
});
