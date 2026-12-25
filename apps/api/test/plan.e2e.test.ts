import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { DataSource as DS, type DataSource } from "typeorm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigratedDatabase, createTestApp, TEST_PASSWORD } from "./app";
import { kyivDate } from "../src/domain/money";
import { PlanService } from "../src/plan/plan.service";
import { Clock } from "../src/time/clock";
import { ReclassifyService } from "../src/transactions/reclassify.service";
import { DayTermCashLoans1795132800000 } from "../src/db/migrations/0019-day-term-cash-loans";

let app: INestApplication;
let ds: DataSource;
let auth: string;
let seq = 0;
let dbUrl = "";

const http = () => app.getHttpServer();
const api = {
  get: (p: string) => request(http()).get(p).set("Authorization", auth),
  post: (p: string, b: object = {}) => request(http()).post(p).set("Authorization", auth).send(b),
  patch: (p: string, b: object = {}) => request(http()).patch(p).set("Authorization", auth).send(b),
  del: (p: string) => request(http()).delete(p).set("Authorization", auth),
};

beforeAll(async () => {
  const url = await createMigratedDatabase();
  dbUrl = url;
  ds = new DS({ type: "postgres", url });
  await ds.initialize();
  app = await createTestApp(url);
  const login = await request(http()).post("/auth/login").send({ password: TEST_PASSWORD, deviceName: "t" });
  auth = `Bearer ${login.body.token as string}`;
});
/** A row the day cannot have come by honestly: any recompute replaces it. */
const plantSnapshot = (date: string) =>
  ds.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ($1, 1, 'normal') ON CONFLICT (local_date) DO UPDATE SET daily_limit=1`, [date]);
/** The day was fixed afresh at once (task Б4): its row is there, not the planted one, and it is what the app reads. */
const fixedAfresh = async (date: string) => {
  const r = (await ds.query(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date=$1`, [date]))[0] as { l: number } | undefined;
  expect(r).toBeDefined();
  expect(r!.l).not.toBe(1);
  expect((await api.get("/today").expect(200)).body.state.dailyLimit).toBe(r!.l);
};

afterAll(async () => {
  await app.close();
  await ds.destroy();
});
beforeEach(async () => {
  await ds.query(
    `TRUNCATE jobs, rules, transactions, accounts, fx_rates, income_events, expected_incomes,
              scheduled_payments, recurring_payments, manual_balances, loans, goals RESTART IDENTITY CASCADE`,
  );
  await ds.query(`UPDATE settings SET lifestyle_cap=0, food_floor=0, tax_rate_bp=600, esv_quarter=0`);
});

async function account(kind: string, currency = "UAH"): Promise<number> {
  seq++;
  return (
    await ds.query(
      `INSERT INTO accounts (external_id, kind, currency, balance) VALUES ($1,$2,$3,0) RETURNING id`,
      [`acc-${seq}`, kind, currency],
    )
  )[0].id;
}
async function tx(
  accountId: number,
  over: { amount: number; description: string; date?: string; mcc?: number | null; amountUah?: number | null },
): Promise<number> {
  seq++;
  const date = over.date ?? "2026-11-18";
  return (
    await ds.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, mcc, amount, amount_uah, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'{}') RETURNING id`,
      [
        `tx-${seq}`, accountId, `${date}T10:00:00Z`, date, over.description,
        over.mcc === undefined ? null : over.mcc, over.amount,
        over.amountUah === undefined ? over.amount : over.amountUah,
      ],
    )
  )[0].id;
}
const reclassify = (ids: number[]) => app.get(ReclassifyService).reclassifyIds(ids);
const row = async (sql: string, args: unknown[] = []) => (await ds.query(sql, args))[0];

describe("auth and validation", () => {
  it("guards plan routes", async () => {
    await request(http()).get("/plan/payments").expect(401);
    await request(http()).get("/settings").expect(401);
  });

  it("rejects malformed bodies with 400", async () => {
    await api.post("/plan/payments", { kind: "nope" }).expect(400);
    await api.post("/plan/payments", { kind: "tax", name: "x", amount: 1.5, currency: "UAH", due_on: "2026-11-20" }).expect(400);
    await api.post("/plan/payments", { kind: "tax", name: "x", amount: 100, currency: "UAH", due_on: "2026-02-31" }).expect(400);
    await api.patch("/settings", { tax_rate_bp: -1 }).expect(400);
  });
});

describe("CRUD", () => {
  it("manages scheduled payments", async () => {
    const created = await api
      .post("/plan/payments", { kind: "obligation", name: "Rent", amount: 1_700_000, currency: "UAH", due_on: "2026-11-06" })
      .expect(201);
    expect(created.body).toMatchObject({ name: "Rent", amount: 1_700_000, paid_at: null, overpayment: false });
    const id = created.body.id as number;
    await api.patch(`/plan/payments/${id}`, { due_on: "2026-11-07", overpayment: true }).expect(200);
    const list = await api.get("/plan/payments").expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ due_on: "2026-11-07", overpayment: true });
    await api.del(`/plan/payments/${id}`).expect(200);
    await api.patch(`/plan/payments/${id}`, { name: "x" }).expect(404);
  });

  it("manages expected incomes and manual balances", async () => {
    const inc = await api
      .post("/plan/expected-incomes", { source: "usdc", amount: 270_000, currency: "USD", window_start_day: 15, window_end_day: 25 })
      .expect(201);
    await api.patch(`/plan/expected-incomes/${inc.body.id}`, { amount: 280_000 }).expect(200);
    expect((await api.get("/plan/expected-incomes")).body[0].amount).toBe(280_000);
    const bal = await api.post("/plan/manual-balances", { name: "Crypto", amount: 9_000, currency: "USD" }).expect(201);
    expect(bal.body.counts_as_own).toBe(true);
    await api.del(`/plan/manual-balances/${bal.body.id}`).expect(200);
    await api.del(`/plan/expected-incomes/${inc.body.id}`).expect(200);
  });

  it("reads and updates settings", async () => {
    expect((await api.get("/settings").expect(200)).body).toMatchObject({ tax_rate_bp: 600 });
    const r = await api.patch("/settings", { lifestyle_cap: 10_000_000, food_floor: 45_000, esv_quarter: 570_702 }).expect(200);
    expect(r.body).toMatchObject({ lifestyle_cap: 10_000_000, food_floor: 45_000, esv_quarter: 570_702, tax_rate_bp: 600 });
  });
});

describe("payment matching during reclassification", () => {
  const installment = (over: object = {}) =>
    api.post("/plan/payments", {
      kind: "installment", name: "Store", amount: 529_500, currency: "UAH", due_on: "2026-11-18", ...over,
    });

  it("marks the matching installment paid and never pays a second one", async () => {
    const acc = await account("black");
    const first = (await installment().expect(201)).body.id as number;
    const second = (await installment({ due_on: "2026-11-19" }).expect(201)).body.id as number;
    const t = await tx(acc, { amount: -529_500, description: "Щомісячний платіж skay.ua", date: "2026-11-18" });

    await reclassify([t]);
    await reclassify([t]);
    await app.get(ReclassifyService).reclassifyPending();

    expect((await row("SELECT type FROM transactions WHERE id=$1", [t])).type).toBe("debt_payment");
    const paid = await ds.query("SELECT id, transaction_id FROM scheduled_payments WHERE paid_at IS NOT NULL");
    expect(paid).toEqual([{ id: first, transaction_id: t }]);
    expect((await row("SELECT paid_at FROM scheduled_payments WHERE id=$1", [second])).paid_at).toBeNull();
  });

  it("does not pay when the amount or the date do not fit", async () => {
    const acc = await account("black");
    await installment();
    const t1 = await tx(acc, { amount: -529_400, description: "Щомісячний платіж skay.ua" });
    const t2 = await tx(acc, { amount: -529_500, description: "Щомісячний платіж skay.ua", date: "2026-12-30" });
    await reclassify([t1, t2]);
    expect(await ds.query("SELECT 1 FROM scheduled_payments WHERE paid_at IS NOT NULL")).toHaveLength(0);
  });

  it("closes the month's labelled $800 obligation and does not count it as spend", async () => {
    const acc = await account("black");
    await ds.query(`INSERT INTO rules (match_kind, match_value, type, label) VALUES ('recipient','Partner','obligation','obligation')`);
    const id = (
      await api
        .post("/plan/payments", {
          kind: "obligation", name: "Support", amount: 80_000, currency: "USD", due_on: "2026-11-05", match_hint: "partner",
        })
        .expect(201)
    ).body.id as number;
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', now(), 40)`);
    const t = await tx(acc, { amount: -3_300_000, description: "Partner", date: "2026-11-20", mcc: 4829 });
    await reclassify([t]);
    expect((await row("SELECT type FROM transactions WHERE id=$1", [t])).type).toBe("obligation");
    expect((await row("SELECT transaction_id FROM scheduled_payments WHERE id=$1", [id])).transaction_id).toBe(t);
  });

  it("a spend-typed store installment row closes the installment and is retyped debt_payment", async () => {
    const acc = await account("black");
    const id = (await installment({ match_hint: "skay" }).expect(201)).body.id as number;
    const t = await tx(acc, { amount: -529_500, description: "Платіж skay.ua", mcc: 4829, date: "2026-11-17" });
    await reclassify([t]);
    expect(await row("SELECT type, type_source FROM transactions WHERE id=$1", [t])).toEqual({ type: "debt_payment", type_source: "rule" });
    expect((await row("SELECT transaction_id FROM scheduled_payments WHERE id=$1", [id])).transaction_id).toBe(t);
    await reclassify([t]); // classify says spend again; the link keeps it a debt payment
    expect((await row("SELECT type FROM transactions WHERE id=$1", [t])).type).toBe("debt_payment");
    expect(await ds.query("SELECT 1 FROM scheduled_payments WHERE paid_at IS NOT NULL")).toHaveLength(1);
  });

  it("never retypes an owner-labelled row and ignores unrelated spend", async () => {
    const acc = await account("black");
    await installment();
    const owner = await tx(acc, { amount: -529_500, description: "Платіж skay.ua", mcc: 4829 });
    await ds.query(`UPDATE transactions SET type='spend', type_source='owner' WHERE id=$1`, [owner]);
    const other = await tx(acc, { amount: -100, description: "Coffee", mcc: 5814 });
    await reclassify([owner, other]);
    expect(await ds.query("SELECT 1 FROM scheduled_payments WHERE paid_at IS NOT NULL")).toHaveLength(0);
    expect((await row("SELECT type, type_source FROM transactions WHERE id=$1", [owner]))).toEqual({ type: "spend", type_source: "owner" });
  });

  it("pays a tax payment from the fop account", async () => {
    const fop = await account("fop");
    const id = (
      await api
        .post("/plan/payments", { kind: "tax", name: "Levy", amount: 223_932, currency: "UAH", due_on: "2026-11-20" })
        .expect(201)
    ).body.id as number;
    const t = await tx(fop, { amount: -223_932, description: "Військовий збір, ГУ ДПС", date: "2026-11-19" });
    await reclassify([t]);
    expect((await row("SELECT transaction_id FROM scheduled_payments WHERE id=$1", [id])).transaction_id).toBe(t);
  });
});

describe("tax quarter on payments", () => {
  const tax = { kind: "tax", name: "Levy", amount: 1_000, currency: "UAH" };
  it("takes the form's quarter, else the one before the due date; other kinds have none", async () => {
    const given = await api.post("/plan/payments", { ...tax, due_on: "2026-11-20", tax_quarter: "2026-Q2" }).expect(201);
    expect(given.body).toMatchObject({ tax_quarter: "2026-Q2", is_estimate: false });
    const derived = await api.post("/plan/payments", { ...tax, due_on: "2027-02-20" }).expect(201);
    expect(derived.body.tax_quarter).toBe("2026-Q4");
    const rent = await api.post("/plan/payments", { ...tax, kind: "obligation", due_on: "2027-02-20" }).expect(201);
    expect(rent.body.tax_quarter).toBeNull();
    await api.post("/plan/payments", { ...tax, due_on: "2027-02-20", tax_quarter: "2026-4" }).expect(400);
    await api.post("/plan/payments", { ...tax, due_on: "2027-02-20", is_estimate: true }).expect(400);
  });
  it("a row moved to a quarter by editing also replaces its estimate", async () => {
    await ds.query(
      `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, tax_quarter, is_estimate)
       VALUES ('tax','Estimate',5,'UAH','2027-02-20','2026-Q4',true)`,
    );
    const id = (await api.post("/plan/payments", { ...tax, due_on: "2026-11-20" }).expect(201)).body.id as number;
    await api.patch(`/plan/payments/${id}`, { amount: 2_000 }).expect(200);
    expect(await ds.query(`SELECT 1 FROM scheduled_payments WHERE is_estimate`)).toHaveLength(1);
    await api.patch(`/plan/payments/${id}`, { tax_quarter: "2026-Q4" }).expect(200);
    expect(await ds.query(`SELECT 1 FROM scheduled_payments WHERE is_estimate`)).toHaveLength(0);
  });
  it("the estimate index allows one estimate per quarter", async () => {
    const add = () =>
      ds.query(
        `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, tax_quarter, is_estimate)
         VALUES ('tax','E',5,'UAH','2027-02-20','2026-Q4',true)`,
      );
    await add();
    await expect(add()).rejects.toThrow(/scheduled_payments_estimate_uq/);
  });
});

describe("repaying and reviewing loans", () => {
  beforeEach(() => ds.query(`UPDATE settings SET tracking_start='2026-01-01'`));
  afterEach(() => ds.query(`UPDATE settings SET tracking_start=CURRENT_DATE`));

  const manual = async (amount: number, received_on = "2026-11-01", note = "друг") =>
    (await api.post("/plan/loans", { amount, received_on, note }).expect(201)).body.id as number;
  const history = async () => (await api.get("/plan/loans/history").expect(200)).body;
  const bank = async (amount: number, description = "Кредит готівкою", date = "2026-11-02", kind = "other") => {
    const a = await account("black");
    const t = await tx(a, { amount, description, date });
    return (await row(
      `INSERT INTO loans (amount, received_on, source_transaction_id, note, kind) VALUES ($1,$2,$3,'loan_in',$4) RETURNING id`,
      [amount, date, t, kind],
    )).id as number;
  };

  it("validates the repayment", async () => {
    const id = await manual(100_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 0, date: "2026-11-02" }).expect(400);
    await api.post(`/plan/loans/${id}/repay`, { amount: 100, date: "02.11.2026" }).expect(400);
    await api.post(`/plan/loans/999/repay`, { amount: 100, date: "2026-11-02" }).expect(404);
    await api.post(`/plan/loans/${id}/repay`, { amount: 100, date: "2026-10-31" }).expect(422);
    await api.post(`/plan/loans/${id}/repay`, { amount: 100, date: "2099-01-01" }).expect(422);
  });

  it("the full amount closes the loan, on the given date, in the Kyiv day", async () => {
    const id = await manual(100_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 100_000, date: "2026-11-02" }).expect(201);
    const h = await history();
    expect(h.open).toEqual([]);
    expect(h.repaid).toEqual([
      expect.objectContaining({ id, amount: 100_000, remaining: 0, repaidAmount: 100_000, repaidOn: "2026-11-02", serviceCost: 0, title: "друг", manual: true }),
    ]);
    await api.post(`/plan/loans/${id}/repay`, { amount: 100, date: "2026-11-02" }).expect(409);
  });

  it("less than what is owed keeps the loan open with the rest still owed", async () => {
    const id = await manual(100_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 30_000, date: "2026-11-02" }).expect(201);
    const h = await history();
    expect(h.repaid).toEqual([]);
    expect(h.open[0]).toMatchObject({ id, remaining: 70_000, repaidAmount: 30_000, repaidOn: null });
    await api.post(`/plan/loans/${id}/repay`, { amount: 70_000, date: "2026-11-02" }).expect(201);
    expect((await history()).repaid[0]).toMatchObject({ id, repaidOn: "2026-11-02", remaining: 0 });
  });

  it("more than what is owed counts the excess as the cost of the loan", async () => {
    const id = await manual(100_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 115_000, date: "2026-11-02" }).expect(201);
    const h = await history();
    expect(h.repaid[0]).toMatchObject({ repaidAmount: 100_000, serviceCost: 15_000 });
    expect(h.stats).toEqual({ borrowed: 100_000, repaid: 100_000, serviceCost: 15_000, stillOpen: 0 });
  });

  it("a bank loan can be repaid but not deleted, and is titled by its bank row", async () => {
    const id = await bank(300_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 300_000, date: "2026-11-03" }).expect(201);
    await api.del(`/plan/loans/${id}`).expect(409);
    expect((await history()).repaid[0]).toMatchObject({ id, title: "Кредит готівкою", manual: false });
  });

  it("marking a loan repaid or deleting a mistaken one gives the day a fresh limit at once", async () => {
    const date = kyivDate(new Date());
    const paid = await manual(100_000);
    const wrong = await manual(1_000);
    await plantSnapshot(date);
    await api.post(`/plan/loans/${paid}/repay`, { amount: 100_000, date: "2026-11-02" }).expect(201);
    await fixedAfresh(date);
    await plantSnapshot(date);
    await api.del(`/plan/loans/${wrong}`).expect(200);
    await fixedAfresh(date);
  });

  it("separates loans from before tracking began: not owed in the limit, still reviewable", async () => {
    await ds.query(`UPDATE settings SET tracking_start='2026-11-01'`);
    const old = await manual(50_000, "2026-09-01");
    const current = await manual(70_000, "2026-11-02");
    const h = await history();
    expect(h.old.map((l: { id: number }) => l.id)).toEqual([old]);
    expect(h.open.map((l: { id: number }) => l.id)).toEqual([current]);
    expect(h.stats).toMatchObject({ borrowed: 120_000, stillOpen: 70_000 });
  });

  it("closes every loan from before tracking at once, with no date claimed, and leaves the others", async () => {
    await ds.query(`UPDATE settings SET tracking_start='2026-11-01'`);
    const old = await manual(50_000, "2026-09-01");
    const part = await manual(40_000, "2026-08-01");
    await api.post(`/plan/loans/${part}/repay`, { amount: 10_000, date: "2026-08-02" }).expect(201);
    const current = await manual(70_000, "2026-11-02");
    expect((await api.post("/plan/loans/old/repaid").expect(201)).body).toEqual({ closed: 2 });
    const h = await history();
    expect(h.old).toEqual([]);
    expect(h.open.map((l: { id: number }) => l.id)).toEqual([current]);
    expect(h.repaid).toEqual([
      expect.objectContaining({ id: old, remaining: 0, repaidAmount: 50_000, repaidDateKnown: false }),
      expect.objectContaining({ id: part, remaining: 0, repaidAmount: 40_000, repaidDateKnown: false }),
    ]);
    expect(h.stats).toMatchObject({ borrowed: 160_000, repaid: 90_000, stillOpen: 70_000 });
    expect((await api.post("/plan/loans/old/repaid").expect(201)).body).toEqual({ closed: 0 });
  });

  it("a loan of any kind takes a return date, shows it in the history and can lose it (Б7)", async () => {
    const person = await manual(100_000, "2026-11-01");
    const lender = await bank(300_000);
    expect((await history()).open.map((l: { dueOn: string | null }) => l.dueOn)).toEqual([null, null]);
    await api.patch(`/plan/loans/${person}`, { due_on: "2026-11-20" }).expect(200);
    await api.patch(`/plan/loans/${lender}`, { due_on: "2026-12-01" }).expect(200);
    expect((await history()).open).toEqual([
      expect.objectContaining({ id: lender, dueOn: "2026-12-01" }),
      expect.objectContaining({ id: person, dueOn: "2026-11-20" }),
    ]);
    await api.patch(`/plan/loans/${person}`, { due_on: "20.11.2026" }).expect(400);
    // Not before the day the loan was taken.
    await api.patch(`/plan/loans/${person}`, { due_on: "2026-10-31" }).expect(422);
    await api.patch(`/plan/loans/${person}`, { due_on: null }).expect(200);
    expect((await history()).open.find((l: { id: number }) => l.id === person).dueOn).toBeNull();
  });

  it("a loan's day cannot move past its return date, nor both at once out of order (Б7)", async () => {
    const id = await manual(100_000, "2026-11-01");
    await api.patch(`/plan/loans/${id}`, { due_on: "2026-11-10" }).expect(200);
    await api.patch(`/plan/loans/${id}`, { received_on: "2026-11-11" }).expect(422);
    await api.patch(`/plan/loans/${id}`, { received_on: "2026-11-12", due_on: "2026-11-11" }).expect(422);
    expect((await history()).open[0]).toMatchObject({ receivedOn: "2026-11-01", dueOn: "2026-11-10" });
    await api.patch(`/plan/loans/${id}`, { received_on: "2026-11-05" }).expect(200);
    await api.patch(`/plan/loans/${id}`, { received_on: "2026-11-12", due_on: "2026-11-20" }).expect(200);
    await api.patch(`/plan/loans/${id}`, { due_on: null }).expect(200);
    await api.patch(`/plan/loans/${id}`, { received_on: "2026-11-30" }).expect(200);
  });

  it("a repayment with a date keeps it", async () => {
    const id = await manual(1_000);
    await api.post(`/plan/loans/${id}/repay`, { amount: 1_000, date: "2026-11-02" }).expect(201);
    expect((await history()).repaid[0]).toMatchObject({ repaidOn: "2026-11-02", repaidDateKnown: true });
  });

  it("closing old lender loans moves what their payments covered from cost to principal", async () => {
    await ds.query(`UPDATE settings SET tracking_start='2026-11-01'`);
    await bank(100_000, "Від: Llc Moneyveo", "2026-09-01", "short");
    const a = await account("black");
    const fee = await tx(a, { amount: -112_000, description: "Platon*pgid_commission", date: "2026-09-10" });
    await reclassify([fee]);
    expect((await history()).stats.serviceCost).toBe(112_000);
    await api.post("/plan/loans/old/repaid").expect(201);
    expect((await history()).stats).toMatchObject({ repaid: 100_000, serviceCost: 12_000 });
  });

  it("the cost of loans is interest, penalties, gateway fees and lender repayments beyond the principal", async () => {
    await bank(100_000, "Кредит До завтра на 9 днів", "2026-11-01", "short");
    const a = await account("black");
    const repay = await tx(a, { amount: -112_000, description: "Погашення Кредит До завтра на 9 днів", date: "2026-11-02" });
    const interest = await tx(a, { amount: -3_000, description: "Списання відсотків за жовтень", date: "2026-11-02" });
    const penalty = await tx(a, { amount: -500, description: "Штраф за порушення погашення заборгованості", date: "2026-11-02" });
    const fee = await tx(a, { amount: -2_000, description: "Platon*pgid_commission", date: "2026-11-02" });
    const installment = await tx(a, { amount: -40_000, description: "Платіж розстрочки", date: "2026-11-02" });
    await reclassify([repay, interest, penalty, fee, installment]);
    expect((await history()).stats).toEqual({ borrowed: 100_000, repaid: 100_000, serviceCost: 17_500, stillOpen: 0 });
  });

  it("a day-term cash loan taken and repaid the same day closes by its repayment (Б23)", async () => {
    const a = await account("white");
    const day = "2026-11-14";
    const ids = [
      await tx(a, { amount: 100_000, description: "Кредит готівкою на 4 дні", date: day, mcc: 4829 }),
      await tx(a, { amount: 100_000, description: "Кредит готівкою на 2 дні", date: day, mcc: 4829 }),
      await tx(a, { amount: -100_300, description: "Погашення Кредит готівкою на 4 дні", date: day, mcc: 4829 }),
      await tx(a, { amount: -100_300, description: "Погашення Кредит готівкою на 2 дні", date: day, mcc: 4829 }),
    ];
    // The bank sends the rows one by one, in the order they happened.
    for (const id of ids) await reclassify([id]);
    expect(
      (await ds.query(`SELECT type FROM transactions ORDER BY id`)).map((r: { type: string }) => r.type),
    ).toEqual(["loan_in", "loan_in", "debt_payment", "debt_payment"]);
    expect(
      await ds.query(
        `SELECT source_transaction_id AS t, kind, repaid_amount::int AS repaid, repaid_at IS NOT NULL AS closed FROM loans ORDER BY source_transaction_id`,
      ),
    ).toEqual([
      { t: ids[0], kind: "short", repaid: 100_000, closed: true },
      { t: ids[1], kind: "short", repaid: 100_000, closed: true },
    ]);
    const h = await history();
    expect(h.open).toEqual([]);
    expect(h.stats).toEqual({ borrowed: 200_000, repaid: 200_000, serviceCost: 600, stillOpen: 0 });
    await reclassify(ids);
    expect((await history()).stats).toEqual({ borrowed: 200_000, repaid: 200_000, serviceCost: 600, stillOpen: 0 });
  });

  it("rows reclassified together are taken in the order they happened, whatever order they are given in (Б23)", async () => {
    const a = await account("white");
    const at = async (description: string, amount: number, time: string) => {
      const id = await tx(a, { amount, description, date: "2026-11-14", mcc: 4829 });
      await ds.query(`UPDATE transactions SET occurred_at=$2 WHERE id=$1`, [id, `2026-11-14T${time}:00+02:00`]);
      return id;
    };
    const ids = [
      await at("Кредит готівкою на 4 дні", 100_000, "10:05"),
      await at("Кредит готівкою на 2 дні", 100_000, "18:48"),
      await at("Погашення Кредит готівкою на 4 дні", -100_300, "19:01"),
      await at("Погашення Кредит готівкою на 2 дні", -100_300, "19:02"),
    ];
    await reclassify([...ids].reverse());
    expect(await ds.query(`SELECT kind, repaid_at IS NOT NULL AS closed FROM loans ORDER BY id`)).toEqual([
      { kind: "short", closed: true },
      { kind: "short", closed: true },
    ]);
    expect((await history()).stats).toEqual({ borrowed: 200_000, repaid: 200_000, serviceCost: 600, stillOpen: 0 });
  });

  it("a repayment seen before its loan still closes it on a later pass (Б23)", async () => {
    const a = await account("white");
    const loan = await tx(a, { amount: 100_000, description: "Кредит готівкою на 4 дні", date: "2026-11-14", mcc: 4829 });
    const repay = await tx(a, { amount: -100_300, description: "Погашення Кредит готівкою на 4 дні", date: "2026-11-14", mcc: 4829 });
    await reclassify([repay]);
    await reclassify([loan]);
    expect(await ds.query(`SELECT repaid_at IS NULL AS open FROM loans`)).toEqual([{ open: true }]);
    await reclassify([repay]);
    expect(await ds.query(`SELECT repaid_amount::int AS repaid, repaid_at IS NOT NULL AS closed FROM loans`)).toEqual([
      { repaid: 100_000, closed: true },
    ]);
    await reclassify([repay]);
    expect((await history()).stats).toEqual({ borrowed: 100_000, repaid: 100_000, serviceCost: 300, stillOpen: 0 });
  });

  it("a repayment does not pay a loan taken after it, however often it is read again (Б23)", async () => {
    const a = await account("black");
    const at = async (description: string, amount: number, time: string) => {
      const id = await tx(a, { amount, description, date: "2026-11-14", mcc: 4829 });
      await ds.query(`UPDATE transactions SET occurred_at=$2 WHERE id=$1`, [id, `2026-11-14T${time}:00+02:00`]);
      return id;
    };
    const repay = await at("Погашення Кредит До завтра на 9 днів", -50_300, "10:00");
    const loan = await at("Кредит До завтра на 9 днів", 50_000, "18:00");
    await reclassify([repay]);
    await reclassify([loan]);
    await reclassify([repay]);
    await reclassify([repay, loan]);
    expect(await ds.query(`SELECT repaid_amount::int AS repaid, repaid_at IS NULL AS open FROM loans`)).toEqual([{ repaid: 0, open: true }]);
  });

  it("a cash loan without a day term stays a loan paid monthly: its payment does not close it", async () => {
    const a = await account("white");
    const ids = [
      await tx(a, { amount: 100_000, description: "Кредит готівкою", date: "2026-11-14", mcc: 4829 }),
      await tx(a, { amount: -100_300, description: "Погашення Кредит готівкою", date: "2026-11-14", mcc: 4829 }),
    ];
    for (const id of ids) await reclassify([id]);
    expect(await ds.query(`SELECT kind, repaid_at IS NULL AS open FROM loans`)).toEqual([{ kind: "other", open: true }]);
  });

  it("a lender payment that the owner retyped is not a loan cost", async () => {
    const a = await account("black");
    await tx(a, { amount: -2_000, description: "Platon*pgid_commission", date: "2026-11-02" });
    await ds.query(`UPDATE transactions SET type='spend', type_source='owner'`);
    expect((await history()).stats.serviceCost).toBe(0);
  });
});

describe("editing the plan from the phone", () => {
  // A fixed mid-month day, not the real one (Б58): a series starts on the day it is set up (Б29), so on
  // the 29th–31st the server rightly makes no row for the 28th of the current month. The server and the
  // tests read the same moment.
  const moment = new Date("2026-11-16T10:00:00Z");
  const today = () => kyivDate(moment);
  /** Marks the row paid at the fixed moment: Postgres `now()` would be the real day, not the clock's. */
  const pay = (dueOn: string) => ds.query(`UPDATE scheduled_payments SET paid_at=$2 WHERE due_on=$1`, [dueOn, moment]);
  const monthsAhead = (n: number, day: number) => {
    const t = today();
    const d = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 + n, 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return `${d.toISOString().slice(0, 7)}-${String(Math.min(day, last)).padStart(2, "0")}`;
  };
  const rows = (where = "true") =>
    ds.query(`SELECT name, amount::float8 AS amount, currency, due_on::text AS due_on, paid_at IS NOT NULL AS paid, recurring_id FROM scheduled_payments WHERE ${where} ORDER BY due_on, id`);
  const series = async (over: object = {}) =>
    (await api.post("/plan/recurring", { name: "Квартира", amount: 100_000, currency: "UAH", day_of_month: 28, ...over }).expect(201)).body.id as number;
  const snapshot = () => plantSnapshot(today());
  const refixed = () => fixedAfresh(today());

  beforeEach(async () => {
    app.get(Clock).fixed = moment;
    await ds.query(`DELETE FROM daily_snapshots`);
  });
  afterEach(() => {
    app.get(Clock).fixed = null;
  });

  describe("a monthly payment", () => {
    it("appears in the plan at once", async () => {
      await series();
      expect((await rows()).map((r: { due_on: string }) => r.due_on)).toEqual([monthsAhead(0, 28), monthsAhead(1, 28)]);
    });

    it("a new amount and name reach the unpaid rows, not the paid ones", async () => {
      const id = await series();
      await pay(monthsAhead(0, 28));
      await snapshot();
      await api.patch(`/plan/recurring/${id}`, { amount: 120_000, name: "Аренда" }).expect(200);
      expect(await rows()).toEqual([
        expect.objectContaining({ name: "Квартира", amount: 100_000, paid: true }),
        expect.objectContaining({ name: "Аренда", amount: 120_000, paid: false }),
      ]);
      await refixed();
    });

    it("a new day moves the unpaid rows, within each month", async () => {
      const id = await series();
      await api.patch(`/plan/recurring/${id}`, { day_of_month: 31 }).expect(200);
      expect((await rows()).map((r: { due_on: string }) => r.due_on)).toEqual([monthsAhead(0, 31), monthsAhead(1, 31)]);
    });

    it("deleting it takes away what is unpaid and keeps what was paid", async () => {
      const id = await series();
      await pay(monthsAhead(0, 28));
      await snapshot();
      await api.del(`/plan/recurring/${id}`).expect(200);
      expect(await rows()).toEqual([expect.objectContaining({ due_on: monthsAhead(0, 28), paid: true, recurring_id: null })]);
      await refixed();
      await api.del(`/plan/recurring/${id}`).expect(404);
    });
  });

  describe("a one-off payment", () => {
    it("adding, changing and deleting one gives the day a fresh limit", async () => {
      await snapshot();
      const { id } = (await api.post("/plan/payments", { kind: "obligation", name: "Страховка", amount: 500, currency: "UAH", due_on: monthsAhead(0, 28) }).expect(201)).body as { id: number };
      await refixed();
      await snapshot();
      await api.patch(`/plan/payments/${id}`, { amount: 600 }).expect(200);
      await refixed();
      await snapshot();
      await api.del(`/plan/payments/${id}`).expect(200);
      await refixed();
    });
  });

  describe("a payment turned from monthly to one-off and back (ЯВ22)", () => {
    const form = { name: "Аренда", amount: 120_000, currency: "UAH", due_on: "2026-11-25" };
    const monthlyForm = { name: "Аренда", amount: 120_000, currency: "UAH", day_of_month: 25 };
    const toOneOff = (id: number, over: object = {}) => api.post(`/plan/recurring/${id}/make-one-off`, { ...form, ...over });
    const toMonthly = (id: number, over: object = {}) => api.post(`/plan/payments/${id}/make-monthly`, { ...monthlyForm, ...over });
    const oneOff = async (over: object = {}) =>
      (await api.post("/plan/payments", { kind: "obligation", name: "Квартира", amount: 100_000, currency: "UAH", due_on: "2026-11-28", ...over }).expect(201)).body.id as number;
    /** Every column of the planned payments, as stored. */
    const all = () => ds.query(`SELECT p.*, due_on::text AS due_on FROM scheduled_payments p ORDER BY p.due_on, p.id`) as Promise<{ id: number; due_on: string; recurring_id: number | null }[]>;
    const at = async (dueOn: string) => (await row(`SELECT id FROM scheduled_payments WHERE due_on=$1`, [dueOn])).id as number;
    const dues = async () => (await all()).map((r) => r.due_on);
    const overdue = async (id: number, dueOn: string) =>
      (await row(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, recurring_id) VALUES ('obligation','Квартира',100000,'UAH',$2,$1) RETURNING id`, [id, dueOn])).id as number;
    /** An operation that paid a part of the payment. */
    const part = async (paymentId: number) => {
      const t = await tx(await account("white"), { amount: -30_000, description: "Квартира, часть" });
      await ds.query(`INSERT INTO payment_links (payment_id, transaction_id) VALUES ($1,$2)`, [paymentId, t]);
      return t;
    };
    const links = () => ds.query(`SELECT payment_id, transaction_id FROM payment_links ORDER BY transaction_id`);
    /** Resolves once some query of this database waits for a lock. */
    const blocked = async () => {
      for (let i = 0; i < 200; i++) {
        const r = await ds.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`);
        if (r.length > 0) return;
        await new Promise((done) => setTimeout(done, 20));
      }
      throw new Error("nothing waits for a lock");
    };

    /** Sends the request while the payment is being marked paid, not yet committed; the answer comes after that. */
    const whilePaying = async (paymentId: number, send: () => request.Test) => {
      const q = ds.createQueryRunner();
      await q.startTransaction();
      try {
        await q.query(`UPDATE scheduled_payments SET paid_at=$2 WHERE id=$1`, [paymentId, moment]);
        const answer = send().then((r) => r);
        await blocked();
        await q.commitTransaction();
        return await answer;
      } finally {
        await q.release();
      }
    };

    describe("monthly to one-off", () => {
      it("keeps the nearest payment with the form's values and its part paid; the later one goes, the series ends", async () => {
        const id = await series({ match_hint: "flat" });
        const near = await at("2026-11-28");
        const t = await part(near);
        await snapshot();
        const res = await toOneOff(id).expect(201);
        expect(res.body).toMatchObject({ id: near, ...form, recurring_id: null, paid_at: null });
        expect(await all()).toEqual([expect.objectContaining({ id: near, name: "Аренда", due_on: "2026-11-25", recurring_id: null, paid_at: null, match_hint: "flat" })]);
        expect(await links()).toEqual([{ payment_id: near, transaction_id: t }]);
        expect((await api.get("/plan/recurring").expect(200)).body).toEqual([]);
        await refixed();
        await app.get(PlanService).generateRecurring();
        await app.get(PlanService).generateRecurring("2026-12-16");
        expect(await dues()).toEqual(["2026-11-25"]);
      });

      it("a paid month stays as it was paid, and the next one is the nearest", async () => {
        const id = await series();
        const paid = await at("2026-11-28");
        const t = await tx(await account("white"), { amount: -100_000, description: "Квартира" });
        await ds.query(`UPDATE scheduled_payments SET paid_at=$2, transaction_id=$3 WHERE id=$1`, [paid, moment, t]);
        const [before] = await all();
        const next = await at("2026-12-28");
        await toOneOff(id, { due_on: "2026-12-20" }).expect(201);
        expect(await all()).toEqual([{ ...before, recurring_id: null }, expect.objectContaining({ id: next, name: "Аренда", due_on: "2026-12-20", recurring_id: null })]);
      });

      it("an overdue payment stays with its own values and part paid, next to the nearest one", async () => {
        const id = await series();
        const old = await overdue(id, "2026-10-28");
        const t = await part(old);
        const near = await at("2026-11-28");
        await toOneOff(id).expect(201);
        expect(await all()).toEqual([
          expect.objectContaining({ id: old, name: "Квартира", amount: "100000", due_on: "2026-10-28", recurring_id: null }),
          expect.objectContaining({ id: near, name: "Аренда", amount: "120000", due_on: "2026-11-25", recurring_id: null }),
        ]);
        expect(await links()).toEqual([{ payment_id: old, transaction_id: t }]);
      });

      it("a payment due today is the nearest, not an overdue one", async () => {
        const id = await series({ day_of_month: 16 });
        const now = await at(today());
        expect((await toOneOff(id).expect(201)).body.id).toBe(now);
        expect(await dues()).toEqual(["2026-11-25"]);
      });

      it("with overdue payments only, the latest takes the form's values and no second one is made", async () => {
        const id = await series();
        await ds.query(`DELETE FROM scheduled_payments`);
        const older = await overdue(id, "2026-09-28");
        const latest = await overdue(id, "2026-10-28");
        await toOneOff(id).expect(201);
        expect(await all()).toEqual([
          expect.objectContaining({ id: older, name: "Квартира", due_on: "2026-09-28", recurring_id: null }),
          expect.objectContaining({ id: latest, name: "Аренда", due_on: "2026-11-25", recurring_id: null }),
        ]);
      });

      it("with nothing unpaid left, makes one from the form", async () => {
        const id = await series({ match_hint: "flat" });
        await pay("2026-11-28");
        await pay("2026-12-28");
        const paid = await all();
        const res = await toOneOff(id, { due_on: "2027-01-15" }).expect(201);
        expect(res.body).toMatchObject({ kind: "obligation", name: "Аренда", amount: 120_000, due_on: "2027-01-15", match_hint: "flat", recurring_id: null, paid_at: null });
        expect(await all()).toEqual([...paid.map((p) => ({ ...p, recurring_id: null })), expect.objectContaining({ id: res.body.id, due_on: "2027-01-15" })]);
      });

      it("refuses a missing series, another kind and a malformed form, changing nothing", async () => {
        await toOneOff(999).expect(404);
        const tax = await series({ kind: "tax" });
        const installment = await series({ kind: "installment" });
        const id = await series();
        const before = await all();
        await toOneOff(tax).expect(422);
        await toOneOff(installment).expect(422);
        await toOneOff(id, { amount: 0 }).expect(400);
        await toOneOff(id, { due_on: "25.11.2026" }).expect(400);
        await toOneOff(id, { kind: "tax" }).expect(400);
        expect(await all()).toEqual(before);
        expect((await api.get("/plan/recurring")).body).toHaveLength(3);
      });

      it("a generation caught adding a month at the same moment leaves no extra payment", async () => {
        const id = await series();
        const q = ds.createQueryRunner();
        await q.startTransaction();
        try {
          await q.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, recurring_id) VALUES ('obligation','Квартира',100000,'UAH','2027-01-28',$1)`, [id]);
          const done = toOneOff(id).then((r) => r);
          await blocked();
          await q.commitTransaction();
          expect((await done).status).toBe(201);
        } finally {
          await q.release();
        }
        expect(await dues()).toEqual(["2026-11-25"]);
      });

      it("a payment being marked paid at the same moment stays as it was, and the next one takes the form", async () => {
        const id = await series();
        const [near, next] = [await at("2026-11-28"), await at("2026-12-28")];
        const res = await whilePaying(near, () => toOneOff(id));
        expect(res).toMatchObject({ status: 201, body: { id: next } });
        expect(await all()).toEqual([expect.objectContaining({ id: next, due_on: "2026-11-25" }), expect.objectContaining({ id: near, name: "Квартира", amount: "100000", due_on: "2026-11-28" })]);
      });

      it("a generation that had read the series before it ended skips it and still serves the others", async () => {
        const id = await series();
        const other = await series({ name: "Интернет", day_of_month: 20 });
        await ds.query(`DELETE FROM scheduled_payments`);
        const q = ds.createQueryRunner();
        await q.startTransaction();
        try {
          await q.query(`SELECT 1 FROM recurring_payments WHERE id=$1 FOR UPDATE`, [id]);
          await q.query(`DELETE FROM recurring_payments WHERE id=$1`, [id]);
          const done = app.get(PlanService).generateRecurring();
          await blocked();
          await q.commitTransaction();
          expect(await done).toBe(2);
        } finally {
          await q.release();
        }
        expect((await all()).map((r) => [r.recurring_id, r.due_on])).toEqual([[other, "2026-11-20"], [other, "2026-12-20"]]);
      });
    });

    describe("one-off to monthly", () => {
      it("the payment becomes the first of its series with its part paid; the next month follows, with no duplicate", async () => {
        const id = await oneOff({ match_hint: "flat" });
        const t = await part(id);
        await snapshot();
        const res = await toMonthly(id).expect(201);
        expect(res.body).toMatchObject({ ...monthlyForm, kind: "obligation", active: true, match_hint: "flat", starts_on: "2026-11-25" });
        const s = res.body.id as number;
        expect(await all()).toEqual([
          expect.objectContaining({ id, name: "Аренда", amount: "120000", due_on: "2026-11-25", recurring_id: s, paid_at: null }),
          expect.objectContaining({ name: "Аренда", amount: "120000", due_on: "2026-12-25", recurring_id: s, match_hint: "flat" }),
        ]);
        expect(await links()).toEqual([{ payment_id: id, transaction_id: t }]);
        await refixed();
        expect(await app.get(PlanService).generateRecurring()).toBe(0);
      });

      it("the 31st falls on the last day of the payment's own month", async () => {
        const id = await oneOff({ due_on: "2026-11-10" });
        await toMonthly(id, { day_of_month: 31 }).expect(201);
        expect(await all()).toEqual([expect.objectContaining({ id, due_on: "2026-11-30" }), expect.objectContaining({ due_on: "2026-12-31" })]);
      });

      it("an overdue payment stays overdue in its month, and nothing else already past appears", async () => {
        const id = await oneOff({ due_on: "2026-09-10" });
        const res = await toMonthly(id, { day_of_month: 10 }).expect(201);
        expect(res.body.starts_on).toBe(today());
        await app.get(PlanService).generateRecurring();
        expect(await all()).toEqual([expect.objectContaining({ id, due_on: "2026-09-10" }), expect.objectContaining({ due_on: "2026-12-10" })]);
      });

      it("a payment months ahead starts the series there", async () => {
        const id = await oneOff({ due_on: "2027-03-28" });
        expect((await toMonthly(id).expect(201)).body.starts_on).toBe("2027-03-25");
        expect(await dues()).toEqual(["2027-03-25"]);
        await app.get(PlanService).generateRecurring("2027-03-01");
        expect(await dues()).toEqual(["2027-03-25", "2027-04-25"]);
      });

      it("refuses a missing, a paid or a monthly payment, another kind and a malformed form, changing nothing", async () => {
        await toMonthly(999).expect(404);
        const paid = await oneOff();
        await api.post(`/plan/payments/${paid}/mark-paid`).expect(201);
        const tax = await oneOff({ kind: "tax" });
        const installment = await oneOff({ kind: "installment" });
        const open = await oneOff();
        await series({ day_of_month: 20 });
        const monthly = await at("2026-11-20");
        const before = await all();
        await toMonthly(paid).expect(409);
        await toMonthly(monthly).expect(409);
        await toMonthly(tax).expect(422);
        await toMonthly(installment).expect(422);
        await toMonthly(open, { day_of_month: 32 }).expect(400);
        await toMonthly(open, { due_on: "2026-11-25" }).expect(400);
        expect(await all()).toEqual(before);
        expect((await api.get("/plan/recurring")).body).toHaveLength(1);
      });

      it("a payment being marked paid at the same moment is refused and stays as it was", async () => {
        const id = await oneOff();
        expect((await whilePaying(id, () => toMonthly(id))).status).toBe(409);
        expect(await all()).toEqual([expect.objectContaining({ id, name: "Квартира", due_on: "2026-11-28", recurring_id: null })]);
        expect((await api.get("/plan/recurring")).body).toEqual([]);
      });

      it("sent twice at once, makes one series", async () => {
        const id = await oneOff();
        const both = await Promise.all([toMonthly(id), toMonthly(id)]);
        expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
        expect((await api.get("/plan/recurring")).body).toHaveLength(1);
        expect(await dues()).toEqual(["2026-11-25", "2026-12-25"]);
      });
    });

    it("there and back leaves one payment, the same row", async () => {
      const id = await oneOff();
      const s = (await toMonthly(id).expect(201)).body.id as number;
      expect((await toOneOff(s).expect(201)).body.id).toBe(id);
      expect(await dues()).toEqual(["2026-11-25"]);
    });

    describe("there and back, a month already settled is not made again (ЯВ22а)", () => {
      /** To one-off and back with the same form; what the way back gives. */
      const thereAndBack = async (s: number, over: { form?: object; monthly?: object } = {}) => {
        const p = (await toOneOff(s, over.form).expect(201)).body.id as number;
        return (await toMonthly(p, over.monthly).expect(201)).body.id as number;
      };
      const unpaid = async () => (await rows("paid_at IS NULL")).map((r: { due_on: string }) => r.due_on);
      const remembered = () => ds.query(`SELECT payment_id, due_on::text AS due_on FROM payment_settled_months ORDER BY 1, 2`);
      const setAside = async () => (await api.get("/today").expect(200)).body.state.parts.obligationsDue as number;
      const generated = (day?: string) => app.get(PlanService).generateRecurring(day);

      it("a next month paid ahead does not come back unpaid; the month after it still comes", async () => {
        const s = await series();
        await pay("2026-12-28");
        const back = await thereAndBack(s);
        expect(await unpaid()).toEqual(["2026-11-25"]);
        expect(await generated()).toBe(0);
        expect(await generated("2026-12-16")).toBe(1);
        expect((await rows("paid_at IS NULL")).at(-1)).toMatchObject({ due_on: "2027-01-25", recurring_id: back });
        expect(await dues()).toEqual(["2026-11-25", "2026-12-28", "2027-01-25"]);
      });

      it("the money set aside does not grow by a next month paid ahead", async () => {
        await account("black");
        const s = await series({ day_of_month: 10 });
        await pay("2026-12-10");
        const p = (await toOneOff(s).expect(201)).body.id as number;
        expect(await setAside()).toBe(120_000);
        await toMonthly(p, { day_of_month: 10 }).expect(201);
        expect(await setAside()).toBe(120_000);
        expect(await unpaid()).toEqual(["2026-11-10"]);
      });

      it("a deleted next month does not come back; the month after it still comes", async () => {
        const s = await series();
        await api.del(`/plan/payments/${await at("2026-12-28")}`).expect(200);
        await thereAndBack(s);
        expect(await dues()).toEqual(["2026-11-25"]);
        await generated("2026-12-16");
        expect(await dues()).toEqual(["2026-11-25", "2027-01-25"]);
      });

      it("an unpaid next month still comes back", async () => {
        await thereAndBack(await series());
        expect(await unpaid()).toEqual(["2026-11-25", "2026-12-25"]);
      });

      it("another day of the month on the way back changes nothing", async () => {
        const s = await series();
        await pay("2026-12-28");
        await thereAndBack(s, { monthly: { day_of_month: 5 } });
        expect(await generated()).toBe(0);
        expect(await unpaid()).toEqual(["2026-11-05"]);
      });

      it("holds however many times it is switched, and the memory passes to the series each time", async () => {
        const s = await series();
        await pay("2026-12-28");
        const p = (await toOneOff(s).expect(201)).body.id as number;
        expect(await remembered()).toEqual([{ payment_id: p, due_on: "2026-12-28" }]);
        const second = (await toMonthly(p).expect(201)).body.id as number;
        expect(await remembered()).toEqual([]);
        await thereAndBack(await thereAndBack(second));
        expect(await unpaid()).toEqual(["2026-11-25"]);
        expect(await remembered()).toEqual([]);
      });

      it("an overdue payment made monthly does not repeat the nearest one it was left beside", async () => {
        const s = await series();
        const old = await overdue(s, "2026-10-28");
        const near = (await toOneOff(s).expect(201)).body.id as number;
        // Each remembers the other by its date in the series, not by the form's: that is the month it settled.
        expect(await remembered()).toEqual([{ payment_id: near, due_on: "2026-10-28" }, { payment_id: old, due_on: "2026-11-28" }]);
        await toMonthly(old, { day_of_month: 28 }).expect(201);
        expect(await unpaid()).toEqual(["2026-10-28", "2026-11-25", "2026-12-28"]);
      });

      it("the nearest one put off into the next month does not settle that month for the overdue one", async () => {
        const s = await series();
        const old = await overdue(s, "2026-10-28");
        await toOneOff(s, { due_on: "2026-12-01" }).expect(201);
        await toMonthly(old, { day_of_month: 5 }).expect(201);
        expect(await unpaid()).toEqual(["2026-10-05", "2026-12-01", "2026-12-05"]);
      });

      it("nor when it is paid there first: the money of that month is still set aside", async () => {
        await account("black");
        const s = await series();
        const old = await overdue(s, "2026-10-28");
        await toOneOff(s, { due_on: "2026-12-01" }).expect(201);
        app.get(Clock).fixed = new Date("2026-12-02T10:00:00Z");
        await pay("2026-12-01");
        await toMonthly(old, { day_of_month: 28 }).expect(201);
        expect(await setAside()).toBe(240_000);
        expect(await unpaid()).toEqual(["2026-10-28", "2026-12-28", "2027-01-28"]);
      });

      it("a payment made from the form remembers the paid months too", async () => {
        const s = await series();
        await pay("2026-11-28");
        await pay("2026-12-28");
        await thereAndBack(s, { form: { due_on: "2026-11-30" }, monthly: { day_of_month: 30 } });
        expect(await unpaid()).toEqual(["2026-11-30"]);
      });

      it("the memory goes with its payment", async () => {
        const s = await series();
        await pay("2026-12-28");
        const p = (await toOneOff(s).expect(201)).body.id as number;
        await api.del(`/plan/payments/${p}`).expect(200);
        expect(await remembered()).toEqual([]);
      });
    });

    it("the lists name what can be turned: an unpaid one-off obligation and a monthly one", async () => {
      const open = await oneOff();
      const paid = await oneOff();
      await api.post(`/plan/payments/${paid}/mark-paid`).expect(201);
      const tax = await oneOff({ kind: "tax" });
      const s = await series({ day_of_month: 20 });
      const taxes = await series({ kind: "tax" });
      const turnable = (rows: { id: number; can_turn?: boolean }[]) => rows.filter((r) => r.can_turn).map((r) => r.id);
      const payments = (await api.get("/plan/payments").expect(200)).body as { id: number }[];
      expect(turnable(payments)).toEqual([open]);
      expect(payments.map((p) => p.id)).toEqual(expect.arrayContaining([paid, tax]));
      const recurring = (await api.get("/plan/recurring").expect(200)).body as { id: number }[];
      expect(turnable(recurring)).toEqual([s]);
      expect(recurring.map((r) => r.id)).toEqual([s, taxes]);
    });
  });

  describe("an installment", () => {
    const add = (over: object = {}) =>
      api.post("/plan/installments", { name: "Телефон", amount: 200_000, currency: "UAH", remaining: 3, first_due: monthsAhead(1, 31), ...over });

    it("creates its monthly payments, within each month", async () => {
      await add().expect(201);
      expect(await rows()).toEqual([1, 2, 3].map((n) => expect.objectContaining({ name: "Телефон", amount: 200_000, due_on: monthsAhead(n, 31), paid: false })));
      const kinds = await ds.query(`SELECT DISTINCT kind FROM scheduled_payments`);
      expect(kinds).toEqual([{ kind: "installment" }]);
    });

    it("validates", async () => {
      await add({ remaining: 0 }).expect(400);
      await add({ remaining: 121 }).expect(400);
      await add({ name: "" }).expect(400);
      await add({ first_due: "01.02.2027" }).expect(400);
    });

    it("a change reaches the payments still to make", async () => {
      await add().expect(201);
      await pay(monthsAhead(1, 31));
      await snapshot();
      await api.patch(`/plan/installments/${encodeURIComponent("Телефон")}`, { amount: 150_000, name: "iPhone" }).expect(200);
      expect((await rows()).map((r: { name: string; amount: number }) => [r.name, r.amount])).toEqual([["Телефон", 200_000], ["iPhone", 150_000], ["iPhone", 150_000]]);
      await refixed();
    });

    it("deleting takes away the payments still to make and leaves the paid ones", async () => {
      await add().expect(201);
      await pay(monthsAhead(1, 31));
      await api.del(`/plan/installments/${encodeURIComponent("Телефон")}`).expect(200);
      expect(await rows()).toEqual([expect.objectContaining({ paid: true })]);
    });

    it("a name with nothing left to pay is not found, and other kinds with that name stay", async () => {
      await api.post("/plan/payments", { kind: "obligation", name: "Телефон", amount: 500, currency: "UAH", due_on: monthsAhead(0, 28) }).expect(201);
      await api.del(`/plan/installments/${encodeURIComponent("Телефон")}`).expect(404);
      await api.patch(`/plan/installments/${encodeURIComponent("Телефон")}`, { amount: 1 }).expect(404);
      expect(await rows()).toHaveLength(1);
    });
  });

  describe("an expected income", () => {
    const add = async () =>
      (await api.post("/plan/expected-incomes", { source: "fop", amount: 100_000, currency: "UAH", window_start_day: 20, window_end_day: 25 }).expect(201)).body.id as number;
    const events = () => ds.query(`SELECT period, expected_on::text AS d, status FROM income_events ORDER BY period`);

    it("gets its dates at once", async () => {
      await add();
      expect(await events()).toEqual([
        expect.objectContaining({ period: monthsAhead(0, 1).slice(0, 7) }),
        expect.objectContaining({ period: monthsAhead(1, 1).slice(0, 7) }),
      ]);
    });

    it("a new amount gives the day a fresh limit", async () => {
      const id = await add();
      await snapshot();
      await api.patch(`/plan/expected-incomes/${id}`, { amount: 200_000 }).expect(200);
      await refixed();
    });

    it("a change leaves dates the owner set alone", async () => {
      const id = await add();
      const ev = (await ds.query(`SELECT id FROM income_events WHERE period=$1`, [monthsAhead(0, 1).slice(0, 7)]))[0].id as number;
      await api.post(`/plan/incomes/${ev}/date`, { date: monthsAhead(0, 22) }).expect(201);
      await api.patch(`/plan/expected-incomes/${id}`, { amount: 200_000, window_start_day: 5, window_end_day: 10 }).expect(200);
      // Б28: the owner's date stays; the next month's, still the generated one, moves to the window's end.
      expect((await events()).map((e: { d: string }) => e.d)).toEqual([monthsAhead(0, 22), monthsAhead(1, 10)]);
    });

    it("deleting one gives the day a fresh limit", async () => {
      const id = await add();
      await snapshot();
      await api.del(`/plan/expected-incomes/${id}`).expect(200);
      await refixed();
    });
  });
});

describe("day-term cash loans opened before Б23 (migration)", () => {
  beforeEach(() => ds.query(`UPDATE settings SET tracking_start='2026-01-01'`));
  afterEach(() => ds.query(`UPDATE settings SET tracking_start=CURRENT_DATE`));

  const migrate = async () => {
    const q = ds.createQueryRunner();
    try {
      await new DayTermCashLoans1795132800000().up(q);
    } finally {
      await q.release();
    }
  };
  const history = async () => (await api.get("/plan/loans/history").expect(200)).body;
  /** A row as the old code left it: typed, and a loan of the given kind behind a loan_in. */
  const typed = async (a: number, description: string, amount: number, date: string, type: string, time = "10:00") => {
    const id = await tx(a, { amount, description, date, mcc: 4829 });
    await ds.query(`UPDATE transactions SET type=$2, type_source='rule', occurred_at=$3 WHERE id=$1`, [id, type, `${date}T${time}:00+02:00`]);
    return id;
  };
  const loan = async (t: number, amount: number, date: string, kind: string) =>
    (await row(`INSERT INTO loans (amount, received_on, source_transaction_id, note, kind) VALUES ($1,$2,$3,'loan_in',$4) RETURNING id`, [
      amount, date, t, kind,
    ])).id as number;

  it("makes them short and closes them by their own repayments once, leaving other loans alone", async () => {
    const a = await account("white");
    const tomorrow = await loan(await typed(a, "Кредит До завтра на 9 днів", 50_000, "2026-11-10", "loan_in"), 50_000, "2026-11-10", "short");
    const monthly = await loan(await typed(a, "Кредит готівкою", 300_000, "2026-11-05", "loan_in"), 300_000, "2026-11-05", "other");
    const four = await loan(await typed(a, "Кредит готівкою на 4 дні", 100_000, "2026-11-14", "loan_in", "10:05"), 100_000, "2026-11-14", "other");
    const two = await loan(await typed(a, "Кредит готівкою на 2 дні", 100_000, "2026-11-14", "loan_in", "18:48"), 100_000, "2026-11-14", "other");
    await typed(a, "Погашення Кредит готівкою на 4 дні", -100_300, "2026-11-14", "debt_payment", "19:01");
    await typed(a, "Погашення Кредит готівкою на 2 дні", -100_300, "2026-11-14", "debt_payment", "19:02");
    // The owner already closed one by hand: «Погасил» with ₴1,003.
    await api.post(`/plan/loans/${two}/repay`, { amount: 100_300, date: "2026-11-14" }).expect(201);

    await migrate();
    const loans = async () =>
      ds.query(
        `SELECT id, kind, repaid_amount::int AS repaid, repaid_at IS NOT NULL AS closed, service_cost::int AS cost FROM loans ORDER BY id`,
      );
    const after = [
      { id: tomorrow, kind: "short", repaid: 0, closed: false, cost: 0 },
      { id: monthly, kind: "other", repaid: 0, closed: false, cost: 0 },
      { id: four, kind: "short", repaid: 100_000, closed: true, cost: 0 },
      { id: two, kind: "short", repaid: 100_000, closed: true, cost: 0 },
    ];
    expect(await loans()).toEqual(after);
    const stats = { borrowed: 550_000, repaid: 200_000, serviceCost: 600, stillOpen: 350_000 };
    expect((await history()).stats).toEqual(stats);

    // Neither a second run nor the next full reclassify pays the old repayments onto the open loan.
    await migrate();
    await app.get(ReclassifyService).reclassifyPending();
    expect(await loans()).toEqual(after);
    expect((await history()).stats).toEqual(stats);
  });

  it("marks every old day-term repayment done, so one with no loan does not pay another loan later", async () => {
    const a = await account("white");
    const tomorrow = await loan(await typed(a, "Кредит До завтра на 9 днів", 50_000, "2026-11-10", "loan_in"), 50_000, "2026-11-10", "short");
    const four = await loan(await typed(a, "Кредит готівкою на 4 дні", 100_000, "2026-11-14", "loan_in", "10:05"), 100_000, "2026-11-14", "other");
    await typed(a, "Погашення Кредит готівкою на 2 дні", -100_300, "2026-11-12", "debt_payment");
    await typed(a, "Погашення Кредит готівкою на 4 дні", -100_300, "2026-11-14", "debt_payment", "19:01");
    await migrate();
    await app.get(ReclassifyService).reclassifyPending();
    expect(await ds.query(`SELECT id, repaid_amount::int AS repaid, repaid_at IS NOT NULL AS closed FROM loans ORDER BY id`)).toEqual([
      { id: tomorrow, repaid: 0, closed: false },
      { id: four, repaid: 100_000, closed: true },
    ]);
  });

  it("a part the owner repaid by hand, with no bank repayment, stays", async () => {
    const a = await account("white");
    const id = await loan(await typed(a, "Кредит готівкою на 4 дні", 100_000, "2026-11-14", "loan_in"), 100_000, "2026-11-14", "other");
    await api.post(`/plan/loans/${id}/repay`, { amount: 30_000, date: "2026-11-14" }).expect(201);
    await migrate();
    expect(await row(`SELECT kind, repaid_amount::int AS repaid, repaid_at IS NULL AS open FROM loans`)).toEqual({
      kind: "short", repaid: 30_000, open: true,
    });
  });

  it("a loan the owner closed that no bank repayment covers stays closed as he left it", async () => {
    const a = await account("white");
    const id = await loan(await typed(a, "Кредит готівкою на 4 дні", 100_000, "2026-11-14", "loan_in"), 100_000, "2026-11-14", "other");
    await api.post(`/plan/loans/${id}/repay`, { amount: 100_300, date: "2026-11-14" }).expect(201);
    await migrate();
    expect(await row(`SELECT kind, repaid_amount::int AS repaid, repaid_at IS NOT NULL AS closed, service_cost::int AS cost FROM loans`)).toEqual({
      kind: "short", repaid: 100_000, closed: true, cost: 300,
    });
  });
});

describe("loans", () => {
  it("a loan from a bank row cannot be deleted: the next sync would bring it back", async () => {
    const a = await account("black");
    const t = await tx(a, { amount: 300_000, description: "Кредит" });
    const id = await row(`INSERT INTO loans (amount, received_on, source_transaction_id, note, kind) VALUES (300000,'2026-11-02',$1,'loan_in','other') RETURNING id`, [t]);
    await api.del(`/plan/loans/${id.id as number}`).expect(409);
    expect(await ds.query("SELECT 1 FROM loans")).toHaveLength(1);
  });

  it("a manual loan creates a loan row flagged as a bad case", async () => {
    const r = await api.post("/plan/loans", { amount: 500_000, received_on: "2026-11-01", note: "manual" }).expect(201);
    expect(r.body).toMatchObject({ amount: 500_000, bad_case: true, repaid_at: null });
    expect(await ds.query("SELECT 1 FROM loans")).toHaveLength(1);
    const list = (await api.get("/plan/loans").expect(200)).body;
    expect(list[0].bad_case).toBe(true);
    const repaid = await api.patch(`/plan/loans/${r.body.id}`, { repaid_at: "2026-11-02T00:00:00Z" }).expect(200);
    expect(repaid.body.bad_case).toBe(false);
  });

  it("a loan_in transaction creates exactly one loan", async () => {
    const acc = await account("black");
    const t = await tx(acc, { amount: 300_000, description: "Кредит до завтра", date: "2026-11-02" });
    await reclassify([t]);
    await reclassify([t]);
    const loans = await ds.query("SELECT amount, received_on::text AS d, source_transaction_id FROM loans");
    expect(loans).toEqual([{ amount: "300000", d: "2026-11-02", source_transaction_id: t }]);
  });
});

describe("income events", () => {
  // A fixed day, not the real one (Б59): adding an income makes the events of the clock's month and the
  // next, and these tests name November and December 2026. With the real clock in another month the
  // income would bring that month's events too.
  beforeEach(() => {
    app.get(Clock).fixed = new Date("2026-11-02T10:00:00Z");
  });
  afterEach(() => {
    app.get(Clock).fixed = null;
  });
  const usdc = () =>
    api.post("/plan/expected-incomes", { source: "usdc", amount: 270_000, currency: "USD", window_start_day: 15, window_end_day: 25 });
  const fopIncome = () =>
    api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "USD", window_start_day: 15, window_end_day: 25 });

  it("generates current and next month once, with a movable date", async () => {
    await usdc();
    await fopIncome();
    const plan = app.get(PlanService);
    await plan.generateEvents("2026-11-02");
    await plan.generateEvents("2026-11-02");
    const events = (await api.get("/plan/incomes").expect(200)).body;
    expect(events.map((e: { period: string; expected_on: string }) => [e.period, e.expected_on])).toEqual([
      ["2026-11", "2026-11-25"], ["2026-11", "2026-11-25"], ["2026-12", "2026-12-25"], ["2026-12", "2026-12-25"],
    ]);
    const id = events[0].id as number;
    const r = await api.post(`/plan/incomes/${id}/date`, { date: "2026-11-19" }).expect(201);
    expect(r.body.expected_on).toBe("2026-11-19");
    await api.post(`/plan/incomes/${id}/date`, { date: "2026-11-31" }).expect(400);
    await api.post(`/plan/incomes/99999/date`, { date: "2026-11-19" }).expect(404);
  });

  it("confirming USDC adds to the Binance balance once", async () => {
    await usdc();
    await app.get(PlanService).generateEvents("2026-11-02");
    const ev = (await api.get("/plan/incomes")).body[0].id as number;
    const a = await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
    const b = await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
    expect(a.body.status).toBe("received");
    expect(b.body.status).toBe("received");
    const bal = await ds.query("SELECT name, amount::int AS amount, currency, counts_as_own FROM manual_balances");
    expect(bal).toEqual([{ name: "Binance", amount: 270_000, currency: "USD", counts_as_own: true }]);

    // next month's confirm adds to the same row
    const ev2 = (await api.get("/plan/incomes")).body[1].id as number;
    await api.post(`/plan/incomes/${ev2}/confirm`).expect(201);
    expect((await row("SELECT amount::int AS amount FROM manual_balances WHERE name='Binance'")).amount).toBe(540_000);
  });

  describe("confirming USDC with the amount that arrived (Б18)", () => {
    const event = async () => {
      await usdc(); // $2,700 expected
      await app.get(PlanService).generateEvents("2026-11-02");
      return (await api.get("/plan/incomes")).body[0].id as number;
    };
    const binance = async () => (await row("SELECT amount::int AS amount FROM manual_balances WHERE name='Binance'"))?.amount;
    const event_uah = async (ev: number) => (await row("SELECT status, amount_uah::int AS amount_uah FROM income_events WHERE id=$1", [ev]));

    it("adds the given amount to Binance, not the expected one, and records it in hryvnias at today's rate", async () => {
      await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', now(), 40)`);
      const ev = await event();
      const r = await api.post(`/plan/incomes/${ev}/confirm`, { amount: 260_000 }).expect(201);
      expect(r.body.status).toBe("received");
      expect(await binance()).toBe(260_000);
      expect(await event_uah(ev)).toEqual({ status: "received", amount_uah: 260_000 * 40 });
    });

    it("without a body still adds the expected amount (an older app)", async () => {
      await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', now(), 40)`);
      const ev = await event();
      await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
      expect(await binance()).toBe(270_000);
      expect(await event_uah(ev)).toEqual({ status: "received", amount_uah: 270_000 * 40 });
    });

    it("a second confirm, with or without another amount, changes nothing", async () => {
      const ev = await event();
      await api.post(`/plan/incomes/${ev}/confirm`, { amount: 260_000 }).expect(201);
      await api.post(`/plan/incomes/${ev}/confirm`, { amount: 100_000 }).expect(201);
      await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
      expect(await binance()).toBe(260_000);
    });

    it("refuses a zero, negative, fractional, huge or non-numeric amount with 400 and touches nothing", async () => {
      const ev = await event();
      for (const amount of [0, -1, 12.5, "2600", 100_000_000_001, null]) {
        await api.post(`/plan/incomes/${ev}/confirm`, { amount }).expect(400);
      }
      await api.post(`/plan/incomes/${ev}/confirm`, { amount: 260_000, extra: 1 }).expect(400);
      expect(await binance()).toBeUndefined();
      expect((await event_uah(ev)).status).toBe("expected");
    });
  });

  describe("a fop income of any size marks its month's event received (Б33)", () => {
    const uahFop = () =>
      api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 });
    const event = async (period: string) =>
      (await row(
        `SELECT e.status, e.amount_uah::int AS amount_uah, e.received_at, e.matched_transaction_id AS tx
           FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='fop' AND e.period=$1`,
        [period],
      )) as { status: string; amount_uah: number | null; received_at: Date | null; tx: number | null };

    it("₴2,000 against an expected ₴5,000 marks November received; next month stays expected", async () => {
      await uahFop();
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      const t = await tx(fop, { amount: 200_000, description: "From client", date: "2026-11-10" });
      await reclassify([t]);
      expect(await event("2026-11")).toEqual({ status: "received", amount_uah: 200_000, received_at: new Date("2026-11-10T10:00:00Z"), tx: t });
      expect((await event("2026-12")).status).toBe("expected");
    });

    it("a later income in the month raises the amount and keeps the first arrival's time and row", async () => {
      await uahFop();
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      const first = await tx(fop, { amount: 200_000, description: "From client", date: "2026-11-10" });
      await reclassify([first]);
      const second = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-17" });
      await reclassify([second]);
      await reclassify([second]);
      expect(await event("2026-11")).toEqual({ status: "received", amount_uah: 500_000, received_at: new Date("2026-11-10T10:00:00Z"), tx: first });
    });

    it("a foreign-currency fop income counts once it has a hryvnia amount, with no rate needed; without one it waits", async () => {
      await fopIncome(); // $5,000
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop", "USD");
      const unknown = await tx(fop, { amount: 25_000, description: "From client", date: "2026-11-10", amountUah: null });
      await reclassify([unknown]);
      expect((await event("2026-11")).status).toBe("expected");
      const known = await tx(fop, { amount: 25_000, description: "From client", date: "2026-11-12", amountUah: 1_000_000 });
      await reclassify([known]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 1_000_000, tx: known });
    });

    it("a refund to the fop account (Б5) does not mark it", async () => {
      await uahFop();
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      const cancel = await tx(fop, { amount: 9_000, description: "Скасування. Some Shop", mcc: 4829, date: "2026-11-10" });
      const back = await tx(fop, { amount: 52_950, description: "Повернення платежу skay.ua", mcc: 4829, date: "2026-11-11" });
      await reclassify([cancel, back]);
      expect(await ds.query(`SELECT type FROM transactions ORDER BY id`)).toEqual([{ type: "spend" }, { type: "spend" }]);
      expect((await event("2026-11")).status).toBe("expected");
      await app.get(PlanService).hourlyJob();
      expect((await event("2026-11")).status).toBe("expected");
    });

    it("an event left expected by the old half rule is marked by the hourly job, once, from the month's first income", async () => {
      await uahFop();
      await usdc();
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      // Typed before the fix: the half rule left the event expected.
      const first = await tx(fop, { amount: 100_000, description: "From client", date: "2026-11-05" });
      await tx(fop, { amount: 100_000, description: "From client", date: "2026-11-09" });
      await ds.query(`UPDATE transactions SET type='income', category='income'`);
      expect((await event("2026-11")).status).toBe("expected");

      await app.get(PlanService).hourlyJob();
      const marked = await event("2026-11");
      expect(marked).toEqual({ status: "received", amount_uah: 200_000, received_at: new Date("2026-11-05T10:00:00Z"), tx: first });
      await app.get(PlanService).hourlyJob();
      expect(await event("2026-11")).toEqual(marked);
      // Next month has no income yet, and USDC keeps its own path.
      expect((await event("2026-12")).status).toBe("expected");
      expect(await ds.query(`SELECT e.status FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='usdc'`)).toEqual([
        { status: "expected" }, { status: "expected" },
      ]);
    });

    it("leaves a USDC event alone when fop income arrives", async () => {
      await uahFop();
      await usdc();
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      await reclassify([await tx(fop, { amount: 200_000, description: "From client", date: "2026-11-10" })]);
      expect((await event("2026-11")).status).toBe("received");
      expect(
        await ds.query(`SELECT e.status FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='usdc' AND e.period='2026-11'`),
      ).toEqual([{ status: "expected" }]);
    });
  });

  describe("last month's fop income that arrives early next month is last month's (Б46)", () => {
    /** ₴5,000 expected in a window of the given days; October's and November's events, both still expected. */
    const setup = async (start: number, end: number) => {
      await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: start, window_end_day: end }).expect(201);
      await app.get(PlanService).generateEvents("2026-10-20");
      await app.get(PlanService).generateEvents("2026-11-02");
      return account("fop");
    };
    const event = async (period: string) =>
      (await row(
        `SELECT e.status, e.expected_on::text AS on, e.amount_uah::int AS amount_uah, e.received_at, e.matched_transaction_id AS tx
           FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='fop' AND e.period=$1`,
        [period],
      )) as { status: string; on: string; amount_uah: number | null; received_at: Date | null; tx: number | null };
    const expected = (on: string) => ({ status: "expected", on, amount_uah: null, received_at: null, tx: null });

    it("money on 2 November before the 25–28 window receives October; November waits for its own, which then receives it", async () => {
      const fop = await setup(25, 28);
      const late = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await reclassify([late]);
      expect(await event("2026-10")).toEqual({
        status: "received", on: "2026-10-28", amount_uah: 300_000, received_at: new Date("2026-11-02T10:00:00Z"), tx: late,
      });
      expect(await event("2026-11")).toEqual(expected("2026-11-28"));

      // The rest of October's money, still before November's window, adds to October.
      const rest = await tx(fop, { amount: 200_000, description: "From client", date: "2026-11-04" });
      await reclassify([rest]);
      await reclassify([rest]);
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 500_000, received_at: new Date("2026-11-02T10:00:00Z"), tx: late });
      expect(await event("2026-11")).toEqual(expected("2026-11-28"));

      // November's own money, in its window: November is received with only its own sum.
      const own = await tx(fop, { amount: 450_000, description: "From client", date: "2026-11-26" });
      await reclassify([own]);
      expect(await event("2026-11")).toEqual({
        status: "received", on: "2026-11-28", amount_uah: 450_000, received_at: new Date("2026-11-26T10:00:00Z"), tx: own,
      });
      expect(await event("2026-10")).toMatchObject({ amount_uah: 500_000, tx: late });
      expect((await event("2026-12")).status).toBe("expected");

      await app.get(PlanService).hourlyJob();
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 500_000, tx: late });
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 450_000, tx: own });
    });

    it("a window that starts on the 1st changes nothing: the money is November's and October stays as it was", async () => {
      const fop = await setup(1, 28);
      const t = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await reclassify([t]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, tx: t });
      expect(await event("2026-10")).toEqual(expected("2026-10-28"));
    });

    it("an October confirmed by hand leaves early November money to November", async () => {
      const fop = await setup(25, 28);
      const october = (await row(`SELECT id FROM income_events WHERE period='2026-10'`)).id as number;
      await api.post(`/plan/incomes/${october}/confirm`).expect(201);
      const t = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await reclassify([t]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, tx: t });
      expect(await event("2026-10")).toMatchObject({ status: "received", tx: null });
    });

    it("October paid on its own in October leaves early November money to November", async () => {
      const fop = await setup(25, 28);
      const oct = await tx(fop, { amount: 500_000, description: "From client", date: "2026-10-27" });
      await reclassify([oct]);
      const t = await tx(fop, { amount: 100_000, description: "From client", date: "2026-11-02" });
      await reclassify([t]);
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 500_000, tx: oct });
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 100_000, tx: t });
    });

    it("the hourly job gives October the early November money typed before the fix and leaves November waiting", async () => {
      const fop = await setup(25, 28);
      const first = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await tx(fop, { amount: 200_000, description: "From client", date: "2026-11-04" });
      await ds.query(`UPDATE transactions SET type='income', category='income'`);
      await app.get(PlanService).hourlyJob();
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 500_000, received_at: new Date("2026-11-02T10:00:00Z"), tx: first });
      expect(await event("2026-11")).toEqual(expected("2026-11-28"));
    });

    it("the hourly job repairs November received by October's late money under the old rule: October takes it, November waits again", async () => {
      const fop = await setup(25, 28);
      const late = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await ds.query(`UPDATE transactions SET type='income', category='income'`);
      // What the calendar-month rule left: November received by the 2 November row, October waiting with a past date.
      await ds.query(
        `UPDATE income_events SET status='received', received_at='2026-11-02T10:00:00Z', amount_uah=300000, matched_transaction_id=$1 WHERE period='2026-11'`,
        [late],
      );

      await app.get(PlanService).hourlyJob();
      expect(await event("2026-10")).toEqual({
        status: "received", on: "2026-10-28", amount_uah: 300_000, received_at: new Date("2026-11-02T10:00:00Z"), tx: late,
      });
      expect(await event("2026-11")).toEqual(expected("2026-11-28"));
      expect((await row(`SELECT date_set_by_hand FROM income_events WHERE period='2026-11'`)).date_set_by_hand).toBe(false);

      // Again: nothing moves.
      await app.get(PlanService).hourlyJob();
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 300_000, tx: late });
      expect(await event("2026-11")).toEqual(expected("2026-11-28"));

      // November's own money still receives November.
      const own = await tx(fop, { amount: 450_000, description: "From client", date: "2026-11-26" });
      await reclassify([own]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 450_000, tx: own });
    });

    it("the repair leaves alone a November that has income of its own, or one confirmed by hand", async () => {
      const fop = await setup(25, 28);
      const late = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      const own = await tx(fop, { amount: 450_000, description: "From client", date: "2026-11-26" });
      await ds.query(`UPDATE transactions SET type='income', category='income'`);
      await ds.query(
        `UPDATE income_events SET status='received', received_at='2026-11-02T10:00:00Z', amount_uah=750000, matched_transaction_id=$1 WHERE period='2026-11'`,
        [late],
      );
      await app.get(PlanService).hourlyJob();
      expect(await event("2026-11")).toMatchObject({ status: "received", tx: late });
      expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 300_000, tx: late });
      expect((await event("2026-11")).tx).not.toBe(own);
    });

    it("the repair never touches a November confirmed by hand", async () => {
      const fop = await setup(25, 28);
      await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-02" });
      await ds.query(`UPDATE transactions SET type='income', category='income'`);
      await ds.query(`UPDATE income_events SET status='received', received_at='2026-11-02T10:00:00Z', amount_uah=500000 WHERE period='2026-11'`);
      await app.get(PlanService).hourlyJob();
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 500_000, tx: null });
      expect((await event("2026-10")).status).toBe("received");
    });
  });

  describe("a transfer to oneself that received the fop income gives it back when it stops being income (Б49)", () => {
    /** The server after Б38: it knows the owner's name, so the same row is a transfer between own accounts. */
    let after: INestApplication;
    beforeAll(async () => {
      after = await createTestApp(dbUrl, { config: { OWNER_NAMES: ["Test Owner"] } });
    });
    afterAll(async () => {
      await after.close();
    });
    // These run on the real clock: `after` is a second server with a clock of its own, and the tests
    // plant and re-read the real day's snapshot through both servers. Their events are picked by period,
    // so the real month's extra events do not reach any check.
    beforeEach(() => {
      app.get(Clock).fixed = null;
    });
    const event = async (period: string) =>
      (await row(
        `SELECT e.status, e.expected_on::text AS on, e.date_set_by_hand AS hand, e.amount_uah::int AS amount_uah, e.received_at,
                e.matched_transaction_id AS tx
           FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='fop' AND e.period=$1`,
        [period],
      )) as { status: string; on: string; hand: boolean; amount_uah: number | null; received_at: Date | null; tx: number | null };
    const expectedNovember = { status: "expected", on: "2026-11-25", hand: false, amount_uah: null, received_at: null, tx: null };
    /** November's fop event received, before Б38, by ₴5,000 the owner sent himself on 10 November. */
    const setup = async () => {
      await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      const self = await tx(fop, { amount: 500_000, description: "Переказ коштів", mcc: 4829, date: "2026-11-10" });
      await ds.query(`UPDATE transactions SET counter_name='Test Owner' WHERE id=$1`, [self]);
      await reclassify([self]); // the server before Б38 does not know the name: income
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 500_000, tx: self });
      return { fop, self };
    };
    const type = async (id: number) => (await row(`SELECT type FROM transactions WHERE id=$1`, [id])).type as string;

    it("the reclassify after the deploy makes it own_transfer, November waits again and the day is fixed afresh", async () => {
      const { self } = await setup();
      const date = kyivDate(new Date());
      await plantSnapshot(date);
      await after.get(ReclassifyService).reclassifyPending();
      expect(await type(self)).toBe("own_transfer");
      expect(await event("2026-11")).toEqual(expectedNovember);
      await fixedAfresh(date);
      // Nothing moves on the next pass or the hourly job.
      await after.get(ReclassifyService).reclassifyPending();
      await after.get(PlanService).hourlyJob();
      expect(await event("2026-11")).toEqual(expectedNovember);
    });

    it("with real income in November too, November stays received by the real row with its own sum", async () => {
      const { fop, self } = await setup();
      const real = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-20" });
      await reclassify([real]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 800_000, tx: self });
      await after.get(ReclassifyService).reclassifyPending();
      expect(await event("2026-11")).toEqual({
        status: "received", on: "2026-11-25", hand: false, amount_uah: 300_000, received_at: new Date("2026-11-20T10:00:00Z"), tx: real,
      });
    });

    it("a later transfer to oneself counted in the sum leaves the first row and takes only its own money back", async () => {
      await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
      await app.get(PlanService).generateEvents("2026-11-02");
      const fop = await account("fop");
      const real = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-05" });
      const self = await tx(fop, { amount: 500_000, description: "Переказ коштів", mcc: 4829, date: "2026-11-10" });
      await ds.query(`UPDATE transactions SET counter_name='Test Owner' WHERE id=$1`, [self]);
      await reclassify([real, self]);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 800_000, tx: real });
      await after.get(ReclassifyService).reclassifyPending();
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, received_at: new Date("2026-11-05T10:00:00Z"), tx: real });
    });

    it("the same when the owner retypes it by hand", async () => {
      const { self } = await setup();
      const date = kyivDate(new Date());
      await plantSnapshot(date);
      await api.patch(`/transactions/${self}`, { type: "own_transfer" }).expect(200);
      expect(await event("2026-11")).toEqual(expectedNovember);
      await fixedAfresh(date);
    });

    it("by hand with real income in November, November is received by the real row", async () => {
      const { fop, self } = await setup();
      const real = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-20" });
      await reclassify([real]);
      await api.patch(`/transactions/${self}`, { type: "own_transfer" }).expect(200);
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, tx: real });
    });

    describe("when the same pass opens another month (Б53)", () => {
      /** October received by ₴5,000 the owner sent himself on 20 October, November by ₴3,000 of income on 5 November. */
      const twoMonths = async () => {
        await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
        await app.get(PlanService).generateEvents("2026-10-16");
        await app.get(PlanService).generateEvents("2026-11-02");
        const fop = await account("fop");
        const self = await tx(fop, { amount: 500_000, description: "Переказ коштів", mcc: 4829, date: "2026-10-20" });
        await ds.query(`UPDATE transactions SET counter_name='Test Owner' WHERE id=$1`, [self]);
        await reclassify([self]);
        const real = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-05" });
        await reclassify([real]);
        expect(await event("2026-10")).toMatchObject({ status: "received", amount_uah: 500_000, tx: self });
        expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, tx: real });
        return { self, real };
      };
      const shifted = async (real: number) => {
        expect(await event("2026-10")).toMatchObject({
          status: "received", amount_uah: 300_000, received_at: new Date("2026-11-05T10:00:00Z"), tx: real,
        });
        expect(await event("2026-11")).toEqual(expectedNovember);
      };

      it("the reclassify gives October the November income, November waits again and the day is fixed afresh", async () => {
        const { self, real } = await twoMonths();
        const date = kyivDate(new Date());
        await plantSnapshot(date);
        await after.get(ReclassifyService).reclassifyPending();
        expect(await type(self)).toBe("own_transfer");
        await shifted(real);
        await fixedAfresh(date);
      });

      it("the same when the owner retypes it by hand", async () => {
        const { self, real } = await twoMonths();
        const date = kyivDate(new Date());
        await plantSnapshot(date);
        await api.patch(`/transactions/${self}`, { type: "own_transfer" }).expect(200);
        await shifted(real);
        await fixedAfresh(date);
      });

      it("a retype that leaves every event as received as it was does not fix the day afresh", async () => {
        await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201);
        await app.get(PlanService).generateEvents("2026-11-02");
        const fop = await account("fop");
        const real = await tx(fop, { amount: 300_000, description: "From client", date: "2026-11-16" });
        const self = await tx(fop, { amount: 500_000, description: "Переказ коштів", mcc: 4829, date: "2026-11-17" });
        await ds.query(`UPDATE transactions SET counter_name='Test Owner' WHERE id=$1`, [self]);
        await reclassify([real, self]);
        expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 800_000, tx: real });
        const date = kyivDate(new Date());
        await plantSnapshot(date);
        await api.patch(`/transactions/${self}`, { type: "own_transfer" }).expect(200);
        expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 300_000, tx: real });
        expect(await ds.query(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date=$1`, [date])).toEqual([{ l: 1 }]);
      });
    });

    it("leaves alone a November confirmed by hand and the USDC events", async () => {
      await usdc();
      const { self } = await setup();
      await ds.query(`UPDATE income_events SET matched_transaction_id=NULL WHERE period='2026-11'`);
      const usdcBefore = await ds.query(`SELECT e.* FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='usdc' ORDER BY e.id`);
      await after.get(ReclassifyService).reclassifyPending();
      expect(await type(self)).toBe("own_transfer");
      expect(await event("2026-11")).toMatchObject({ status: "received", amount_uah: 500_000, tx: null });
      expect(await ds.query(`SELECT e.* FROM income_events e JOIN expected_incomes x ON x.id = e.expected_income_id WHERE x.source='usdc' ORDER BY e.id`)).toEqual(usdcBefore);
    });
  });

  it("matching a cash_in to a USDC event lowers Binance, retypes the row and is idempotent", async () => {
    await usdc();
    await app.get(PlanService).generateEvents("2026-11-02");
    const ev = (await api.get("/plan/incomes")).body[0].id as number;
    await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', now(), 40)`);
    const card = await account("black");
    const t = await tx(card, { amount: 4_000_000, description: "Термінал City24", mcc: 4829, date: "2026-11-20" });
    await reclassify([t]);
    expect((await row("SELECT type FROM transactions WHERE id=$1", [t])).type).toBe("cash_in");

    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: t }).expect(201);
    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: t }).expect(201);
    expect((await row("SELECT amount::int AS amount FROM manual_balances WHERE name='Binance'")).amount).toBe(170_000);
    expect(await row("SELECT type, type_source FROM transactions WHERE id=$1", [t])).toEqual({
      type: "own_transfer", type_source: "owner",
    });
    await reclassify([t]);
    expect((await row("SELECT type FROM transactions WHERE id=$1", [t])).type).toBe("own_transfer");
    expect(await ds.query("SELECT 1 FROM transactions WHERE type='income'")).toHaveLength(0);

    // Withdrawing in parts: each row lowers the balance by its own amount, once.
    const part = await tx(card, { amount: 400_000, description: "Термінал City24", mcc: 4829 });
    await reclassify([part]);
    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: part }).expect(201);
    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: part }).expect(201);
    expect((await row("SELECT amount::int AS amount FROM manual_balances WHERE name='Binance'")).amount).toBe(160_000);
    expect((await row("SELECT type, usdc_checked FROM transactions WHERE id=$1", [part]))).toEqual({ type: "own_transfer", usdc_checked: true });
    expect((await row("SELECT matched_transaction_id AS m FROM income_events WHERE id=$1", [ev])).m).toBe(t);

    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: 99999 }).expect(404);
    // A row matched to one event cannot be used again for another.
    const nextEvent = (await api.get("/plan/incomes")).body[1].id as number;
    await api.post(`/plan/incomes/${nextEvent}/match-transaction`, { transactionId: t }).expect(409);
  });

  it("never takes the Binance balance below zero", async () => {
    await usdc();
    await app.get(PlanService).generateEvents("2026-11-02");
    const ev = (await api.get("/plan/incomes")).body[0].id as number;
    await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
    await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', now(), 40)`);
    const t = await tx(await account("black"), { amount: 99_000_000, description: "Термінал City24", mcc: 4829 });
    await reclassify([t]);
    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: t }).expect(201);
    expect((await row("SELECT amount::int AS amount FROM manual_balances WHERE name='Binance'")).amount).toBe(0);
  });

  it("marks a row as not from Binance, and answers 404 for an unknown row", async () => {
    const t = await tx(await account("black"), { amount: 100_000, description: "x" });
    await api.post(`/plan/transactions/${t}/not-usdc`).expect(201);
    await api.post(`/plan/transactions/${t}/not-usdc`).expect(201);
    expect((await row("SELECT usdc_checked FROM transactions WHERE id=$1", [t])).usdc_checked).toBe(true);
    await api.post("/plan/transactions/99999/not-usdc").expect(404);
    await request(http()).post(`/plan/transactions/${t}/not-usdc`).expect(401);
  });

  it("refuses to match an outgoing transaction", async () => {
    await usdc();
    await app.get(PlanService).generateEvents("2026-11-02");
    const ev = (await api.get("/plan/incomes")).body[0].id as number;
    const card = await account("black");
    const t = await tx(card, { amount: -100_000, description: "Coffee", mcc: 5814 });
    await api.post(`/plan/incomes/${ev}/match-transaction`, { transactionId: t }).expect(422);
  });
});

describe("manual mark-paid", () => {
  it("marks a payment paid by hand, idempotently", async () => {
    const id = (
      await api.post("/plan/payments", { kind: "tax", name: "ESV", amount: 570_702, currency: "UAH", due_on: "2026-11-20" })
    ).body.id as number;
    const a = await api.post(`/plan/payments/${id}/mark-paid`).expect(201);
    expect(a.body.paid_at).not.toBeNull();
    const b = await api.post(`/plan/payments/${id}/mark-paid`).expect(201);
    expect(b.body.paid_at).toBe(a.body.paid_at);
    await api.post(`/plan/payments/9999/mark-paid`).expect(404);
  });
});

describe("recurring payments", () => {
  const rent = { name: "Rent", amount: 1_700_000, currency: "UAH", day_of_month: 31 };

  // A series starts on the day it is set up (Б29). The runs below are for January 2027 and later, so
  // with the real clock they would create nothing once the real day passed them (Б58).
  beforeEach(() => {
    app.get(Clock).fixed = new Date("2026-11-16T10:00:00Z");
  });
  afterEach(() => {
    app.get(Clock).fixed = null;
  });

  it("has CRUD", async () => {
    const c = await api.post("/plan/recurring", rent).expect(201);
    expect(c.body).toMatchObject({ name: "Rent", active: true, match_hint: null, kind: "obligation" });
    await api.patch(`/plan/recurring/${c.body.id}`, { active: false }).expect(200);
    expect((await api.get("/plan/recurring")).body[0].active).toBe(false);
    await api.post("/plan/recurring", { ...rent, day_of_month: 32 }).expect(400);
    await api.del(`/plan/recurring/${c.body.id}`).expect(200);
    await api.patch(`/plan/recurring/${c.body.id}`, { active: true }).expect(404);
  });

  it("creates this and next month's payment each run, once, across months and February", async () => {
    const id = (await api.post("/plan/recurring", { ...rent, match_hint: "rent" }).expect(201)).body.id as number;
    await ds.query(`DELETE FROM scheduled_payments`); // the rows for the clock's date, made on creation
    const plan = app.get(PlanService);
    const dues = async () =>
      (await ds.query(`SELECT due_on::text AS d FROM scheduled_payments WHERE recurring_id=$1 ORDER BY due_on`, [id])).map(
        (r: { d: string }) => r.d,
      );
    expect(await plan.generateRecurring("2027-01-15")).toBe(2);
    expect(await plan.generateRecurring("2027-01-20")).toBe(0);
    expect(await dues()).toEqual(["2027-01-31", "2027-02-28"]);
    await plan.generateRecurring("2027-02-10");
    await plan.generateRecurring("2027-03-01");
    await plan.generateRecurring("2028-01-30");
    await plan.generateRecurring("2028-02-01");
    expect(await dues()).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2028-01-31", "2028-02-29", "2028-03-31"]);
    const p = (await ds.query(`SELECT name, amount::int AS amount, kind, match_hint FROM scheduled_payments LIMIT 1`))[0];
    expect(p).toEqual({ name: "Rent", amount: 1_700_000, kind: "obligation", match_hint: "rent" });
  });

  it("does not create a current-month payment whose day is already past when the series is first created", async () => {
    const id = (await api.post("/plan/recurring", { ...rent, day_of_month: 10 }).expect(201)).body.id as number;
    await ds.query(`DELETE FROM scheduled_payments`); // the rows for the clock's date, made on creation
    const plan = app.get(PlanService);
    const dues = async () =>
      (await ds.query(`SELECT due_on::text AS d FROM scheduled_payments WHERE recurring_id=$1 ORDER BY due_on`, [id])).map(
        (r: { d: string }) => r.d,
      );
    expect(await plan.generateRecurring("2027-01-15")).toBe(1);
    expect(await dues()).toEqual(["2027-02-10"]);
    // later runs are unaffected: next month's row appears as usual
    await plan.generateRecurring("2027-02-01");
    expect(await dues()).toEqual(["2027-02-10", "2027-03-10"]);
  });

  it("skips inactive series", async () => {
    await api.post("/plan/recurring", { ...rent, active: false }).expect(201);
    expect(await app.get(PlanService).generateRecurring("2027-01-15")).toBe(0);
  });

  describe("set up on 16 November (Б29)", () => {
    const now = "2026-11-16";
    const dues = async (id: number) =>
      (await ds.query(`SELECT due_on::text AS d FROM scheduled_payments WHERE recurring_id=$1 ORDER BY due_on`, [id])).map(
        (r: { d: string }) => r.d,
      );
    const create = async (day: number) => (await api.post("/plan/recurring", { ...rent, day_of_month: day }).expect(201)).body.id as number;

    beforeEach(async () => {
      app.get(Clock).fixed = new Date(`${now}T10:00:00Z`);
      await ds.query(`DELETE FROM daily_snapshots`);
    });
    afterEach(() => {
      app.get(Clock).fixed = null;
    });

    it("a day already past this month starts next month, and no later run brings it back as overdue", async () => {
      const id = await create(10);
      expect((await api.get("/plan/recurring")).body[0]).toMatchObject({ id, starts_on: now });
      expect(await dues(id)).toEqual(["2026-12-10"]);
      const plan = app.get(PlanService);
      expect(await plan.generateRecurring()).toBe(0); // the hourly job
      await create(28); // another series: generation runs again for every series
      expect(await dues(id)).toEqual(["2026-12-10"]);
      await plan.generateRecurring("2026-12-01");
      expect(await dues(id)).toEqual(["2026-12-10", "2027-01-10"]);
    });

    it("a day still ahead this month is due this month", async () => {
      const id = await create(20);
      await app.get(PlanService).generateRecurring();
      expect(await dues(id)).toEqual(["2026-11-20", "2026-12-20"]);
    });

    it("a deleted month stays deleted at later runs, and the day is fixed afresh", async () => {
      const id = await create(20);
      const dec = (await ds.query(`SELECT id FROM scheduled_payments WHERE recurring_id=$1 AND due_on='2026-12-20'`, [id]))[0].id as number;
      await plantSnapshot(now);
      await api.del(`/plan/payments/${dec}`).expect(200);
      await fixedAfresh(now);
      const plan = app.get(PlanService);
      expect(await plan.generateRecurring()).toBe(0);
      await create(5);
      await plan.generateRecurring("2026-12-21");
      expect(await dues(id)).toEqual(["2026-11-20", "2027-01-20"]);
      await api.del(`/plan/payments/${dec}`).expect(404);
    });

    it("a series left with no rows by a deleted month does not make the hourly job refix the day", async () => {
      const id = await create(10);
      const [{ id: only }] = await ds.query(`SELECT id FROM scheduled_payments WHERE recurring_id=$1`, [id]);
      await api.del(`/plan/payments/${only}`).expect(200);
      await plantSnapshot(now);
      await app.get(PlanService).hourlyJob();
      expect(await ds.query(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date=$1`, [now])).toEqual([{ l: 1 }]);
      expect(await dues(id)).toEqual([]);
    });

    it("a seeded series getting its first rows at the hourly job refixes the day once", async () => {
      await ds.query(
        `INSERT INTO recurring_payments (name, amount, currency, day_of_month, starts_on) VALUES ('Rent', 1700000, 'UAH', 20, $1)`,
        [now],
      );
      await plantSnapshot(now);
      await app.get(PlanService).hourlyJob();
      await fixedAfresh(now);
      await plantSnapshot(now);
      await app.get(PlanService).hourlyJob();
      expect(await ds.query(`SELECT daily_limit::int AS l FROM daily_snapshots WHERE local_date=$1`, [now])).toEqual([{ l: 1 }]);
    });

    it("a payment of no series leaves nothing behind when deleted", async () => {
      const p = (await api.post("/plan/payments", { kind: "obligation", name: "x", amount: 1000, currency: "UAH", due_on: "2026-12-01" }).expect(201)).body.id;
      await api.del(`/plan/payments/${p}`).expect(200);
      expect(await ds.query(`SELECT * FROM recurring_skips`)).toEqual([]);
    });

    it("deleting the series takes its skipped months with it", async () => {
      const id = await create(20);
      const dec = (await ds.query(`SELECT id FROM scheduled_payments WHERE recurring_id=$1 AND due_on='2026-12-20'`, [id]))[0].id as number;
      await api.del(`/plan/payments/${dec}`).expect(200);
      expect(await ds.query(`SELECT recurring_id, due_on::text AS d FROM recurring_skips`)).toEqual([{ recurring_id: id, d: "2026-12-20" }]);
      await api.del(`/plan/recurring/${id}`).expect(200);
      expect(await ds.query(`SELECT * FROM recurring_skips`)).toEqual([]);
      expect(await ds.query(`SELECT * FROM scheduled_payments`)).toEqual([]);
    });
  });
});

describe("goals", () => {
  it("creates, lists in order, updates and deletes", async () => {
    const b = (await api.post("/plan/goals", { name: "Машина", target_cents: 1_000_000, sort: 2 }).expect(201)).body;
    expect(b).toMatchObject({ name: "Машина", target_cents: 1_000_000, saved_cents: 0, sort: 2 });
    const a = (await api.post("/plan/goals", { name: "Подушка", target_cents: 500_000, saved_cents: 50_000, sort: 1 }).expect(201)).body;

    const list = (await api.get("/plan/goals").expect(200)).body as { id: number }[];
    expect(list.map((g) => g.id)).toEqual([a.id, b.id]);

    const patched = (await api.patch(`/plan/goals/${b.id}`, { saved_cents: 25_000 }).expect(200)).body;
    expect(patched).toMatchObject({ saved_cents: 25_000, target_cents: 1_000_000 });

    await api.del(`/plan/goals/${a.id}`).expect(200);
    expect((await api.get("/plan/goals").expect(200)).body).toHaveLength(1);
  });

  it("rejects bad input and unknown ids", async () => {
    await api.post("/plan/goals", { name: "", target_cents: 100 }).expect(400);
    await api.post("/plan/goals", { name: "x", target_cents: 0 }).expect(400);
    await api.post("/plan/goals", { name: "x", target_cents: 100, saved_cents: -1 }).expect(400);
    await api.post("/plan/goals", { name: "x", target_cents: 100, extra: 1 }).expect(400);
    await api.patch("/plan/goals/999", { saved_cents: 1 }).expect(404);
    await api.del("/plan/goals/999").expect(404);
  });

  describe("a goal kept in a place (ЯМ5)", () => {
    const jar = async (balance: number, currency = "UAH") => {
      const id = await account("jar", currency);
      await ds.query(`UPDATE accounts SET balance=$2, title='Отпуск' WHERE id=$1`, [id, balance]);
      return id;
    };
    const binance = async (amount: number) =>
      (await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', $1, 'USD') RETURNING id`, [amount]))[0].id as number;

    it("an existing goal stays in dollars, without a place, with what was entered by hand", async () => {
      const g = (await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, saved_cents: 30_000 }).expect(201)).body;
      expect(g).toEqual({ id: g.id, name: "Машина", target_cents: 500_000, saved_cents: 30_000, sort: 0, currency: "USD", place: null });
      expect((await api.get("/plan/goals").expect(200)).body).toEqual([g]);
    });

    it("saved is the place's balance, in the place's currency, named as «Отложено» names it", async () => {
      const b = await binance(120_000);
      const g = (await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, place: { source: "manual", id: b } }).expect(201)).body;
      expect(g).toEqual({
        id: g.id, name: "Машина", target_cents: 500_000, saved_cents: 120_000, sort: 0, currency: "USD",
        place: { source: "manual", id: b, name: "Binance" },
      });
      const j = await jar(4_000_000);
      const trip = (await api.post("/plan/goals", { name: "Отпуск", target_cents: 5_000_000, place: { source: "account", id: j } }).expect(201)).body;
      expect(trip).toMatchObject({ saved_cents: 4_000_000, currency: "UAH", place: { source: "account", id: j, name: "Отпуск" } });

      // The balance moves, the goal follows; nothing entered by hand counts.
      await ds.query(`UPDATE manual_balances SET amount=150000 WHERE id=$1`, [b]);
      await ds.query(`UPDATE accounts SET balance=4500000 WHERE id=$1`, [j]);
      const list = (await api.get("/plan/goals").expect(200)).body as { saved_cents: number }[];
      expect(list.map((x) => x.saved_cents)).toEqual([150_000, 4_500_000]);
      // An older app edits «Накоплено, $» on a goal in a place: nothing is stored, the place's money is what counts.
      await api.patch(`/plan/goals/${g.id}`, { saved_cents: 1 }).expect(200);
      await api.patch(`/plan/goals/${trip.id}`, { saved_cents: 2 }).expect(200);
      expect((await api.get("/plan/goals").expect(200)).body.map((x: { saved_cents: number }) => x.saved_cents)).toEqual([150_000, 4_500_000]);
      expect(await ds.query(`SELECT saved_cents::int AS s FROM goals ORDER BY id`)).toEqual([{ s: 0 }, { s: 0 }]);
    });

    it("an old goal gets a place: its progress becomes the place's; a place in another currency needs a new target", async () => {
      const g = (await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, saved_cents: 30_000 }).expect(201)).body;
      const j = await jar(4_000_000);
      await api.patch(`/plan/goals/${g.id}`, { place: { source: "account", id: j } }).expect(400);
      expect((await api.get("/plan/goals").expect(200)).body[0]).toMatchObject({ currency: "USD", place: null, saved_cents: 30_000 });

      const moved = (await api.patch(`/plan/goals/${g.id}`, { place: { source: "account", id: j }, target_cents: 20_000_000 }).expect(200)).body;
      expect(moved).toMatchObject({ target_cents: 20_000_000, currency: "UAH", saved_cents: 4_000_000, place: { source: "account", id: j } });

      // Without a place again: the currency stays. The $300 entered by hand were dollars and are not read as ₴300:
      // moving to another currency started the hand amount afresh.
      const off = (await api.patch(`/plan/goals/${g.id}`, { place: null }).expect(200)).body;
      expect(off).toMatchObject({ target_cents: 20_000_000, currency: "UAH", saved_cents: 0, place: null });
      // A hand amount sent with leaving the place is stored, in the goal's currency.
      await api.patch(`/plan/goals/${g.id}`, { place: { source: "account", id: j } }).expect(200);
      const back = await api.patch(`/plan/goals/${g.id}`, { place: null, saved_cents: 100_000 }).expect(200);
      expect(back.body).toMatchObject({ currency: "UAH", saved_cents: 100_000, place: null });
    });

    it("a place that is gone leaves the goal without a place, with what was entered by hand", async () => {
      const b = await binance(120_000);
      // Created in a place, a goal keeps nothing by hand: a hand amount sent with it is not stored.
      const g = (await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, saved_cents: 10_000, place: { source: "manual", id: b } }).expect(201)).body;
      expect(g.saved_cents).toBe(120_000);
      await api.del(`/plan/manual-balances/${b}`).expect(200);
      expect((await api.get("/plan/goals").expect(200)).body).toEqual([
        { id: g.id, name: "Машина", target_cents: 500_000, saved_cents: 0, sort: 0, currency: "USD", place: null },
      ]);
      // A place now in another currency than the goal is shown as no place, and a hand edit is stored, as shown.
      const b3 = await binance(80_000);
      const eur = (await api.post("/plan/goals", { name: "Ноутбук", target_cents: 200_000, place: { source: "manual", id: b3 } }).expect(201)).body;
      await api.patch(`/plan/manual-balances/${b3}`, { currency: "EUR" }).expect(200);
      expect((await api.get("/plan/goals").expect(200)).body.find((x: { id: number }) => x.id === eur.id)).toMatchObject({ place: null, saved_cents: 0 });
      const edited = (await api.patch(`/plan/goals/${eur.id}`, { saved_cents: 7_000 }).expect(200)).body;
      expect(edited).toMatchObject({ place: null, saved_cents: 7_000, currency: "USD" });
      await api.del(`/plan/goals/${eur.id}`).expect(200);
      await api.del(`/plan/manual-balances/${b3}`).expect(200);
      // An old goal moved to a place in its own currency keeps its hand amount for when the place is gone.
      const b2 = await binance(50_000);
      const old = (await api.post("/plan/goals", { name: "Подушка", target_cents: 100_000, saved_cents: 30_000 }).expect(201)).body;
      await api.patch(`/plan/goals/${old.id}`, { place: { source: "manual", id: b2 } }).expect(200);
      await api.del(`/plan/manual-balances/${b2}`).expect(200);
      expect((await api.get("/plan/goals").expect(200)).body[1]).toMatchObject({ id: old.id, saved_cents: 30_000, place: null });
    });

    it("deleting a goal leaves the place's money as it was", async () => {
      const b = await binance(120_000);
      const j = await jar(4_000_000);
      const g1 = (await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, place: { source: "manual", id: b } }).expect(201)).body;
      const g2 = (await api.post("/plan/goals", { name: "Отпуск", target_cents: 5_000_000, place: { source: "account", id: j } }).expect(201)).body;
      const before = (await api.get("/today").expect(200)).body;
      await api.del(`/plan/goals/${g1.id}`).expect(200);
      await api.del(`/plan/goals/${g2.id}`).expect(200);
      expect(await ds.query(`SELECT amount::float8 AS a FROM manual_balances WHERE id=$1`, [b])).toEqual([{ a: 120_000 }]);
      expect(await ds.query(`SELECT balance::float8 AS b FROM accounts WHERE id=$1`, [j])).toEqual([{ b: 4_000_000 }]);
      const after = (await api.get("/today").expect(200)).body;
      expect([after.state, after.accounts]).toEqual([before.state, before.accounts]);
    });

    it("a goal in a place changes no money the day counts with", async () => {
      const b = await binance(120_000);
      await jar(4_000_000);
      const before = (await api.get("/today").expect(200)).body;
      await api.post("/plan/goals", { name: "Машина", target_cents: 500_000, place: { source: "manual", id: b } }).expect(201);
      const after = (await api.get("/today").expect(200)).body;
      expect([after.state, after.accounts, after.runway]).toEqual([before.state, before.accounts, before.runway]);
    });

    it("refuses a place that is not there, the wallet's row and a place of an unknown kind", async () => {
      await api.post("/plan/goals", { name: "x", target_cents: 100, place: { source: "account", id: 999 } }).expect(400);
      await api.post("/plan/goals", { name: "x", target_cents: 100, place: { source: "manual", id: 999 } }).expect(400);
      const wallet = await account("cash");
      await api.post("/plan/goals", { name: "x", target_cents: 100, place: { source: "account", id: wallet } }).expect(400);
      await api.post("/plan/goals", { name: "x", target_cents: 100, place: { source: "cash" } }).expect(400);
      await api.post("/plan/goals", { name: "x", target_cents: 100, currency: "UAH" }).expect(400);
      const g = (await api.post("/plan/goals", { name: "x", target_cents: 100 }).expect(201)).body;
      await api.patch(`/plan/goals/${g.id}`, { place: { source: "account", id: 999 } }).expect(400);
      expect(await ds.query(`SELECT count(*)::int AS n FROM goals`)).toEqual([{ n: 1 }]);
    });
  });
});

describe("incomes with a name, a schedule, an account and flags (Д3а)", () => {
  beforeEach(() => {
    app.get(Clock).fixed = new Date("2026-11-02T10:00:00Z");
  });
  afterEach(() => {
    app.get(Clock).fixed = null;
  });
  type Event = { id: number; expected_income_id: number; period: string; expected_on: string; slot: number; status: string };
  const events = async () =>
    ((await api.get("/plan/incomes").expect(200)).body as Event[]).map((e) => [e.expected_income_id, e.period, e.slot, e.expected_on, e.status]);
  const job = { name: "Основная работа", amount: 3_800_000, currency: "UAH", window_start_day: 5, window_end_day: 5 };

  it("an older app's income by its old kind gets its name and flag; the answer keeps the old fields", async () => {
    const fop = await account("fop");
    const r = await api
      .post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "USD", window_start_day: 1, window_end_day: 5 })
      .expect(201);
    expect(r.body).toEqual({
      id: r.body.id, source: "fop", amount: 500_000, currency: "USD", window_start_day: 1, window_end_day: 5,
      name: "ФОП", schedule: "monthly", second_day: null, pays_fop_tax: true, crypto: false, account: null,
    });
    await api.patch(`/plan/expected-incomes/${r.body.id}`, { account: { source: "account", id: fop } }).expect(200);
    const usdc = await api
      .post("/plan/expected-incomes", { source: "usdc", amount: 120_000, currency: "USD", window_start_day: 20, window_end_day: 20 })
      .expect(201);
    expect(usdc.body).toMatchObject({ source: "usdc", name: "USDC", pays_fop_tax: false, crypto: true });
    expect((await api.get("/plan/expected-incomes").expect(200)).body.map((i: { name: string; account: unknown }) => [i.name, i.account])).toEqual([
      ["ФОП", { source: "account", id: fop }],
      ["USDC", null],
    ]);
  });

  it("«Два раза в месяц» expects both payments each month, and the next income is the nearest one not received", async () => {
    const white = await account("white");
    const r = await api
      .post("/plan/expected-incomes", { ...job, schedule: "twice", second_day: 20, account: { source: "account", id: white } })
      .expect(201);
    expect(r.body).toMatchObject({ source: null, name: "Основная работа", schedule: "twice", second_day: 20, account: { source: "account", id: white } });
    const id = r.body.id as number;
    expect(await events()).toEqual([
      [id, "2026-11", 1, "2026-11-05", "expected"], [id, "2026-11", 2, "2026-11-20", "expected"],
      [id, "2026-12", 1, "2026-12-05", "expected"], [id, "2026-12", 2, "2026-12-20", "expected"],
    ]);
    // Another run makes nothing new.
    await app.get(PlanService).generateEvents("2026-11-02");
    expect(await events()).toHaveLength(4);
    expect((await api.get("/today").expect(200)).body.runway.incomeOn).toBe("2026-11-05");
    const first = ((await api.get("/plan/incomes")).body as Event[])[0]!.id;
    await api.post(`/plan/incomes/${first}/confirm`).expect(201);
    const today = (await api.get("/today").expect(200)).body;
    expect(today.runway.incomeOn).toBe("2026-11-20");
    // A plain income adds nothing to Binance and asks nothing about it.
    expect(await ds.query(`SELECT 1 FROM manual_balances`)).toEqual([]);
    expect(today.questions.map((q: { kind: string }) => q.kind)).not.toContain("usdc_arrived");
  });

  it("«Без расписания» expects nothing: the limit runs on 30 days and nothing asks for an income date", async () => {
    await account("black");
    await api
      .post("/plan/expected-incomes", { name: "Заказчик А", amount: 100_000, currency: "USD", schedule: "none", account: { source: "cash" } })
      .expect(201);
    expect(await events()).toEqual([]);
    expect((await api.get("/plan/expected-incomes").expect(200)).body[0]).toMatchObject({
      schedule: "none", window_start_day: 1, window_end_day: 31, account: { source: "cash" },
    });
    const today = (await api.get("/today").expect(200)).body;
    expect(today.runway.incomeOn).toBeNull();
    expect(today.state.daysLeft).toBe(30);
    expect(today.questions.map((q: { kind: string }) => q.kind)).not.toContain("income_date");
  });

  it("a change of schedule takes the payments still expected with it and leaves what was received", async () => {
    const id = (await api.post("/plan/expected-incomes", { ...job, schedule: "twice", second_day: 20 }).expect(201)).body.id as number;
    const first = ((await api.get("/plan/incomes")).body as Event[])[0]!.id;
    await api.post(`/plan/incomes/${first}/confirm`).expect(201);
    // The second day moves its own payments only.
    await api.patch(`/plan/expected-incomes/${id}`, { second_day: 25 }).expect(200);
    expect(await events()).toEqual([
      [id, "2026-11", 1, "2026-11-05", "received"], [id, "2026-11", 2, "2026-11-25", "expected"],
      [id, "2026-12", 1, "2026-12-05", "expected"], [id, "2026-12", 2, "2026-12-25", "expected"],
    ]);
    const monthly = await api.patch(`/plan/expected-incomes/${id}`, { schedule: "monthly" }).expect(200);
    expect(monthly.body).toMatchObject({ schedule: "monthly", second_day: null });
    expect(await events()).toEqual([[id, "2026-11", 1, "2026-11-05", "received"], [id, "2026-12", 1, "2026-12-05", "expected"]]);
    await api.patch(`/plan/expected-incomes/${id}`, { schedule: "twice", second_day: 20 }).expect(200);
    expect(await events()).toEqual([
      [id, "2026-11", 1, "2026-11-05", "received"], [id, "2026-11", 2, "2026-11-20", "expected"],
      [id, "2026-12", 1, "2026-12-05", "expected"], [id, "2026-12", 2, "2026-12-20", "expected"],
    ]);
    await api.patch(`/plan/expected-incomes/${id}`, { schedule: "none" }).expect(200);
    expect(await events()).toEqual([[id, "2026-11", 1, "2026-11-05", "received"]]);
  });

  it("the flags decide, not the name: a named income in crypto goes to Binance, «ФОП» without its tax flag is not received by fop money", async () => {
    const coin = (
      await api
        .post("/plan/expected-incomes", { name: "Заказчик А", crypto: true, amount: 50_000, currency: "USD", window_start_day: 1, window_end_day: 5 })
        .expect(201)
    ).body;
    expect(coin.source).toBe("usdc");
    const ev = ((await api.get("/plan/incomes")).body as Event[]).find((e) => e.expected_income_id === coin.id)!.id;
    await api.post(`/plan/incomes/${ev}/confirm`).expect(201);
    expect(await ds.query(`SELECT name, amount::int AS amount FROM manual_balances`)).toEqual([{ name: "Binance", amount: 50_000 }]);

    const fopId = (
      await api.post("/plan/expected-incomes", { source: "fop", amount: 500_000, currency: "UAH", window_start_day: 15, window_end_day: 25 }).expect(201)
    ).body.id as number;
    await api.patch(`/plan/expected-incomes/${fopId}`, { pays_fop_tax: false }).expect(200);
    expect((await api.get("/plan/expected-incomes")).body.find((i: { id: number }) => i.id === fopId)).toMatchObject({ source: null, pays_fop_tax: false });
    const t = await tx(await account("fop"), { amount: 500_000, description: "From client", date: "2026-11-10" });
    await reclassify([t]);
    const november = `SELECT status, matched_transaction_id AS tx FROM income_events WHERE expected_income_id=$1 AND period='2026-11'`;
    expect(await ds.query(november, [fopId])).toEqual([{ status: "expected", tx: null }]);
    // Switched back on, the month is received by that money at once, as the hourly job would.
    await api.patch(`/plan/expected-incomes/${fopId}`, { pays_fop_tax: true }).expect(200);
    expect(await ds.query(november, [fopId])).toEqual([{ status: "received", tx: t }]);
  });

  it("asks «Пришло на Binance?» about a second payment on the 31st on a short month's last day", async () => {
    await api.post("/plan/expected-incomes", { ...job, crypto: true, currency: "USD", schedule: "twice", second_day: 31 }).expect(201);
    app.get(Clock).fixed = new Date("2026-11-30T10:00:00Z");
    const second = ((await api.get("/plan/incomes")).body as Event[]).find((e) => e.period === "2026-11" && e.slot === 2)!;
    expect(second.expected_on).toBe("2026-11-30");
    const questions = (await api.get("/today").expect(200)).body.questions as { id: string }[];
    expect(questions.map((q) => q.id)).toContain(`usdc_arrived:${second.id}`);
  });

  it("refuses an income that is wrong as a whole, or names an account that is not there", async () => {
    await api.post("/plan/expected-incomes", { ...job, schedule: "twice" }).expect(400);
    await api.post("/plan/expected-incomes", { ...job, schedule: "twice", second_day: 5 }).expect(400);
    await api.post("/plan/expected-incomes", { ...job, second_day: 20 }).expect(400);
    await api.post("/plan/expected-incomes", { ...job, schedule: "twice", second_day: 20, pays_fop_tax: true }).expect(400);
    await api.post("/plan/expected-incomes", { ...job, account: { source: "account", id: 999 } }).expect(400);
    await api.post("/plan/expected-incomes", { ...job, account: { source: "manual", id: 999 } }).expect(400);
    await api.post("/plan/expected-incomes", { amount: 1, currency: "UAH", window_start_day: 1, window_end_day: 1 }).expect(400);
    const id = (await api.post("/plan/expected-incomes", { ...job, pays_fop_tax: true }).expect(201)).body.id as number;
    await api.patch(`/plan/expected-incomes/${id}`, { schedule: "twice", second_day: 20 }).expect(400);
    await api.patch(`/plan/expected-incomes/${id}`, { window_start_day: 6 }).expect(400);
    await api.patch(`/plan/expected-incomes/999`, { name: "x" }).expect(404);
    expect((await api.get("/plan/expected-incomes")).body).toHaveLength(1);
  });

  it("what is left for goals counts a twice-monthly income twice and one without a schedule not at all", async () => {
    await ds.query(`UPDATE settings SET tax_rate_bp=0`);
    await api.post("/plan/expected-incomes", { ...job, amount: 1_000_000, schedule: "twice", second_day: 20 }).expect(201);
    await api.post("/plan/expected-incomes", { name: "Заказчик А", amount: 5_000_000, currency: "UAH", schedule: "none" }).expect(201);
    const preview = (await api.post("/settings/preview", { lifestyleCap: 100_000 }).expect(201)).body;
    expect(preview.leftForGoalsMonthly).toBe(1_900_000);
  });
});
