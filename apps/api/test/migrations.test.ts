import { describe, expect, it } from "vitest";
import pg from "pg";
import { DataSource } from "typeorm";
import { createDataSource, migrations } from "../src/db/data-source";
import { PaymentClosedByLinks1795392000000 } from "../src/db/migrations/0022-payment-closed-by-links";
import { LoanDueOn1795564800000 } from "../src/db/migrations/0024-loan-due-on";
import { IncomeEventDateByHand1795737600000 } from "../src/db/migrations/0026-income-event-date-by-hand";
import { RecurringStart1795824000000 } from "../src/db/migrations/0027-recurring-start";
import { CashStartedAt1795910400000 } from "../src/db/migrations/0028-cash-started-at";
import { CashCountAbsorbed1795996800000 } from "../src/db/migrations/0029-cash-count-absorbed";
import { OwnerRuleMark1796083200000 } from "../src/db/migrations/0030-owner-rule-mark";
import { SettingsClassifierVersion1796169600000 } from "../src/db/migrations/0031-settings-classifier-version";
import { HryvniaLegAmounts1796256000000 } from "../src/db/migrations/0032-hryvnia-leg-amounts";
import { CashCardAnsweredAt1796342400000 } from "../src/db/migrations/0033-cash-card-answered-at";
import { CashCardAnswerFrom1796428800000 } from "../src/db/migrations/0034-cash-card-answer-from";
import { Categories1796515200000 } from "../src/db/migrations/0035-categories";
import { Observations1796601600000 } from "../src/db/migrations/0036-observations";
import { Want1796688000000 } from "../src/db/migrations/0037-want";
import { AccountCountsAsOwn1796774400000 } from "../src/db/migrations/0038-account-counts-as-own";
import { IncomeSources1796860800000 } from "../src/db/migrations/0039-income-sources";
import { NotSubscriptions1796947200000 } from "../src/db/migrations/0040-not-subscriptions";
import { GoalPlace1797033600000 } from "../src/db/migrations/0041-goal-place";
import { LimitParts1797120000000 } from "../src/db/migrations/0042-limit-parts";
import { CapitalSnapshots1797206400000 } from "../src/db/migrations/0043-capital-snapshots";
import { CapitalRestored1797292800000 } from "../src/db/migrations/0044-capital-restored";
import { TransferExchanges1797379200000 } from "../src/db/migrations/0045-transfer-exchanges";
import { ExchangeAlreadyCounted1797465600000 } from "../src/db/migrations/0046-exchange-already-counted";
import { IncomeAddedAt1797552000000 } from "../src/db/migrations/0047-income-added-at";
import { PaymentSettledMonths1797638400000 } from "../src/db/migrations/0048-payment-settled-months";
import { CLASSIFIER_VERSION } from "../src/domain/classify";
import { JobRunner } from "../src/mono/jobs/job-runner";
import { ReclassifyService } from "../src/transactions/reclassify.service";
import { kyivDate } from "../src/domain/money";
import { createTestDatabase } from "./db";
import request from "supertest";
import { createTestApp, TEST_PASSWORD } from "./app";
import { fillOwnerAccounts, OWNER_ACCOUNTS_NOW } from "./owner-accounts";
import { fillOwnerIncomes, ownerIncomesView } from "./owner-incomes";
import { Clock } from "../src/time/clock";
import { TodayService } from "../src/today/today.service";

const TABLES = [
  "accounts", "transactions", "rules", "expected_incomes", "income_events",
  "scheduled_payments", "recurring_payments", "manual_balances", "loans", "settings", "bridge_plans",
  "daily_snapshots", "fx_rates",
      "goals", "jobs", "devices", "notifications_log", "loan_repayments", "payment_links", "cash_cards", "payment_dismissals", "cash_answers",
  "ledger_checks", "cash_exchanges", "recurring_skips", "categories", "observations_shown", "observation_dismissals",
  "not_subscriptions", "capital_snapshots", "transfer_exchanges", "payment_settled_months",
];

async function listTables(url: string): Promise<string[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const { rows } = await c.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name <> 'migrations'",
  );
  await c.end();
  return rows.map((r) => r.table_name as string).sort();
}

/**
 * Tables of migrations later than the one a test is about: it runs them all, and they are not its subject.
 * Every new table has to be added here too (with TABLES above), or the tests of 0043 to 0047 fail on it.
 */
const LATER_TABLES = ["transfer_exchanges", "payment_settled_months"];
const withoutLater = (tables: string[]): string[] => tables.filter((t) => !LATER_TABLES.includes(t));

/**
 * Columns of migrations later than the one a test is about, as LATER_TABLES: a test that compares whole rows after
 * running every migration leaves them out. 0047 (ЯВ20а) fills `settings.income_added_at` where an income is there.
 */
const LATER_COLUMNS: Record<string, string[]> = { settings: ["income_added_at"] };
const withoutLaterColumns = (dump: Record<string, string[]>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(dump).map(([t, rows]) => {
      const later = LATER_COLUMNS[t];
      if (!later) return [t, rows];
      return [t, rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(r) as object).filter(([c]) => !later.includes(c)))))];
    }),
  );

describe("migrations", () => {
  it("runs up on a clean database and reverts down to empty", async () => {
    const url = await createTestDatabase();
    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await listTables(url)).toEqual([...TABLES].sort());

    const settings = await ds.query("SELECT * FROM settings");
    expect(settings).toHaveLength(1);
    expect(settings[0].tax_rate_bp).toBe(600);
    expect(settings[0].limit_visual).toBe("mercury");

    expect(settings[0]).toHaveProperty("last_sync_at", null);
    const cols = await ds.query(
      "SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE column_name IN ('iban','title','needs_label') ORDER BY 1,2",
    );
    expect(cols.map((c: { table_name: string; column_name: string }) => `${c.table_name}.${c.column_name}`)).toEqual([
      "accounts.iban",
      "accounts.title",
      "transactions.needs_label",
    ]);

    for (let i = 0; i < migrations.length; i++) await ds.undoLastMigration();
    expect(await listTables(url)).toEqual([]);
    await ds.destroy();
  });

  it("0022 marks as closed by links only a paid non-tax payment closed through chosen operations (Б26)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(PaymentClosedByLinks1795392000000)) });
    await before.initialize();
    await before.runMigrations();
    const one = async (sql: string, args: unknown[] = []) => (await before.query(sql, args))[0].id as number;
    const account = await one(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`);
    const tx = (n: number) =>
      one(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, raw)
         VALUES ($1,$2,'2026-11-08T10:00:00Z','2026-11-08',-100000,-100000,'obligation','{}') RETURNING id`,
        [`t${n}`, account],
      );
    const [t1, t2, t3, t4] = [await tx(1), await tx(2), await tx(3), await tx(4)];
    const payment = (kind: string, name: string, paid: boolean, transactionId: number | null = null) =>
      one(
        `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, paid_at, transaction_id)
         VALUES ($1,$2,100000,'UAH','2026-11-06',$3,$4) RETURNING id`,
        [kind, name, paid ? "2026-11-08T10:00:00Z" : null, transactionId],
      );
    const chosen = await payment("obligation", "chosen", true);
    const tax = await payment("tax", "tax", true);
    await payment("obligation", "own", true, t3);
    const part = await payment("obligation", "part", false);
    await payment("installment", "byHand", true);
    await before.query(`INSERT INTO payment_links (payment_id, transaction_id) VALUES ($1,$2), ($3,$4), ($5,$6)`, [chosen, t1, tax, t2, part, t4]);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const flags: { name: string; closed_by_links: boolean }[] = await ds.query(`SELECT name, closed_by_links FROM scheduled_payments ORDER BY id`);
    expect(flags).toEqual([
      { name: "chosen", closed_by_links: true },
      { name: "tax", closed_by_links: false },
      { name: "own", closed_by_links: false },
      { name: "part", closed_by_links: false },
      { name: "byHand", closed_by_links: false },
    ]);
    // Back down through 0022, whatever came after it.
    for (let i = migrations.indexOf(PaymentClosedByLinks1795392000000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='closed_by_links'`)).toEqual([]);
    await ds.destroy();
  });

  it("0024 gives loans a return date and leaves every existing loan without one (Б7)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(LoanDueOn1795564800000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(`INSERT INTO loans (amount, received_on) VALUES (100000, '2026-11-01'), (50000, '2026-10-01')`);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT amount::int AS amount, received_on::text AS received_on, due_on FROM loans ORDER BY id`)).toEqual([
      { amount: 100_000, received_on: "2026-11-01", due_on: null },
      { amount: 50_000, received_on: "2026-10-01", due_on: null },
    ]);
    for (let i = migrations.indexOf(LoanDueOn1795564800000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE table_name='loans' AND column_name='due_on'`)).toEqual([]);
    expect(await ds.query(`SELECT count(*)::int AS n FROM loans`)).toEqual([{ n: 2 }]);
    await ds.destroy();
  });

  it("0026 moves events still expected on the old 25th to their window's end and keeps dates set by hand (Б28)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(IncomeEventDateByHand1795737600000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO expected_incomes (id, source, amount, currency, window_start_day, window_end_day)
       VALUES (1, 'fop', 100000, 'UAH', 5, 10), (2, 'usdc', 100000, 'USD', 25, 31)`,
    );
    await before.query(
      `INSERT INTO income_events (expected_income_id, period, expected_on, status, received_at) VALUES
         (1, '2026-10', '2026-10-25', 'received', '2026-10-24T10:00:00Z'),
         (1, '2026-11', '2026-11-25', 'expected', NULL),
         (1, '2026-12', '2026-12-19', 'expected', NULL),
         (2, '2026-11', '2026-11-25', 'expected', NULL),
         (2, '2027-02', '2027-02-25', 'expected', NULL)`,
    );
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const rows = () =>
      ds.query(`SELECT expected_income_id AS x, period, expected_on::text AS on, date_set_by_hand AS hand FROM income_events ORDER BY expected_income_id, period`);
    expect(await rows()).toEqual([
      { x: 1, period: "2026-10", on: "2026-10-25", hand: false }, // received: untouched
      { x: 1, period: "2026-11", on: "2026-11-10", hand: false }, // the old 25th: to the window's end
      { x: 1, period: "2026-12", on: "2026-12-19", hand: true }, // not the 25th: set by the owner, kept
      { x: 2, period: "2026-11", on: "2026-11-30", hand: false }, // end 31, clamped to November
      { x: 2, period: "2027-02", on: "2027-02-28", hand: false }, // and to February
    ]);
    for (let i = migrations.indexOf(IncomeEventDateByHand1795737600000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='date_set_by_hand'`)).toEqual([]);
    expect(await ds.query(`SELECT count(*)::int AS n FROM income_events`)).toEqual([{ n: 5 }]);
    await ds.destroy();
  });

  it("0027 starts each series at its earliest payment and leaves the payments alone (Б29)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(RecurringStart1795824000000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO recurring_payments (id, name, amount, currency, day_of_month, active) VALUES
         (1, 'Квартира', 100000, 'UAH', 10, true), (2, 'Спорт', 50000, 'UAH', 20, false)`,
    );
    await before.query(
      `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, recurring_id, paid_at) VALUES
         ('obligation', 'Квартира', 100000, 'UAH', '2026-11-10', 1, NULL),
         ('obligation', 'Квартира', 100000, 'UAH', '2026-10-10', 1, '2026-10-10T10:00:00Z'),
         ('obligation', 'Квартира', 100000, 'UAH', '2026-12-10', 1, NULL)`,
    );
    const payments = `SELECT id, due_on::text AS d, recurring_id AS r, paid_at IS NOT NULL AS paid FROM scheduled_payments ORDER BY id`;
    const was = await before.query(payments);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT id, starts_on::text AS s FROM recurring_payments ORDER BY id`)).toEqual([
      { id: 1, s: "2026-10-10" }, // its earliest payment: history stays as it is
      { id: 2, s: kyivDate(new Date()) }, // no payments: the day of the migration
    ]);
    expect(await ds.query(payments)).toEqual(was);
    expect(await ds.query(`SELECT count(*)::int AS n FROM recurring_skips`)).toEqual([{ n: 0 }]);
    for (let i = migrations.indexOf(RecurringStart1795824000000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='starts_on'`)).toEqual([]);
    expect(await ds.query(payments)).toEqual(was);
    await ds.destroy();
  });

  it("0028 starts a started wallet at the beginning of its first Kyiv day and leaves a wallet not started alone (Б39)", async () => {
    const at = async (cashStart: string | null) => {
      const url = await createTestDatabase();
      const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CashStartedAt1795910400000)) });
      await before.initialize();
      await before.runMigrations();
      await before.query(`UPDATE settings SET cash_start=$1 WHERE id=1`, [cashStart]);
      await before.destroy();
      const ds = createDataSource(url);
      await ds.initialize();
      await ds.runMigrations();
      const r = (await ds.query(`SELECT cash_start::text AS d, cash_started_at AS at FROM settings WHERE id=1`))[0] as { d: string | null; at: Date | null };
      for (let i = migrations.indexOf(CashStartedAt1795910400000); i < migrations.length; i++) await ds.undoLastMigration();
      expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='cash_started_at'`)).toEqual([]);
      expect((await ds.query(`SELECT cash_start::text AS d FROM settings WHERE id=1`))[0].d).toBe(cashStart);
      await ds.destroy();
      return r;
    };
    // Midnight in Kyiv is 22:00 UTC the day before in winter time: exactly the day-based rule the wallet had.
    expect(await at("2026-11-10")).toEqual({ d: "2026-11-10", at: new Date("2026-11-09T22:00:00Z") });
    expect(await at(null)).toEqual({ d: null, at: null });
  });

  it("0029 counts a started wallet as counted now, and leaves every kept answer absorbing nothing (Б40)", async () => {
    const at = async (cashStart: string | null) => {
      const url = await createTestDatabase();
      const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CashCountAbsorbed1795996800000)) });
      await before.initialize();
      await before.runMigrations();
      await before.query(`UPDATE settings SET cash_start=$1 WHERE id=1`, [cashStart]);
      const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
      const tx = (
        await before.query(
          `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, from_wallet, raw)
           VALUES ('t',$1,'2026-11-10T10:00:00Z','2026-11-10',50000,50000,'own_transfer',true,'{}') RETURNING id`,
          [account],
        )
      )[0].id;
      await before.query(
        `INSERT INTO cash_answers (transaction_id, answer, type_before, needs_label_before, usdc_checked_before) VALUES ($1,'wallet','cash_in',false,false)`,
        [tx],
      );
      await before.destroy();
      const ds = createDataSource(url);
      await ds.initialize();
      const ran = Date.now();
      await ds.runMigrations();
      const s = (await ds.query(`SELECT cash_counted_at AS at FROM settings WHERE id=1`))[0] as { at: Date | null };
      const a = (await ds.query(`SELECT answer, count_transaction_id, count_absorbed::int AS absorbed, count_row FROM cash_answers`))[0];
      for (let i = migrations.indexOf(CashCountAbsorbed1795996800000); i < migrations.length; i++) await ds.undoLastMigration();
      expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name IN ('cash_counted_at','count_absorbed','count_row')`)).toEqual([]);
      expect(await ds.query(`SELECT answer FROM cash_answers`)).toEqual([{ answer: "wallet" }]);
      await ds.destroy();
      return { counted: s.at === null ? null : s.at.getTime() >= ran - 60_000, answer: a };
    };
    const answer = { answer: "wallet", count_transaction_id: null, absorbed: 0, count_row: null };
    expect(await at("2026-11-10")).toEqual({ counted: true, answer });
    expect(await at(null)).toEqual({ counted: null, answer });
  });

  it("0030 marks every row the owner typed before it as changed by an unknown hand, and nothing else (Б36)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(OwnerRuleMark1796083200000)) });
    await before.initialize();
    await before.runMigrations();
    const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
    for (const [ext, source] of [["owner", "owner"], ["rule", "rule"], ["auto", "auto"], ["none", null]] as const) {
      await before.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, type_source, raw)
         VALUES ($1,$2,'2026-11-10T10:00:00Z','2026-11-10',-50000,-50000,'obligation',$3,'{}')`,
        [ext, account, source],
      );
    }
    const rows = `SELECT external_id, type, type_source FROM transactions ORDER BY id`;
    const was = await before.query(rows);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT external_id, owner_rule_id FROM transactions ORDER BY id`)).toEqual([
      { external_id: "owner", owner_rule_id: -1 },
      { external_id: "rule", owner_rule_id: null },
      { external_id: "auto", owner_rule_id: null },
      { external_id: "none", owner_rule_id: null },
    ]);
    expect(await ds.query(rows)).toEqual(was);
    for (let i = migrations.indexOf(OwnerRuleMark1796083200000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='owner_rule_id'`)).toEqual([]);
    expect(await ds.query(rows)).toEqual(was);
    await ds.destroy();
  });

  it("0031 records that no row was classified by a numbered classifier yet, and changes nothing else (Б49)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(SettingsClassifierVersion1796169600000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(`UPDATE settings SET tax_rate_bp=500 WHERE id=1`);
    const was = await before.query(`SELECT * FROM settings`);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const after: Record<string, unknown>[] = await ds.query(`SELECT * FROM settings`);
    expect(after).toEqual([{ ...was[0], classifier_version: 0, income_added_at: null }]);
    for (let i = migrations.indexOf(SettingsClassifierVersion1796169600000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE column_name='classifier_version'`)).toEqual([]);
    expect(await ds.query(`SELECT * FROM settings`)).toEqual(was);
    await ds.destroy();
  });
  it("0032 takes the bank's hryvnias for old operations made in hryvnias on a currency account, and nothing else (Б50)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(HryvniaLegAmounts1796256000000)) });
    await before.initialize();
    await before.runMigrations();
    // The server before this change had already classified the rows with classifier 1.
    await before.query(`UPDATE settings SET classifier_version=1 WHERE id=1`);
    const account = async (ext: string, kind: string, currency: string): Promise<number> =>
      (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ($1,$2,$3,0) RETURNING id`, [ext, kind, currency]))[0].id;
    const usd = await account("usd", "white", "USD");
    const card = await account("card", "black", "UAH");
    const insert = (
      ext: string,
      acc: number,
      at: string,
      amount: number,
      amountUah: number | null,
      fxRate: number | null,
      raw: object,
      over: { description?: string; type?: string; typeSource?: string } = {},
    ) =>
      before.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, mcc, amount, amount_uah, fx_rate,
                                   type, type_source, raw)
         VALUES ($1,$2,$3,$4,$5,4829,$6,$7,$8,$9,$10,$11)`,
        [ext, acc, at, at.slice(0, 10), over.description ?? "Переказ", amount, amountUah, fxRate, over.type ?? null,
         over.typeSource ?? "auto", JSON.stringify(raw)],
      );
    const item = (amount: number, operationAmount: number, currencyCode: number) => ({ amount, operationAmount, currencyCode });
    // −$100 sold to the owner's hryvnia card for ₴4,127; stored at a guessed rate of 38 (₴3,800), 8% off.
    await insert("sell", usd, "2026-10-10T10:00:00Z", -10000, -380000, 38, item(-10000, -412700, 980), { description: "На чорну картку" });
    await insert("leg", card, "2026-10-10T10:00:30Z", 412700, 412700, null, item(412700, 412700, 980), { description: "З доларового рахунку" });
    // Typed by the owner: the hryvnias become exact, the type stays his.
    await insert("owner", usd, "2026-10-12T10:00:00Z", -5000, -190000, 38, item(-5000, -206350, 980), { type: "spend", typeSource: "owner" });
    // Not to be touched: an operation in dollars, signs that disagree, zero amounts, no bank item, a hryvnia account.
    await insert("dollars", usd, "2026-10-14T10:00:00Z", -2000, -76000, 38, item(-2000, -2000, 840));
    await insert("signs", usd, "2026-10-15T10:00:00Z", -2000, -76000, 38, item(-2000, 82000, 980));
    await insert("zero", usd, "2026-10-16T10:00:00Z", 0, 0, 38, item(0, 41000, 980));
    // Both sides zero agree in sign; only the guard on a zero amount keeps it from a division by zero.
    await insert("zeros", usd, "2026-10-16T11:00:00Z", 0, 0, 38, item(0, 0, 980));
    await insert("bare", usd, "2026-10-17T10:00:00Z", -2000, -76000, 38, {});
    await insert("uah", card, "2026-10-18T10:00:00Z", -5000, -5000, null, item(-5000, -6000, 980));

    const own = { ownNames: ["Test Owner"], ownIbans: [], ownJars: [] };
    const types = `SELECT external_id, type FROM transactions WHERE external_id IN ('sell','leg') ORDER BY id`;
    await new ReclassifyService(before, new JobRunner(before, { now: () => Date.now() }), own).reclassifyPending();
    // At the guessed rate the two sides are too far apart to be one exchange: money to and from a person.
    expect(await before.query(types)).toEqual([
      { external_id: "sell", type: "person_transfer" },
      { external_id: "leg", type: "person_in" },
    ]);
    const rows = `SELECT external_id, amount_uah::float8 AS amount_uah, fx_rate::float8 AS fx_rate, type, type_source
                    FROM transactions ORDER BY id`;
    const was: Record<string, unknown>[] = await before.query(rows);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const after: Record<string, unknown>[] = await ds.query(rows);
    const exact: Record<string, { amount_uah: number; fx_rate: number }> = {
      sell: { amount_uah: -412700, fx_rate: 41.27 },
      owner: { amount_uah: -206350, fx_rate: 41.27 },
    };
    expect(after).toEqual(was.map((r) => ({ ...r, ...exact[r.external_id as string] })));

    // The next start reclassifies with the raised version, and the exchange is found.
    expect(CLASSIFIER_VERSION).toBeGreaterThan(1);
    const runner = new JobRunner(ds, { now: () => Date.now() });
    const svc = new ReclassifyService(ds, runner, own);
    svc.onModuleInit();
    await svc.onApplicationBootstrap();
    expect(await runner.runOnce()).toBe(true);
    expect(await ds.query(types)).toEqual([
      { external_id: "sell", type: "own_transfer" },
      { external_id: "leg", type: "own_transfer" },
    ]);
    expect((await ds.query(`SELECT type, type_source FROM transactions WHERE external_id='owner'`))[0]).toEqual({ type: "spend", type_source: "owner" });

    // Down cannot bring the guessed amounts back and leaves the exact ones.
    for (let i = migrations.indexOf(HryvniaLegAmounts1796256000000); i < migrations.length; i++) await ds.undoLastMigration();
    expect((await ds.query(`SELECT amount_uah::float8 AS v FROM transactions WHERE external_id='sell'`))[0].v).toBe(-412700);
    await ds.destroy();
  });

  it("0033 gives every card answered before it the migration's time as its answer time, and changes nothing else (Б47.5)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CashCardAnsweredAt1796342400000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(`INSERT INTO cash_cards (counter_key, withdraws) VALUES ('yes', true), ('no', false)`);
    const was = await before.query(`SELECT * FROM cash_cards ORDER BY counter_key`);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    const from = new Date();
    await ds.runMigrations();
    const to = new Date();
    const after: { counter_key: string; withdraws: boolean; answered_at: Date }[] = await ds.query(`SELECT * FROM cash_cards ORDER BY counter_key`);
    expect(after.map((r) => ({ counter_key: r.counter_key, withdraws: r.withdraws }))).toEqual(was);
    for (const r of after) {
      expect(r.answered_at.getTime()).toBeGreaterThanOrEqual(from.getTime() - 1000);
      expect(r.answered_at.getTime()).toBeLessThanOrEqual(to.getTime() + 1000);
    }
    for (let i = migrations.indexOf(CashCardAnsweredAt1796342400000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE table_name='cash_cards' AND column_name='answered_at'`)).toEqual([]);
    expect(await ds.query(`SELECT * FROM cash_cards ORDER BY counter_key`)).toEqual(was);
    await ds.destroy();
  });

  it("0034 makes every card's answer cover all its transfers so far, and down keeps the latest answer of a card (Б47.6)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CashCardAnswerFrom1796428800000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO cash_cards (counter_key, withdraws, answered_at) VALUES ('yes', true, '2026-11-10T10:00:00Z'), ('no', false, '2026-11-11T10:00:00Z')`,
    );
    const was = await before.query(`SELECT * FROM cash_cards ORDER BY counter_key`);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const after: { counter_key: string; withdraws: boolean; answered_at: Date; from_at: unknown }[] = await ds.query(
      `SELECT counter_key, withdraws, answered_at, from_at::text AS from_at FROM cash_cards ORDER BY counter_key`,
    );
    expect(after).toEqual(was.map((r: object) => ({ ...r, from_at: "-infinity" })));
    // A card can now hold answers from different transfers on; down keeps the one that covers its latest transfers.
    await ds.query(`INSERT INTO cash_cards (counter_key, withdraws, answered_at, from_at) VALUES ('yes', false, '2026-12-15T12:00:00Z', '2026-12-15T10:00:00Z')`);
    for (let i = migrations.indexOf(CashCardAnswerFrom1796428800000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE table_name='cash_cards' AND column_name='from_at'`)).toEqual([]);
    expect(await ds.query(`SELECT counter_key, withdraws FROM cash_cards ORDER BY counter_key`)).toEqual([
      { counter_key: "no", withdraws: false },
      { counter_key: "yes", withdraws: false },
    ]);
    await ds.destroy();
  });

  it("0035 adds the categories as today's set and changes no row that stores one (В5)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(Categories1796515200000)) });
    await before.initialize();
    await before.runMigrations();
    const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
    for (const [n, category] of [[1, "cafe"], [2, "taxi"], [3, null], [4, "tax"]] as const) {
      await before.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, category, raw)
         VALUES ($1,$2,'2026-11-08T10:00:00Z','2026-11-08',-100,-100,'spend',$3,'{}')`,
        [`t${n}`, account, category],
      );
    }
    await before.query(`INSERT INTO rules (match_kind, match_value, type, category) VALUES ('merchant','uklon','spend','taxi')`);
    const rows = `SELECT external_id, category FROM transactions ORDER BY id`;
    const was = await before.query(rows);
    const rules = await before.query(`SELECT * FROM rules`);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT key, name, icon, position, system, deleted_at FROM categories ORDER BY position`)).toEqual(
      [
        ["groceries", "Продукты", "cart"],
        ["cafe", "Кафе и рестораны", "coffee"],
        ["transport", "Транспорт", "car"],
        ["subscriptions", "Подписки", "repeat"],
        ["leisure", "Досуг", "ticket"],
        ["health", "Здоровье", "heart"],
        ["utilities", "Коммунальные", "bolt"],
        ["telecom", "Связь", "phone"],
        ["shopping", "Покупки", "bag"],
        ["refund", "Возвраты", "arrowIn"],
        ["uncategorized", "Без категории", "circle"],
      ].map(([key, name, icon], position) => ({ key, name, icon, position, system: key === "refund" || key === "uncategorized", deleted_at: null })),
    );
    expect(await ds.query(rows)).toEqual(was);
    expect(await ds.query(`SELECT * FROM rules`)).toEqual(rules);

    for (let i = migrations.indexOf(Categories1796515200000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT to_regclass('categories') AS t`)).toEqual([{ t: null }]);
    expect(await ds.query(rows)).toEqual(was);
    await ds.destroy();
  });

  it("0036 adds two empty tables for observations and changes no existing row (В7)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(Observations1796601600000)) });
    await before.initialize();
    await before.runMigrations();
    const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
    await before.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, category, raw)
       VALUES ('t1',$1,'2026-11-08T10:00:00Z','2026-11-08',-100,-100,'spend','cafe','{}')`,
      [account],
    );
    const rows = `SELECT external_id, category, amount_uah FROM transactions ORDER BY id`;
    const was = await before.query(rows);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT * FROM observations_shown`)).toEqual([]);
    expect(await ds.query(`SELECT * FROM observation_dismissals`)).toEqual([]);
    expect(await ds.query(rows)).toEqual(was);
    // One a day; one dismissal per kind and category, the subscriptions kind without a category included.
    await ds.query(`INSERT INTO observations_shown (local_date, kind, category, observation) VALUES ('2026-11-19','spike','cafe','{}')`);
    await expect(ds.query(`INSERT INTO observations_shown (local_date, kind, category, observation) VALUES ('2026-11-19','subscriptions',NULL,'{}')`)).rejects.toThrow();
    await ds.query(`INSERT INTO observation_dismissals (kind, category) VALUES ('subscriptions', NULL), ('spike', 'cafe')`);
    await expect(ds.query(`INSERT INTO observation_dismissals (kind, category) VALUES ('subscriptions', NULL)`)).rejects.toThrow();
    await expect(ds.query(`INSERT INTO observation_dismissals (kind, category) VALUES ('other', NULL)`)).rejects.toThrow();

    for (let i = migrations.indexOf(Observations1796601600000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT to_regclass('observations_shown') AS a, to_regclass('observation_dismissals') AS b`)).toEqual([{ a: null, b: null }]);
    expect(await ds.query(rows)).toEqual(was);
    await ds.destroy();
  });

  it("0037 gives the categories a side and the operations an empty choice of their own; nothing else changes (В6)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(Want1796688000000)) });
    await before.initialize();
    await before.runMigrations();
    const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
    await before.query(`INSERT INTO categories (key, name, icon, position) VALUES ('c_own', 'Кот', 'paw', 11), ('c_gone', 'Старое', 'star', 12)`);
    await before.query(`UPDATE categories SET deleted_at = now() WHERE key = 'c_gone'`);
    for (const [n, category] of [[1, "cafe"], [2, "groceries"], [3, null], [4, "c_own"]] as const) {
      await before.query(
        `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, amount, amount_uah, type, category, type_source, raw)
         VALUES ($1,$2,'2026-11-08T10:00:00Z','2026-11-08',-100,-100,'spend',$3,'owner','{}')`,
        [`t${n}`, account, category],
      );
    }
    const rows = `SELECT external_id, type, category, amount_uah, type_source FROM transactions ORDER BY id`;
    const categories = `SELECT key, name, icon, position, system, deleted_at FROM categories ORDER BY id`;
    const was = await before.query(rows);
    const wasCategories = await before.query(categories);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const sides = (await ds.query(`SELECT key, want FROM categories ORDER BY id`)) as { key: string; want: boolean | null }[];
    expect(Object.fromEntries(sides.map((c) => [c.key, c.want]))).toEqual({
      groceries: false, cafe: true, transport: false, subscriptions: true, leisure: true, health: false, utilities: false, telecom: false,
      shopping: true, refund: null, uncategorized: null, c_own: false, c_gone: false,
    });
    expect(await ds.query(`SELECT DISTINCT want_override FROM transactions`)).toEqual([{ want_override: null }]);
    expect(await ds.query(rows)).toEqual(was);
    expect(await ds.query(categories)).toEqual(wasCategories);
    // A system category has no side; every other one has one.
    await expect(ds.query(`UPDATE categories SET want = false WHERE key = 'refund'`)).rejects.toThrow();
    await expect(ds.query(`UPDATE categories SET want = NULL WHERE key = 'cafe'`)).rejects.toThrow();

    for (let i = migrations.indexOf(Want1796688000000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT table_name, column_name FROM information_schema.columns WHERE column_name IN ('want', 'want_override')`)).toEqual([]);
    expect(await ds.query(rows)).toEqual(was);
    expect(await ds.query(categories)).toEqual(wasCategories);
    await ds.destroy();
  });

  it("0038 marks which bank accounts are own money by today's rule, and the owner's limit, reserve and own money stay the same (Д2а)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(AccountCountsAsOwn1796774400000)) });
    await before.initialize();
    await before.runMigrations();
    await fillOwnerAccounts((sql, args) => before.query(sql, args));
    const accounts = `SELECT external_id, kind, currency, balance, credit_limit, title, iban FROM accounts ORDER BY id`;
    const others = `SELECT (SELECT count(*) FROM transactions)::int AS t, (SELECT json_agg(m ORDER BY id) FROM manual_balances m) AS m`;
    const was = await before.query(accounts);
    const wasOthers = await before.query(others);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    // The rule of before: the cards, the fop account and the wallet are own; jars and every 'other' account are not.
    const flags = (await ds.query(`SELECT external_id, counts_as_own FROM accounts ORDER BY id`)) as { external_id: string; counts_as_own: boolean | null }[];
    expect(Object.fromEntries(flags.map((f) => [f.external_id, f.counts_as_own]))).toEqual({
      black: true, white: true, "white-usd": true, fop: true, jar: false, platinum: false, iron: false, cash: true,
    });
    expect(await ds.query(accounts)).toEqual(was);
    expect(await ds.query(others)).toEqual(wasOthers);
    // A bank account that arrives later carries no mark: it follows its kind's default.
    await ds.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('new', 'other', 'UAH', 0)`);
    expect((await ds.query(`SELECT counts_as_own FROM accounts WHERE external_id = 'new'`))[0].counts_as_own).toBeNull();
    await ds.query(`DELETE FROM accounts WHERE external_id = 'new'`);

    // What the owner sees is what the server before this change showed on the same data (recorded on main).
    const app = await createTestApp(url);
    app.get(Clock).fixed = new Date(OWNER_ACCOUNTS_NOW);
    const login = await request(app.getHttpServer()).post("/auth/login").send({ password: TEST_PASSWORD, deviceName: "t" });
    await app.get(TodayService).ensureSnapshot();
    const body = (await request(app.getHttpServer()).get("/today").set("Authorization", `Bearer ${login.body.token as string}`).expect(200)).body;
    await app.close();
    expect({ free: body.state.free, dailyLimit: body.state.dailyLimit, leftToday: body.state.leftToday, reserve: body.runway.reserve }).toEqual({
      free: 4352200, dailyLimit: 295746, leftToday: 211746, reserve: 10,
    });
    expect({ own: body.accounts.own, credit: body.accounts.credit, fop: body.accounts.fop, binance: body.accounts.binance, cash: body.accounts.cash }).toEqual({
      own: 5852200, credit: 3000000, fop: 500000, binance: 522900, cash: 2983000,
    });
    expect(body.accounts.items.map((i: { name: string; own: number }) => [i.name, i.own])).toEqual([
      ["Чёрная карта", 0], ["Белая карта", 1431300], ["Белая карта", 415000], ["Счёт ФОП", 500000], ["Наличные", 2983000], ["Binance", 522900],
    ]);

    for (let i = migrations.indexOf(AccountCountsAsOwn1796774400000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'accounts' AND column_name IN ('counts_as_own', 'name')`)).toEqual([]);
    expect(await ds.query(accounts)).toEqual(was);
    await ds.destroy();
  });

  it("0039 turns fop and usdc into named incomes with their flags, and the owner's limit, free money, tax and questions stay the same (Д3а)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(IncomeSources1796860800000)) });
    await before.initialize();
    await before.runMigrations();
    await fillOwnerIncomes((sql, args) => before.query(sql, args));
    const events = `SELECT id, expected_income_id, period, expected_on::text AS expected_on, status, amount_uah, matched_transaction_id FROM income_events ORDER BY id`;
    const was = await before.query(events);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    const incomes = await ds.query(
      `SELECT x.source, x.name, x.schedule, x.second_day, x.pays_fop_tax, x.crypto, a.external_id AS account, m.name AS manual, x.to_cash
         FROM expected_incomes x LEFT JOIN accounts a ON a.id = x.account_id LEFT JOIN manual_balances m ON m.id = x.manual_balance_id ORDER BY x.id`,
    );
    expect(incomes).toEqual([
      { source: "fop", name: "ФОП", schedule: "monthly", second_day: null, pays_fop_tax: true, crypto: false, account: "fop", manual: null, to_cash: false },
      { source: "usdc", name: "USDC", schedule: "monthly", second_day: null, pays_fop_tax: false, crypto: true, account: null, manual: "Binance", to_cash: false },
    ]);
    // Every event is the month's only one: the first of its month.
    expect(await ds.query(events)).toEqual(was);
    expect(await ds.query(`SELECT DISTINCT slot FROM income_events`)).toEqual([{ slot: 1 }]);
    await ds.destroy();

    // What the owner sees is what the server before this change showed on the same data (recorded on main).
    expect(await ownerIncomesView(url)).toEqual({
      state: { free: 5762200, dailyLimit: 333333, leftToday: 249333, needsIncomeDate: false },
      runway: { reserve: 5179534, endOn: "2026-11-12", incomeOn: "2026-11-12" },
      accounts: { own: 6962200, fop: 500000, binance: 522900 },
      questions: [
        ["usdc_arrived:4", "usdc_arrived", "Пришло на Binance?", 120000],
        ["usdc_match:3:9", "usdc_match", "Пришло 50\u00A0000\u00A0₴ (5 ноя). Это вывод с Binance?", null],
      ],
      leftForGoalsMonthly: 5620000,
      events: [
        [2, 1, "2026-10", "2026-10-28", "received", 20000000],
        [3, 2, "2026-10", "2026-10-12", "received", 4980000],
        [1, 1, "2026-11", "2026-11-25", "expected", null],
        [4, 2, "2026-11", "2026-11-12", "expected", null],
        [7, 1, "2026-12", "2026-12-28", "expected", null],
        [8, 2, "2026-12", "2026-12-12", "expected", null],
      ],
      incomes: [
        [1, "fop", 6000000, "UAH", 25, 28],
        [2, "usdc", 120000, "USD", 8, 12],
      ],
      tax: [{ name: "Налог за 4 кв. 2026 (оценка)", amount: 1200000, tax_quarter: "2026-Q4" }],
    });

    const back = createDataSource(url);
    await back.initialize();
    // An income with neither flag has no source, and a second payment of a month has no place before 0039: both go down.
    const plain = (await back.query(
      `INSERT INTO expected_incomes (name, amount, currency, window_start_day, window_end_day, schedule, second_day)
       VALUES ('Основная работа', 3800000, 'UAH', 5, 5, 'twice', 20) RETURNING id`,
    ))[0].id;
    await back.query(`INSERT INTO income_events (expected_income_id, period, expected_on, slot) VALUES ($1, '2026-11', '2026-11-05', 1), ($1, '2026-11', '2026-11-20', 2)`, [plain]);
    await back.query(`INSERT INTO income_events (expected_income_id, period, expected_on, slot) VALUES (1, '2027-01', '2027-01-28', 1), (1, '2027-01', '2027-01-30', 2)`);
    const kept = (await back.query(events)).filter((e: { period: string; expected_income_id: number }) => e.period !== "2027-01" && e.expected_income_id !== plain);
    for (let i = migrations.indexOf(IncomeSources1796860800000); i < migrations.length; i++) await back.undoLastMigration();
    expect(await back.query(`SELECT column_name FROM information_schema.columns WHERE column_name IN ('name', 'schedule', 'slot', 'pays_fop_tax', 'crypto') AND table_name IN ('expected_incomes', 'income_events')`)).toEqual([]);
    expect(await back.query(`SELECT id, source FROM expected_incomes ORDER BY id`)).toEqual([{ id: 1, source: "fop" }, { id: 2, source: "usdc" }]);
    expect((await back.query(events)).filter((e: { period: string }) => e.period !== "2027-01")).toEqual(kept);
    expect((await back.query(`SELECT period, expected_on::text AS on FROM income_events WHERE period = '2027-01'`))).toEqual([{ period: "2027-01", on: "2027-01-28" }]);
    await back.destroy();
  });

  it("0040 adds an empty table of places marked «Не подписка» and changes no existing row (ЯМ6)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(NotSubscriptions1796947200000)) });
    await before.initialize();
    await before.runMigrations();
    const account = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance) VALUES ('a','black','UAH',0) RETURNING id`))[0].id;
    await before.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, category, raw)
       VALUES ('t1',$1,'2026-11-08T10:00:00Z','2026-11-08','Netflix',-24900,-24900,'spend','subscriptions','{}')`,
      [account],
    );
    const rows = `SELECT external_id, description, category, amount_uah FROM transactions ORDER BY id`;
    const was = await before.query(rows);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(`SELECT * FROM not_subscriptions`)).toEqual([]);
    expect(await ds.query(rows)).toEqual(was);
    // One row a place, by the counterparty key and nothing else.
    await ds.query(`INSERT INTO not_subscriptions (key) VALUES ('0123456789abcdef')`);
    await expect(ds.query(`INSERT INTO not_subscriptions (key) VALUES ('0123456789abcdef')`)).rejects.toThrow();
    await expect(ds.query(`INSERT INTO not_subscriptions (key) VALUES ('0123456789ABCDEF')`)).rejects.toThrow();
    await expect(ds.query(`INSERT INTO not_subscriptions (key) VALUES ('Netflix')`)).rejects.toThrow();
    expect(await ds.query(`SELECT created_at IS NOT NULL AS stamped FROM not_subscriptions`)).toEqual([{ stamped: true }]);

    for (let i = migrations.indexOf(NotSubscriptions1796947200000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT to_regclass('not_subscriptions') AS t`)).toEqual([{ t: null }]);
    expect(await ds.query(rows)).toEqual(was);
    await ds.destroy();
  });

  it("0041 gives goals a place and a currency: existing goals stay in dollars, without a place, with what was entered by hand (ЯМ5)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(GoalPlace1797033600000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(`INSERT INTO goals (name, target_cents, saved_cents, sort) VALUES ('Машина', 500000, 120000, 1), ('Подушка', 100000, 0, 0)`);
    const jar = (await before.query(`INSERT INTO accounts (external_id, kind, currency, balance, title) VALUES ('jar','jar','UAH',4000000,'Отпуск') RETURNING id`))[0].id;
    const binance = (await before.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 120000, 'USD') RETURNING id`))[0].id;
    const goals = `SELECT id, name, target_cents::float8 AS target, saved_cents::float8 AS saved, sort FROM goals ORDER BY id`;
    const was = await before.query(goals);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(goals)).toEqual(was);
    expect(await ds.query(`SELECT currency, account_id, manual_balance_id FROM goals ORDER BY id`)).toEqual([
      { currency: "USD", account_id: null, manual_balance_id: null },
      { currency: "USD", account_id: null, manual_balance_id: null },
    ]);
    // A goal lies in one place at most; a new one without a currency is in dollars, as before.
    await expect(ds.query(`UPDATE goals SET account_id=$1, manual_balance_id=$2 WHERE id=1`, [jar, binance])).rejects.toThrow();
    await expect(ds.query(`UPDATE goals SET currency='usd' WHERE id=1`)).rejects.toThrow();
    await ds.query(`UPDATE goals SET manual_balance_id=$1 WHERE id=1`, [binance]);
    await ds.query(`INSERT INTO goals (name, target_cents, currency, account_id) VALUES ('Отпуск', 5000000, 'UAH', $1)`, [jar]);
    // A place that goes leaves its goal without a place; the goal stays.
    await ds.query(`DELETE FROM manual_balances WHERE id=$1`, [binance]);
    expect(await ds.query(`SELECT name, manual_balance_id FROM goals WHERE id=1`)).toEqual([{ name: "Машина", manual_balance_id: null }]);

    // Down: a goal in another currency than dollars has no place before 0041 and goes; dollar goals stay as they were.
    for (let i = migrations.indexOf(GoalPlace1797033600000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'goals' AND column_name IN ('currency', 'account_id', 'manual_balance_id')`)).toEqual([]);
    expect(await ds.query(goals)).toEqual(was);
    expect(await ds.query(`SELECT balance::float8 AS b FROM accounts WHERE id=$1`, [jar])).toEqual([{ b: 4000000 }]);
    await ds.destroy();
  });

  it("0042 gives the day's row a place for the parts of its limit: existing days stay as they were, without parts (ЧЛ2)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(LimitParts1797120000000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ('2026-11-22', 100000, 'normal'), ('2026-11-23', 45000, 'bridge_start'), ('2026-11-24', 60000, 'bridge')`,
    );
    const days = `SELECT local_date::text AS date, daily_limit::float8 AS "limit", mode FROM daily_snapshots ORDER BY local_date`;
    const was = await before.query(days);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(days)).toEqual(was);
    expect(await ds.query(`SELECT parts FROM daily_snapshots ORDER BY local_date`)).toEqual([{ parts: null }, { parts: null }, { parts: null }]);
    expect(
      await ds.query(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name='daily_snapshots' AND column_name='parts'`),
    ).toEqual([{ data_type: "jsonb", is_nullable: "YES", column_default: null }]);
    // A day fixed from now on carries its parts; one written without them is still accepted.
    await ds.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode, parts) VALUES ('2026-11-25', 70000, 'normal', '{"dailyLimit":70000}')`);
    await ds.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ('2026-11-26', 70000, 'normal')`);

    // Down: the column goes; every day keeps its limit and mode.
    const kept = await ds.query(days);
    for (let i = migrations.indexOf(LimitParts1797120000000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name='daily_snapshots' AND column_name='parts'`)).toEqual([]);
    expect(await ds.query(days)).toEqual(kept);
    await ds.destroy();
  });

  it("0043 adds an empty table for all the money by day and changes no existing row (К1)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CapitalSnapshots1797206400000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO daily_snapshots (local_date, daily_limit, mode, parts) VALUES ('2026-12-04', 100000, 'normal', '{"own":1000000,"dailyLimit":100000}'), ('2026-12-05', 45000, 'bridge_start', NULL)`,
    );
    const days = `SELECT row_to_json(d)::text AS r FROM daily_snapshots d ORDER BY local_date`;
    const was = await before.query(days);
    const tables = await listTables(url);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await ds.query(days)).toEqual(was);
    expect(withoutLater(await listTables(url))).toEqual([...tables, "capital_snapshots"].sort());
    expect(await ds.query(`SELECT * FROM capital_snapshots`)).toEqual([]);

    // One row a Kyiv day, in whole kopecks; own money may be below zero, so no figure is bounded.
    await ds.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at)
       VALUES ('2026-12-05', -500000, 300000, 0, 0, 5150000, 500000, 200000, '2026-12-05T10:00:00Z')`,
    );
    expect(await ds.query(`SELECT items FROM capital_snapshots`)).toEqual([{ items: [] }]);
    await expect(
      ds.query(
        `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at)
         VALUES ('2026-12-05', 1, 0, 0, 0, 0, 0, 0, '2026-12-05T11:00:00Z')`,
      ),
    ).rejects.toThrow();
    // The moment of the write is the server's clock, given with the row: there is no default to fall back on.
    await expect(
      ds.query(`INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans) VALUES ('2026-12-06', 1, 0, 0, 0, 0, 0, 0)`),
    ).rejects.toThrow();

    // Down: the table goes with its rows; every other table stays as it was.
    for (let i = migrations.indexOf(CapitalSnapshots1797206400000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT to_regclass('capital_snapshots') AS t`)).toEqual([{ t: null }]);
    expect(await listTables(url)).toEqual(tables);
    expect(await ds.query(days)).toEqual(was);
    await ds.destroy();
  });

  it("0044 marks every existing row of all the money as real, with nothing carried, and adds no row (К2)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(CapitalRestored1797292800000)) });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, items, written_at)
       VALUES ('2026-12-05', -500000, 300000, 415000, 50000, 5150000, 500000, 200000, '[{"group":"own","kind":"black","name":"Black","uah":-500000}]', '2026-12-05T10:00:00Z'),
              ('2026-12-06', 100, 0, 0, 0, 0, 0, 0, '[]', '2026-12-06T21:45:00Z')`,
    );
    await before.query(`INSERT INTO daily_snapshots (local_date, daily_limit, mode) VALUES ('2026-12-05', 100000, 'normal')`);
    const rows = `SELECT row_to_json(c)::text AS r FROM capital_snapshots c ORDER BY local_date`;
    const limits = `SELECT row_to_json(d)::text AS r FROM daily_snapshots d ORDER BY local_date`;
    const was: { r: string }[] = await before.query(rows);
    const wasLimits = await before.query(limits);
    const tables = await listTables(url);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    // Every column a row had is as it was; the two new ones say «a real row, nothing carried». No row is added.
    const now: { r: string }[] = await ds.query(rows);
    expect(now.map((x) => JSON.parse(x.r))).toEqual(was.map((x) => ({ ...JSON.parse(x.r), restored: false, carried: [] })));
    expect(await ds.query(limits)).toEqual(wasLimits);
    expect(withoutLater(await listTables(url))).toEqual(tables);

    // A row written the way the server writes its own day stays real without naming the new columns.
    await ds.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at)
       VALUES ('2026-12-07', 1, 0, 0, 0, 0, 0, 0, '2026-12-07T10:00:00Z')`,
    );
    await ds.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at, restored, carried)
       VALUES ('2026-12-04', 2, 0, 0, 0, 0, 0, 0, '2026-12-07T10:00:00Z', true, '["binance"]')`,
    );
    expect(await ds.query(`SELECT local_date::text AS d, restored, carried FROM capital_snapshots ORDER BY local_date`)).toEqual([
      { d: "2026-12-04", restored: true, carried: ["binance"] },
      { d: "2026-12-05", restored: false, carried: [] },
      { d: "2026-12-06", restored: false, carried: [] },
      { d: "2026-12-07", restored: false, carried: [] },
    ]);
    await expect(ds.query(`UPDATE capital_snapshots SET restored = NULL`)).rejects.toThrow();
    await ds.query(`DELETE FROM capital_snapshots WHERE local_date IN ('2026-12-04', '2026-12-07')`);

    // Down: the two columns go; the rows and every other column stay.
    for (let i = migrations.indexOf(CapitalRestored1797292800000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(rows)).toEqual(was);
    expect(await ds.query(limits)).toEqual(wasLimits);
    expect(await listTables(url)).toEqual(tables);
    await ds.destroy();
  });

  it("0045 adds an empty table for exchanges and changes no existing row (О1)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(TransferExchanges1797379200000)) });
    await before.initialize();
    await before.runMigrations();
    await fillOwnerAccounts((sql, args) => before.query(sql, args));
    // Transfers the owner answered «Это мой счёт» about before the action existed stay exactly what they are.
    const card = (await before.query(`SELECT id FROM accounts WHERE external_id='black'`))[0].id as number;
    await before.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, category, type_source, owner_rule_id, raw)
       VALUES ('p2p', $1, '2026-11-09T10:00:00Z', '2026-11-09', '545708****4563', -400000, -400000, 'own_transfer', 'own', 'owner', -1, '{}')`,
      [card],
    );
    const tables = await listTables(url);
    const dump = async (q: DataSource): Promise<Record<string, string[]>> => {
      const out: Record<string, string[]> = {};
      for (const t of tables) out[t] = ((await q.query(`SELECT row_to_json(x)::text AS r FROM ${t} x ORDER BY 1`)) as { r: string }[]).map((x) => x.r);
      return out;
    };
    const was = await dump(before);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await listTables(url)).toEqual([...tables, ...LATER_TABLES].sort());
    expect(await ds.query(`SELECT * FROM transfer_exchanges`)).toEqual([]);
    expect(withoutLaterColumns(await dump(ds))).toEqual(withoutLaterColumns(was));

    const tx = (await ds.query(`SELECT id FROM transactions WHERE external_id='p2p'`))[0].id as number;
    const sol = (await ds.query(`SELECT id FROM manual_balances WHERE name='SOL'`))[0].id as number;
    const insert = (target: string, balance: number | null, received: number, currency: string) =>
      ds.query(
        `INSERT INTO transfer_exchanges (transaction_id, target_kind, manual_balance_id, target_name, received, currency, type_before, needs_label_before, created_at)
         VALUES ($1,$2,$3,'x',$4,$5,'own_transfer',false,'2026-12-06T10:00:00Z')`,
        [tx, target, balance, received, currency],
      );
    // Only cash or a balance kept by hand; only a positive amount; cash is hryvnias with no balance.
    await expect(insert("jar", null, 1, "UAH")).rejects.toThrow();
    await expect(insert("manual", sol, 0, "USD")).rejects.toThrow();
    await expect(insert("cash", sol, 1, "UAH")).rejects.toThrow();
    await expect(insert("cash", null, 1, "USD")).rejects.toThrow();
    await insert("manual", sol, 10000, "USD");
    // One exchange per transfer.
    await expect(insert("cash", null, 1, "UAH")).rejects.toThrow();
    // A deleted balance leaves the exchange, without a balance; a deleted transfer takes its exchange with it.
    await ds.query(`DELETE FROM manual_balances WHERE id=$1`, [sol]);
    expect(await ds.query(`SELECT manual_balance_id, received::int AS received FROM transfer_exchanges`)).toEqual([{ manual_balance_id: null, received: 10000 }]);
    await ds.query(`DELETE FROM transactions WHERE id=$1`, [tx]);
    expect(await ds.query(`SELECT * FROM transfer_exchanges`)).toEqual([]);
    await ds.query(`INSERT INTO manual_balances (id, name, amount, currency, counts_as_own) VALUES ($1, 'SOL', 100500, 'USD', false)`, [sol]);
    await ds.query(
      `INSERT INTO transactions (id, external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, category, type_source, owner_rule_id, raw)
       VALUES ($2, 'p2p', $1, '2026-11-09T10:00:00Z', '2026-11-09', '545708****4563', -400000, -400000, 'own_transfer', 'own', 'owner', -1, '{}')`,
      [card, tx],
    );
    await insert("manual", sol, 10000, "USD");
    // The invariant is the database's: an exchanged transfer keeps the type that is no spending, and its owner's mark.
    await expect(ds.query(`UPDATE transactions SET type='person_transfer' WHERE id=$1`, [tx])).rejects.toThrow(/is an exchange/);
    await expect(ds.query(`UPDATE transactions SET type_source=NULL WHERE id=$1`, [tx])).rejects.toThrow(/is an exchange/);
    await ds.query(`UPDATE transactions SET category='own' WHERE id=$1`, [tx]);
    // A row that is not such a transfer cannot be given an exchange; every other row is typed as freely as before.
    const spend = (await ds.query(`SELECT id FROM transactions WHERE type='spend' ORDER BY id LIMIT 1`))[0].id as number;
    await expect(
      ds.query(
        `INSERT INTO transfer_exchanges (transaction_id, target_kind, target_name, received, currency, needs_label_before, created_at)
         VALUES ($1,'cash','x',1,'UAH',false,'2026-12-06T10:00:00Z')`,
        [spend],
      ),
    ).rejects.toThrow(/only a transfer between own accounts/);
    await ds.query(`UPDATE transactions SET type='person_transfer' WHERE id=$1`, [spend]);
    await ds.query(`UPDATE transactions SET type='spend' WHERE id=$1`, [spend]);

    // Down: the table goes with its rows, its triggers and their functions; every other table stays as it was.
    for (let i = migrations.indexOf(TransferExchanges1797379200000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT proname FROM pg_proc WHERE proname LIKE 'exchanged_transfer%' OR proname LIKE 'exchange_needs%'`)).toEqual([]);
    expect(await ds.query(`SELECT tgname FROM pg_trigger WHERE tgname LIKE 'exchange%'`)).toEqual([]);
    await ds.query(`UPDATE transactions SET type='person_transfer' WHERE id=$1`, [tx]);
    await ds.query(`UPDATE transactions SET type='own_transfer' WHERE id=$1`, [tx]);
    expect(await ds.query(`SELECT to_regclass('transfer_exchanges') AS t`)).toEqual([{ t: null }]);
    expect(await listTables(url)).toEqual(tables);
    expect(await dump(ds)).toEqual(was);
    await ds.destroy();
  });

  it("0046 marks every existing exchange as counted by the exchange itself and changes nothing else (О1в)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(ExchangeAlreadyCounted1797465600000)) });
    await before.initialize();
    await before.runMigrations();
    await fillOwnerAccounts((sql, args) => before.query(sql, args));
    const card = (await before.query(`SELECT id FROM accounts WHERE external_id='black'`))[0].id as number;
    const sol = (await before.query(`SELECT id FROM manual_balances WHERE name='SOL'`))[0].id as number;
    const transfer = async (q: DataSource, name: string): Promise<number> =>
      (
        await q.query(
          `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, category, type_source, raw)
           VALUES ($2, $1, '2026-11-09T10:00:00Z', '2026-11-09', '545708****4563', -400000, -400000, 'own_transfer', 'own', 'owner', '{}') RETURNING id`,
          [card, name],
        )
      )[0].id as number;
    const exchangeSql = (extra = "", value = "") =>
      `INSERT INTO transfer_exchanges (transaction_id, target_kind, manual_balance_id, target_name, received, currency, type_before, needs_label_before, created_at${extra})
       VALUES ($1,$2,$3,'x',$4,$5,'person_transfer',true,'2026-12-06T10:00:00Z'${value})`;
    // Exchanges made before the flag existed: each of them raised its target.
    await before.query(exchangeSql(), [await transfer(before, "p2p-1"), "manual", sol, 10000, "USD"]);
    await before.query(exchangeSql(), [await transfer(before, "p2p-2"), "cash", null, 150000, "UAH"]);
    const tables = await listTables(url);
    const dump = async (q: DataSource): Promise<Record<string, string[]>> => {
      const out: Record<string, string[]> = {};
      for (const t of tables) out[t] = ((await q.query(`SELECT row_to_json(x)::text AS r FROM ${t} x ORDER BY 1`)) as { r: string }[]).map((x) => x.r);
      return out;
    };
    const was = await dump(before);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(withoutLater(await listTables(url))).toEqual(withoutLater(tables));
    // Every column a row had is as it was; the new one says «the exchange raised its target», which is what happened.
    const now = await dump(ds);
    expect(now.transfer_exchanges!.map((r) => JSON.parse(r))).toEqual(was.transfer_exchanges!.map((r) => ({ ...JSON.parse(r), already_counted: false })));
    expect(withoutLaterColumns({ ...now, transfer_exchanges: [] })).toEqual(withoutLaterColumns({ ...was, transfer_exchanges: [] }));

    // A row written without naming the column is an ordinary exchange; the flag is never unknown.
    const third = await transfer(ds, "p2p-3");
    await ds.query(exchangeSql(), [third, "manual", sol, 5000, "USD"]);
    expect(await ds.query(`SELECT already_counted FROM transfer_exchanges WHERE transaction_id=$1`, [third])).toEqual([{ already_counted: false }]);
    await expect(ds.query(`UPDATE transfer_exchanges SET already_counted = NULL WHERE transaction_id=$1`, [third])).rejects.toThrow();
    // A balance kept by hand can be «уже учтено»; the cash wallet cannot — it is the sum of its changes.
    await ds.query(`UPDATE transfer_exchanges SET already_counted = true WHERE transaction_id=$1`, [third]);
    await expect(ds.query(`UPDATE transfer_exchanges SET already_counted = true WHERE target_kind = 'cash'`)).rejects.toThrow(/exchange_cash_not_already_counted/);
    await expect(ds.query(exchangeSql(", already_counted", ", true"), [await transfer(ds, "p2p-4"), "cash", null, 1, "UAH"])).rejects.toThrow(
      /exchange_cash_not_already_counted/,
    );
    await ds.query(`DELETE FROM transactions WHERE external_id IN ('p2p-3', 'p2p-4')`);

    // Down: the column and its check go; the rows and every other column stay.
    for (let i = migrations.indexOf(ExchangeAlreadyCounted1797465600000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await ds.query(`SELECT conname FROM pg_constraint WHERE conname = 'exchange_cash_not_already_counted'`)).toEqual([]);
    expect(
      await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'transfer_exchanges' AND column_name = 'already_counted'`),
    ).toEqual([]);
    expect(await listTables(url)).toEqual(tables);
    expect(await dump(ds)).toEqual(was);
    await ds.destroy();
  });
  it("0047 marks an income as once added where one is there, leaves a database without one unmarked and changes nothing else (ЯВ20а)", async () => {
    const at = async (fill: (q: DataSource) => Promise<void>) => {
      const url = await createTestDatabase();
      const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(IncomeAddedAt1797552000000)) });
      await before.initialize();
      await before.runMigrations();
      await fill(before);
      const tables = await listTables(url);
      const dump = async (q: DataSource): Promise<Record<string, string[]>> => {
        const out: Record<string, string[]> = {};
        for (const t of tables) out[t] = ((await q.query(`SELECT row_to_json(x)::text AS r FROM ${t} x ORDER BY 1`)) as { r: string }[]).map((x) => x.r);
        return out;
      };
      const was = await dump(before);
      await before.destroy();
      const ds = createDataSource(url);
      await ds.initialize();
      await ds.runMigrations();
      return { ds, url, tables, was, dump };
    };
    const settingsRow = (rows: string[]) => JSON.parse(rows[0]!) as Record<string, unknown>;

    // The owner's database: his incomes are there, so he is set up and the first launch never shows for him.
    const owner = await at((q) => fillOwnerAccounts((sql, args) => q.query(sql, args)));
    const now = await owner.dump(owner.ds);
    expect(settingsRow(now.settings!).income_added_at).not.toBeNull();
    expect(withoutLaterColumns(now)).toEqual(withoutLaterColumns(owner.was));
    expect(withoutLater(await listTables(owner.url))).toEqual(withoutLater(owner.tables));
    // Down: the column goes; every row is as it was.
    for (let i = migrations.indexOf(IncomeAddedAt1797552000000); i < migrations.length; i++) await owner.ds.undoLastMigration();
    expect(await owner.ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'settings' AND column_name = 'income_added_at'`)).toEqual([]);
    expect(await owner.dump(owner.ds)).toEqual(owner.was);
    await owner.ds.destroy();

    // A database with no income: nobody ever added one, so the mark stays empty.
    const empty = await at(async () => {});
    expect(settingsRow((await empty.dump(empty.ds)).settings!).income_added_at).toBeNull();
    await empty.ds.destroy();
  });

  it("0048 adds an empty table for the months settled before a switch and changes no existing row (ЯВ22а)", async () => {
    const url = await createTestDatabase();
    const before = new DataSource({ type: "postgres", url, migrations: migrations.slice(0, migrations.indexOf(PaymentSettledMonths1797638400000)) });
    await before.initialize();
    await before.runMigrations();
    await fillOwnerAccounts((sql, args) => before.query(sql, args));
    const series = (await before.query(`INSERT INTO recurring_payments (name, amount, currency, day_of_month, starts_on) VALUES ('Rent', 100000, 'UAH', 28, '2026-11-01') RETURNING id`))[0].id as number;
    await before.query(
      `INSERT INTO scheduled_payments (kind, name, amount, currency, due_on, paid_at, recurring_id)
       VALUES ('obligation','Rent',100000,'UAH','2026-11-28','2026-11-28T10:00:00Z',$1), ('obligation','Rent',100000,'UAH','2026-12-28',NULL,$1), ('obligation','Once',5000,'UAH','2026-12-20',NULL,NULL)`,
      [series],
    );
    await before.query(`INSERT INTO recurring_skips (recurring_id, due_on) VALUES ($1,'2027-01-28')`, [series]);
    const tables = await listTables(url);
    const dump = async (q: DataSource): Promise<Record<string, string[]>> => {
      const out: Record<string, string[]> = {};
      for (const t of tables) out[t] = ((await q.query(`SELECT row_to_json(x)::text AS r FROM ${t} x ORDER BY 1`)) as { r: string }[]).map((x) => x.r);
      return out;
    };
    const was = await dump(before);
    await before.destroy();

    const ds = createDataSource(url);
    await ds.initialize();
    await ds.runMigrations();
    expect(await listTables(url)).toEqual([...tables, "payment_settled_months"].sort());
    expect(await ds.query(`SELECT * FROM payment_settled_months`)).toEqual([]);
    expect(await dump(ds)).toEqual(was);

    // One row a month of a payment that exists; the rows go with it.
    const once = (await ds.query(`SELECT id FROM scheduled_payments WHERE name='Once'`))[0].id as number;
    const insert = (id: number) => ds.query(`INSERT INTO payment_settled_months (payment_id, due_on) VALUES ($1,'2027-01-20')`, [id]);
    await insert(once);
    await expect(insert(once)).rejects.toThrow();
    await expect(insert(9999)).rejects.toThrow();
    const row = (await ds.query(`DELETE FROM scheduled_payments WHERE id=$1 RETURNING id, kind, name, amount, currency, due_on::text AS due_on`, [once]))[0][0];
    expect(await ds.query(`SELECT * FROM payment_settled_months`)).toEqual([]);
    await ds.query(`INSERT INTO scheduled_payments (id, kind, name, amount, currency, due_on) VALUES ($1,$2,$3,$4,$5,$6)`, [row.id, row.kind, row.name, row.amount, row.currency, row.due_on]);
    await insert(once);

    // Down: the table goes with its rows; everything else stays as it was.
    for (let i = migrations.indexOf(PaymentSettledMonths1797638400000); i < migrations.length; i++) await ds.undoLastMigration();
    expect(await listTables(url)).toEqual(tables);
    expect(await dump(ds)).toEqual(was);
    await ds.destroy();
  });
});
