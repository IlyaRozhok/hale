import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { capitalDto, type CapitalDayDto } from "@hale/contracts";
import request from "supertest";
import { DataSource as DS, type DataSource } from "typeorm";
import { z } from "zod";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigratedDatabase, createTestApp, TEST_PASSWORD } from "./app";
import { BACKFILL_USAGE, backfillLines, parseBackfillArgs } from "../src/capital/backfill-command";
import { CapitalBackfillModule } from "../src/capital/backfill.module";
import { CapitalBackfillService, type BackfillReport } from "../src/capital/capital-backfill.service";
import { Clock } from "../src/time/clock";
import { TodayService } from "../src/today/today.service";

/**
 * Task К2: the owner's command fills the days of `capital_snapshots` from before the server kept them, worked back
 * from the operations. The check of what it restores is the server's own rows: the same history is first lived day by
 * day with the day fixed on each (real rows), then the past rows are deleted and the command must give back what was
 * in them for bank accounts, cash and loans. It only adds rows for days without one; it is not in the server's own
 * module tree; nothing else in the database moves.
 */

let app: INestApplication;
let cli: TestingModule;
let ds: DataSource;
let url: string;
let auth: string;
let seq = 0;

const http = () => app.getHttpServer();
const api = {
  get: (p: string) => request(http()).get(p).set("Authorization", auth),
  post: (p: string, b: object = {}) => request(http()).post(p).set("Authorization", auth).send(b),
  put: (p: string, b: object) => request(http()).put(p).set("Authorization", auth).send(b),
  del: (p: string) => request(http()).delete(p).set("Authorization", auth),
};
/** The server and the command are two module trees with a clock each: both are moved. */
const at = (iso: string) => {
  app.get(Clock).fixed = new Date(iso);
  cli.get(Clock).fixed = new Date(iso);
};
const D0 = "2026-10-30";
const D1 = "2026-10-31";
const D2 = "2026-11-01";
const D3 = "2026-11-02";
const D4 = "2026-11-03";

beforeAll(async () => {
  url = await createMigratedDatabase();
  ds = new DS({ type: "postgres", url });
  await ds.initialize();
  app = await createTestApp(url);
  // The command's own module tree, as src/capital/backfill.ts builds it.
  cli = await Test.createTestingModule({ imports: [CapitalBackfillModule.forRoot(url)] }).compile();
  await cli.init();
  const login = await request(http()).post("/auth/login").send({ password: TEST_PASSWORD, deviceName: "t" });
  auth = `Bearer ${login.body.token as string}`;
});
afterAll(async () => {
  await cli.close();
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
                         cash_start=NULL, cash_started_at=NULL, last_sync_at=NULL, last_contact_at=NULL, tracking_start='2026-10-01'`,
  );
  at(`${D4}T10:00:00Z`);
});
afterEach(() => {
  app.get(Clock).fixed = null;
  cli.get(Clock).fixed = null;
});

async function account(kind: string, balance: number, over: { creditLimit?: number; title?: string; currency?: string } = {}): Promise<number> {
  seq++;
  return (
    await ds.query(
      `INSERT INTO accounts (external_id, kind, currency, balance, credit_limit, title) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [`acc-${seq}`, kind, over.currency ?? "UAH", balance, over.creditLimit ?? 0, over.title ?? null],
    )
  )[0].id;
}
/** An operation the bank sent: the row, and the account's balance moved by it. */
async function op(accountId: number, amount: number, type: string, date: string, over: { at?: string; amountUah?: number } = {}): Promise<number> {
  seq++;
  const id = (
    await ds.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, raw)
       VALUES ($1,$2,$3,$4,'x',$5,$6,$7,'{}') RETURNING id`,
      [`tx-${seq}`, accountId, over.at ?? `${date}T08:00:00Z`, date, amount, over.amountUah ?? amount, type],
    )
  )[0].id as number;
  await ds.query(`UPDATE accounts SET balance = balance + $2 WHERE id=$1`, [accountId, amount]);
  return id;
}
const usd = (at: string, rate: number) => ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', $1, $2)`, [at, rate]);

interface Row {
  date: string; cards: number; fop: number; binance: number; cash: number; set_aside: number; credit_used: number; loans: number;
  items: unknown[]; written_at: Date; restored: boolean; carried: string[];
}
const rows = async (): Promise<Row[]> =>
  ds.query(
    `SELECT local_date::text AS date, cards::float8 AS cards, fop::float8 AS fop, binance::float8 AS binance, cash::float8 AS cash,
            set_aside::float8 AS set_aside, credit_used::float8 AS credit_used, loans::float8 AS loans, items, written_at, restored, carried
       FROM capital_snapshots ORDER BY local_date`,
  );
/** Every row as stored, to see that nothing at all moved. */
const raw = async (table = "capital_snapshots"): Promise<string[]> =>
  ((await ds.query(`SELECT row_to_json(c)::text AS r FROM ${table} c ORDER BY local_date`)) as { r: string }[]).map((x) => x.r);
/** What the command can work back, as a row holds it. */
const restorable = (r: Row) => ({ date: r.date, cards: r.cards, fop: r.fop, cash: r.cash, set_aside: r.set_aside, credit_used: r.credit_used, loans: r.loans });

const ensure = () => app.get(TodayService).ensureSnapshot();
/** The command as the owner runs it: its arguments read, the service of its own module tree, its printed lines. */
async function command(...argv: string[]): Promise<{ report: BackfillReport; lines: string[] }> {
  const args = parseBackfillArgs(argv);
  expect(args).not.toBeNull();
  const report = await cli.get(CapitalBackfillService).run(args!);
  return { report, lines: backfillLines(report) };
}
const days = async (from: string, to: string): Promise<CapitalDayDto[]> => {
  const r = await api.get(`/capital?from=${from}&to=${to}`).expect(200);
  expect(capitalDto.safeParse(r.body).success).toBe(true);
  return r.body.days;
};

/**
 * Five days lived one after another, the day fixed on each: a credit card that goes below zero and comes back, a fop
 * account, a jar, a dollar card, the cash wallet, loans taken and repaid, Binance and a deposit kept by hand.
 * Returns the five real rows as the server wrote them.
 */
async function history(): Promise<Row[]> {
  // Before the first day: the card holds 5 000 ₴ of its own over a 30 000 ₴ limit; 2 000 ₴ is still owed on an old loan.
  const black = await account("black", 3_500_000, { creditLimit: 3_000_000 });
  const fop = await account("fop", 1_000_000);
  const jar = await account("jar", 0, { title: "На отпуск" });
  const dollars = await account("white", 10_000, { currency: "USD" });
  await ds.query(`INSERT INTO manual_balances (name, amount, currency) VALUES ('Binance', 10000, 'USD')`);
  await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Депозит', 2000000, 'UAH', false)`);
  await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (300000, '2026-10-20', 100000)`);

  // 30 October: a purchase.
  at(`${D0}T10:00:00Z`);
  await usd(`${D0}T08:00:00Z`, 40);
  await op(black, -50_000, "spend", D0);
  await ensure();

  // 31 October: a large purchase takes the card under zero; income on fop; fop → jar; «Кредит до завтра»; the wallet starts.
  at(`${D1}T10:00:00Z`);
  await usd(`${D1}T08:00:00Z`, 41);
  await op(black, -900_000, "spend", D1);
  await op(fop, 2_000_000, "income", D1);
  await op(fop, -500_000, "own_transfer", D1);
  await op(jar, 500_000, "own_transfer", D1);
  const lent = await op(black, 300_000, "loan_in", D1);
  await ds.query(`INSERT INTO loans (amount, received_on, source_transaction_id, kind) VALUES (300000, $1, $2, 'short')`, [D1, lent]);
  await api.post("/cash/start", { amount: 100_000 }).expect(201);
  await ensure();

  // 1 November: a purchase at 00:30 Kyiv time (still 31 October in UTC); cash from an ATM, some spent; dollars come;
  // the short loan is repaid.
  at(`${D2}T10:00:00Z`);
  await usd(`${D2}T08:00:00Z`, 41.5);
  await op(black, -10_000, "spend", D2, { at: `${D1}T22:30:00Z` });
  await op(black, -200_000, "cash_out", D2, { at: `${D2}T09:00:00Z` });
  await api.post("/cash/operations", { kind: "spend", amount: 80_000, category: "groceries" }).expect(201);
  await op(dollars, 5_000, "income", D2, { amountUah: 207_500 });
  await op(black, -300_000, "debt_payment", D2);
  await ds.query(`UPDATE loans SET repaid_amount = amount, repaid_at = $1 WHERE kind='short'`, [`${D2}T09:30:00Z`]);
  await ensure();
  // A rate fetched at 00:30 Kyiv time on 2 November is not the rate of 1 November.
  await usd(`${D2}T22:30:00Z`, 99);

  // 2 November: money comes onto the card; jar → card; cash received; a loan from a person.
  at(`${D3}T10:00:00Z`);
  await usd(`${D3}T08:00:00Z`, 42);
  await op(black, 1_000_000, "income", D3);
  await op(jar, -200_000, "own_transfer", D3);
  await op(black, 200_000, "own_transfer", D3);
  await api.post("/cash/operations", { kind: "received", amount: 30_000 }).expect(201);
  await ds.query(`INSERT INTO loans (amount, received_on) VALUES (400000, $1)`, [D3]);
  await ensure();

  // 3 November, today: a purchase.
  at(`${D4}T10:00:00Z`);
  await usd(`${D4}T08:00:00Z`, 42.5);
  await op(black, -60_000, "spend", D4);
  await ensure();

  const real = await rows();
  // The history is what the comments say: the checks below compare against these rows.
  expect(real.map(restorable)).toEqual([
    { date: D0, cards: 450_000 + 400_000, fop: 1_000_000, cash: 0, set_aside: 2_000_000, credit_used: 0, loans: 200_000 },
    { date: D1, cards: -150_000 + 410_000, fop: 2_500_000, cash: 100_000, set_aside: 2_500_000, credit_used: 150_000, loans: 500_000 },
    { date: D2, cards: -660_000 + 622_500, fop: 2_500_000, cash: 220_000, set_aside: 2_500_000, credit_used: 660_000, loans: 200_000 },
    { date: D3, cards: 540_000 + 630_000, fop: 2_500_000, cash: 250_000, set_aside: 2_300_000, credit_used: 0, loans: 600_000 },
    { date: D4, cards: 480_000 + 637_500, fop: 2_500_000, cash: 250_000, set_aside: 2_300_000, credit_used: 0, loans: 600_000 },
  ]);
  expect(real.every((r) => !r.restored && r.carried.length === 0)).toBe(true);
  return real;
}
const forget = (...dates: string[]) => ds.query(`DELETE FROM capital_snapshots WHERE local_date = ANY($1::date[])`, [dates]);

describe("the command works the past days back from the earliest real row", () => {
  it("fills the days without a row with what a real row held for bank accounts, cash and loans, and marks them restored", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    const anchor = await raw();
    const limits = await raw("daily_snapshots");
    at(`${D4}T10:30:00Z`);

    const { report } = await command();
    // The earliest real row is today's: the anchor is today's figures of now (the same, nothing came since).
    expect(report).toMatchObject({ dryRun: false, anchor: { date: D4, real: false }, written: 4 });
    expect(report.days.map((d) => [d.date, d.kept])).toEqual([[D0, false], [D1, false], [D2, false], [D3, false]]);

    const now = await rows();
    expect(now.map((r) => r.date)).toEqual([D0, D1, D2, D3, D4]);
    expect(now.slice(0, 4).map(restorable)).toEqual(real.slice(0, 4).map(restorable));
    for (const r of now.slice(0, 4)) {
      expect(r).toMatchObject({ restored: true, carried: ["binance", "setAsideManual"], items: [] });
      // Binance has no history: the anchor's hryvnias, not what the day's rate would have given.
      expect(r.binance).toBe(real[4]!.binance);
      expect(r.written_at.toISOString()).toBe(`${D4}T10:30:00.000Z`);
    }
    expect(real[0]!.binance).not.toBe(real[4]!.binance);
    // The real row is as it was, byte for byte; the day's limits too.
    expect((await raw()).slice(4)).toEqual(anchor);
    expect(await raw("daily_snapshots")).toEqual(limits);
  });

  it("a second run adds nothing and changes nothing, even where a restored row no longer says what the command would", async () => {
    await history();
    await forget(D0, D1, D2, D3);
    await command();
    await ds.query(`UPDATE capital_snapshots SET cards = 1 WHERE local_date = $1`, [D1]);
    const was = await raw();

    at(`${D4}T11:00:00Z`);
    const { report, lines } = await command();
    expect(report.written).toBe(0);
    expect(report.days.map((d) => d.kept)).toEqual([true, true, true, true]);
    expect(lines.at(-1)).toBe("Записано дней: 0; уже были и не тронуты: 4.");
    expect(await raw()).toEqual(was);
  });

  it("--dry-run prints the days and their totals and writes nothing", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    const was = await raw();
    const limits = await raw("daily_snapshots");

    const { report, lines } = await command("--dry-run");
    expect(report).toMatchObject({ dryRun: true, written: 0 });
    expect(report.days.map((d) => ({ date: d.date, cards: d.parts.cards, cash: d.parts.cash, loans: d.parts.loans }))).toEqual(
      real.slice(0, 4).map((r) => ({ date: r.date, cards: r.cards, cash: r.cash, loans: r.loans })),
    );
    expect(lines[0]).toBe(`Опора: ${D4}, сегодняшний расчёт; строка за сегодня не пишется.`);
    // 31 October: cards 2 600 ₴, fop 25 000 ₴, cash 1 000 ₴, Binance carried at 4 250 ₴, set aside 25 000 ₴, loans 5 000 ₴.
    expect(lines[2]).toBe(
      `${D1}  всего 52\u00A0850\u00A0₴  карты 2\u00A0600\u00A0₴  ФОП 25\u00A0000\u00A0₴  наличные 1\u00A0000\u00A0₴  Binance 4\u00A0250\u00A0₴  отложено 25\u00A0000\u00A0₴  займы 5\u00A0000\u00A0₴  ` +
        `из них долг по кредитке 1\u00A0500\u00A0₴  перенесено без восстановления: Binance и свои ручные счета, отложенное на ручных счетах  [будет записан]`,
    );
    expect(lines.at(-1)).toBe("Пробный запуск: ничего не записано. Было бы записано дней: 4; уже есть и не будут тронуты: 0.");
    expect(await raw()).toEqual(was);
    expect(await raw("daily_snapshots")).toEqual(limits);
  });

  it("the anchor is the earliest real row, not today: later days and later operations do not move the past", async () => {
    const real = await history();
    await forget(D0, D1, D2);
    const kept = await raw();

    const { report, lines } = await command();
    expect(report).toMatchObject({ anchor: { date: D3, real: true }, written: 3 });
    expect(lines[0]).toBe(`Опора: ${D3}, самый ранний настоящий снимок.`);
    const now = await rows();
    expect(now.slice(0, 3).map(restorable)).toEqual(real.slice(0, 3).map(restorable));
    expect(now.slice(0, 3).every((r) => r.restored && r.binance === real[3]!.binance)).toBe(true);
    expect((await raw()).slice(3)).toEqual(kept);
  });

  it("a restored row is never worked back from: with real rows gone again, the anchor is the next real one", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    await command("--days=1");
    expect((await rows()).map((r) => [r.date, r.restored])).toEqual([[D3, true], [D4, false]]);
    const { report } = await command();
    expect(report.anchor).toEqual({ date: D4, real: false });
    expect(report.days.map((d) => [d.date, d.kept])).toEqual([[D0, false], [D1, false], [D2, false], [D3, true]]);
    expect((await rows()).slice(0, 4).map(restorable)).toEqual(real.slice(0, 4).map(restorable));
  });
});

describe("the earliest real row is today's", () => {
  it("an operation that came after the row's last write is not counted twice: the anchor is today's figures of now, not the stored row", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    const stored = await raw();
    // A 1 000 ₴ purchase arrives after the last tick; no tick has rewritten today's row yet when the command runs.
    at(`${D4}T10:20:00Z`);
    const black = (await ds.query(`SELECT id FROM accounts WHERE kind='black'`))[0].id as number;
    await op(black, -100_000, "spend", D4, { at: `${D4}T10:10:00Z` });
    at(`${D4}T10:25:00Z`);

    const { report, lines } = await command();
    expect(report).toMatchObject({ anchor: { date: D4, real: false }, written: 4 });
    expect(lines[0]).toBe(`Опора: ${D4}, сегодняшний расчёт; строка за сегодня не пишется.`);
    // The past is what the real rows held: 2 November cards 11 700 ₴, not 12 700 ₴.
    let now = await rows();
    expect(now.slice(0, 4).map(restorable)).toEqual(real.slice(0, 4).map(restorable));
    expect(now[3]!.cards).toBe(1_170_000);
    // Today's stored row is not touched by the command.
    expect((await raw()).slice(4)).toEqual(stored);

    // The next tick rewrites today: from 2 to 3 November the cards move by what really happened, 1 525 ₴ down.
    at(`${D4}T10:30:00Z`);
    await ensure();
    now = await rows();
    expect(now[4]).toMatchObject({ date: D4, cards: 1_017_500, restored: false });
    expect(now[4]!.cards - now[3]!.cards).toBe(-152_500);
  });

  it("fixing the day over a row marked restored makes it a real one, with nothing carried", async () => {
    await account("black", 4_000_000, { creditLimit: 3_000_000 });
    await ds.query(
      `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, written_at, restored, carried)
       VALUES ($1, 1, 2, 3, 4, 5, 6, 7, $2, true, '["binance","setAsideManual"]')`,
      [D4, `${D4}T09:00:00Z`],
    );
    await ensure();
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ date: D4, cards: 1_000_000, fop: 0, binance: 0, cash: 0, set_aside: 0, credit_used: 0, loans: 0, restored: false, carried: [] });
    expect(all[0]!.written_at.toISOString()).toBe(`${D4}T10:00:00.000Z`);
    expect(all[0]!.items).toEqual([{ group: "own", kind: "black", name: "Чёрная карта", uah: 1_000_000 }]);
  });
});

describe("with no real row yet", () => {
  it("the anchor is today's figures as fixing the day would store them; no row is written for today", async () => {
    const real = await history();
    await ds.query(`TRUNCATE capital_snapshots`);
    const limits = await raw("daily_snapshots");

    const { report, lines } = await command();
    expect(report).toMatchObject({ anchor: { date: D4, real: false }, written: 4 });
    expect(lines[0]).toBe(`Опора: ${D4}, сегодняшний расчёт; строка за сегодня не пишется.`);
    const now = await rows();
    expect(now.map((r) => r.date)).toEqual([D0, D1, D2, D3]);
    expect(now.map(restorable)).toEqual(real.slice(0, 4).map(restorable));
    expect(now.every((r) => r.restored && r.binance === real[4]!.binance)).toBe(true);
    expect(await raw("daily_snapshots")).toEqual(limits);

    // The server then fixes the day as always: a real row for today, the restored ones untouched.
    const restored = await raw();
    await ensure();
    expect((await rows()).map((r) => [r.date, r.restored])).toEqual([[D0, true], [D1, true], [D2, true], [D3, true], [D4, false]]);
    expect((await raw()).slice(0, 4)).toEqual(restored);
  });
});

describe("how far back", () => {
  it("not earlier than the earliest stored operation, and not earlier than the day tracking began", async () => {
    await history();
    await ds.query(`TRUNCATE capital_snapshots`);
    // Tracking began on 1 October, the earliest operation is of 30 October.
    expect((await command("--dry-run")).report.days.map((d) => d.date)).toEqual([D0, D1, D2, D3]);
    await ds.query(`UPDATE settings SET tracking_start = $1`, [D2]);
    expect((await command("--dry-run")).report.days.map((d) => d.date)).toEqual([D2, D3]);
  });

  it("--days=N goes back N days from the anchor at most", async () => {
    await history();
    await forget(D0, D1, D2, D3);
    const { report } = await command("--days=2");
    expect(report.written).toBe(2);
    expect((await rows()).map((r) => r.date)).toEqual([D2, D3, D4]);
  });

  it("with no operations there is nothing to restore", async () => {
    await account("black", 1_000_000);
    const { report, lines } = await command();
    expect(report).toMatchObject({ anchor: { date: D4, real: false }, days: [], written: 0 });
    expect(lines).toHaveLength(2);
    expect(await rows()).toEqual([]);
  });
});

/**
 * Task К2а (invented figures). A card with 9 000 ₴ after a purchase on 30 October; on 1 November 4 000 ₴ leave it to a
 * person who sells crypto; «Solana» is kept by hand out of own money and held 6 000 ₴ before. All the money was
 * 15 000 ₴ before the transfer and is 15 000 ₴ after the exchange is recorded.
 */
describe("exchanges into balances kept by hand", () => {
  async function bought(): Promise<{ card: number; solana: number; transfer: number }> {
    const card = await account("black", 950_000);
    const solana = (await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Solana', 600000, 'UAH', false) RETURNING id`))[0]
      .id as number;
    await op(card, -50_000, "spend", D0);
    const transfer = await op(card, -400_000, "person_transfer", D2);
    return { card, solana, transfer };
  }
  const exchange = (id: number, body: object) => api.put(`/transactions/${id}/exchange`, body).expect(200);
  const PLAIN = ["binance", "setAsideManual"];
  const MARKED = ["binance", "setAsideManual", "exchangeNotApplied"];
  const NONE = { binance: 0, setAside: 0 };
  const TAKEN = "по записям об обменах вычтено";

  it("the days before the transfer do not hold what the exchange brought: no fall on the day of the transfer, and the dry run says what was taken off", async () => {
    const { solana, transfer } = await bought();
    // Without the record the days before the transfer hold its money twice: on the card and inside the balance of now.
    await ds.query(`UPDATE manual_balances SET amount = 1000000 WHERE id = $1`, [solana]);
    expect((await command("--dry-run")).report.days.map((d) => d.total)).toEqual([1_900_000, 1_900_000, 1_500_000, 1_500_000]);
    await ds.query(`UPDATE manual_balances SET amount = 600000 WHERE id = $1`, [solana]);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    const { report, lines } = await command("--dry-run");
    expect(report.anchor).toEqual({ date: D4, real: false });
    expect(report.days.map((d) => [d.date, d.parts.cards, d.parts.setAside, d.total])).toEqual([
      [D0, 900_000, 600_000, 1_500_000],
      [D1, 900_000, 600_000, 1_500_000],
      [D2, 500_000, 1_000_000, 1_500_000],
      [D3, 500_000, 1_000_000, 1_500_000],
    ]);
    expect(report.days.map((d) => d.exchanged)).toEqual([{ binance: 0, setAside: 400_000 }, { binance: 0, setAside: 400_000 }, NONE, NONE]);
    expect(report.days.map((d) => d.carried)).toEqual([PLAIN, PLAIN, PLAIN, PLAIN]);
    expect(lines[1]).toBe(
      `${D0}  всего 15\u00A0000\u00A0₴  карты 9\u00A0000\u00A0₴  ФОП 0\u00A0₴  наличные 0\u00A0₴  Binance 0\u00A0₴  отложено 6\u00A0000\u00A0₴  займы 0\u00A0₴  ` +
        `из них долг по кредитке 0\u00A0₴  перенесено без восстановления: Binance и свои ручные счета, отложенное на ручных счетах  ` +
        `${TAKEN}: из Binance и своих ручных счетов 0\u00A0₴, из отложенного 4\u00A0000\u00A0₴  [будет записан]`,
    );
    // The day of the transfer and the days after it read as they did before К2а.
    expect(lines[3]).not.toContain(TAKEN);
    expect(await rows().then((r) => r.map((x) => x.date))).toEqual([D4]);

    // Written, the graph's days are level through the exchange, today's real row included.
    await command();
    const all = await days(D0, D4);
    expect(all.map((d) => [d.setAside, d.total])).toEqual([
      [600_000, 1_500_000], [600_000, 1_500_000], [1_000_000, 1_500_000], [1_000_000, 1_500_000], [1_000_000, 1_500_000],
    ]);
    expect(all.slice(0, 4).map((d) => d.carried)).toEqual([PLAIN, PLAIN, PLAIN, PLAIN]);
  });

  it("a balance that counts as own money gives it up from the Binance part; an amount in dollars leaves at the anchor's rate", async () => {
    const { transfer } = await bought();
    await usd(`${D0}T08:00:00Z`, 40);
    await usd(`${D4}T08:00:00Z`, 42);
    const own = (await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ('Кошелёк USDT', 5000, 'USD', true) RETURNING id`))[0]
      .id as number;
    await exchange(transfer, { target: "manual", balanceId: own, received: 10_000 });

    const { report } = await command("--dry-run");
    // $150 at 42 now; $50 at the same 42 before the transfer, though the rate of those days was 40.
    expect(report.days.map((d) => [d.parts.binance, d.parts.setAside])).toEqual([[210_000, 600_000], [210_000, 600_000], [630_000, 600_000], [630_000, 600_000]]);
    expect(report.days.map((d) => d.exchanged)).toEqual([{ binance: 420_000, setAside: 0 }, { binance: 420_000, setAside: 0 }, NONE, NONE]);
  });

  it("an exchange that was undone leaves no record and changes nothing", async () => {
    const { solana, transfer } = await bought();
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    await api.del(`/transactions/${transfer}/exchange`).expect(200);

    const { report, lines } = await command("--dry-run");
    expect(report.days.map((d) => [d.parts.setAside, d.exchanged, d.carried])).toEqual([0, 1, 2, 3].map(() => [600_000, NONE, PLAIN]));
    expect(lines.join("\n")).not.toContain(TAKEN);
  });

  it("an exchange into the cash wallet is not taken off anything: the wallet's own history already has it", async () => {
    const { transfer } = await bought();
    at(`${D1}T10:00:00Z`);
    await api.post("/cash/start", { amount: 100_000 }).expect(201);
    // Starting the wallet fixed that day; without its row the anchor is today's figures, as in the other checks.
    await forget(D1);
    at(`${D4}T10:00:00Z`);
    await exchange(transfer, { target: "cash", received: 400_000 });

    const { report } = await command("--dry-run");
    expect(report.days.map((d) => [d.parts.cards, d.parts.cash, d.parts.setAside, d.exchanged])).toEqual([
      [900_000, 0, 600_000, NONE],
      [900_000, 100_000, 600_000, NONE],
      [500_000, 500_000, 600_000, NONE],
      [500_000, 500_000, 600_000, NONE],
    ]);
    expect(report.days.map((d) => d.carried)).toEqual([PLAIN, PLAIN, PLAIN, PLAIN]);
  });

  it("the balance was deleted since: nothing is taken off, and the days before the transfer say so", async () => {
    const { solana, transfer } = await bought();
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    await ds.query(`DELETE FROM manual_balances WHERE id = $1`, [solana]);

    const { report, lines } = await command("--dry-run");
    expect(report.days.map((d) => [d.parts.setAside, d.exchanged])).toEqual([0, 1, 2, 3].map(() => [0, NONE]));
    expect(report.days.map((d) => d.carried)).toEqual([MARKED, MARKED, PLAIN, PLAIN]);
    expect(lines[1]).toContain("отложенное на ручных счетах, сумма более позднего обмена — не вычтена  [будет записан]");
    expect(lines[3]).not.toContain("не вычтена");
  });

  it("the balance was re-entered in another currency since: no rate is guessed, nothing is taken off, and the days say so", async () => {
    const { solana, transfer } = await bought();
    await usd(`${D4}T08:00:00Z`, 40);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    await ds.query(`UPDATE manual_balances SET currency = 'USD', amount = 25000 WHERE id = $1`, [solana]);

    const { report } = await command("--dry-run");
    expect(report.days.map((d) => [d.parts.setAside, d.exchanged])).toEqual([0, 1, 2, 3].map(() => [1_000_000, NONE]));
    expect(report.days.map((d) => d.carried)).toEqual([MARKED, MARKED, PLAIN, PLAIN]);
  });

  it("a real row as the anchor: an exchange recorded by its day is in the row and is taken off the days before the transfer", async () => {
    const { solana, transfer } = await bought();
    at(`${D3}T10:00:00Z`);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    at(`${D4}T10:00:00Z`);
    await ensure();
    expect((await rows()).map((r) => [r.date, r.set_aside])).toEqual([[D3, 1_000_000], [D4, 1_000_000]]);

    const { report } = await command();
    expect(report).toMatchObject({ anchor: { date: D3, real: true }, written: 3 });
    expect((await rows()).map((r) => [r.date, r.cards, r.set_aside, r.carried])).toEqual([
      [D0, 900_000, 600_000, PLAIN],
      [D1, 900_000, 600_000, PLAIN],
      [D2, 500_000, 1_000_000, PLAIN],
      [D3, 500_000, 1_000_000, []],
      [D4, 500_000, 1_000_000, []],
    ]);
  });

  it("a real row as the anchor, the exchange recorded after its day: the row was written before the balance was raised, so nothing is taken off and the days say so", async () => {
    const { solana, transfer } = await bought();
    at(`${D3}T10:00:00Z`);
    await ensure();
    at(`${D4}T10:00:00Z`);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
    expect((await rows()).map((r) => [r.date, r.set_aside])).toEqual([[D3, 600_000], [D4, 1_000_000]]);

    const { report } = await command("--dry-run");
    expect(report.anchor).toEqual({ date: D3, real: true });
    // The days join the anchor's row as it is: all the money before the transfer is what it was.
    expect(report.days.map((d) => [d.date, d.parts.cards, d.parts.setAside, d.total, d.exchanged])).toEqual([
      [D0, 900_000, 600_000, 1_500_000, NONE],
      [D1, 900_000, 600_000, 1_500_000, NONE],
      [D2, 500_000, 600_000, 1_100_000, NONE],
    ]);
    expect(report.days.map((d) => d.carried)).toEqual([MARKED, MARKED, PLAIN]);
  });

  // Task О1в (the owner's answer of 6 December 2026, «Да, поднял»): the balance was raised by hand for the purchase
  // before the anchor day, and the transfer is recorded as an exchange «уже учтено» afterwards.
  it("a real row as the anchor, an exchange «уже учтено» recorded after its day: the row already held the amount, so it is taken off the days before the transfer", async () => {
    const { solana, transfer } = await bought();
    await ds.query(`UPDATE manual_balances SET amount = 1000000 WHERE id = $1`, [solana]);
    at(`${D3}T10:00:00Z`);
    await ensure();
    at(`${D4}T10:00:00Z`);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000, alreadyCounted: true });
    // The record raised nothing: both rows hold the balance as the hand left it.
    expect((await rows()).map((r) => [r.date, r.set_aside])).toEqual([[D3, 1_000_000], [D4, 1_000_000]]);

    const { report, lines } = await command("--dry-run");
    expect(report.anchor).toEqual({ date: D3, real: true });
    expect(report.days.map((d) => [d.date, d.parts.cards, d.parts.setAside, d.total, d.exchanged])).toEqual([
      [D0, 900_000, 600_000, 1_500_000, { binance: 0, setAside: 400_000 }],
      [D1, 900_000, 600_000, 1_500_000, { binance: 0, setAside: 400_000 }],
      [D2, 500_000, 1_000_000, 1_500_000, NONE],
    ]);
    expect(report.days.map((d) => d.carried)).toEqual([PLAIN, PLAIN, PLAIN]);
    expect(lines[1]).toContain(`${TAKEN}: из Binance и своих ручных счетов 0\u00A0₴, из отложенного 4\u00A0000\u00A0₴  [будет записан]`);
    expect(lines[3]).not.toContain(TAKEN);

    // Written, the graph is level through the purchase, the real rows included.
    await command();
    expect((await days(D0, D4)).map((d) => d.total)).toEqual([1_500_000, 1_500_000, 1_500_000, 1_500_000, 1_500_000]);
  });

  it("an exchange «уже учтено» for a transfer after the anchor day: nothing is taken off and nothing is marked", async () => {
    const { card, solana } = await bought();
    at(`${D3}T10:00:00Z`);
    await ensure();
    at(`${D4}T10:00:00Z`);
    const late = await op(card, -100_000, "person_transfer", D4);
    await exchange(late, { target: "manual", balanceId: solana, received: 100_000, alreadyCounted: true });

    const { report, lines } = await command("--dry-run");
    expect(report.anchor).toEqual({ date: D3, real: true });
    expect(report.days.map((d) => [d.parts.setAside, d.exchanged, d.carried])).toEqual([0, 1, 2].map(() => [600_000, NONE, PLAIN]));
    expect(lines.join("\n")).not.toContain(TAKEN);
  });

  // The day an exchange was recorded is the Kyiv day of `created_at`, as the anchor's day is a Kyiv day. In November
  // Kyiv is two hours ahead of UTC: 21:30Z is 23:30 of the same Kyiv day, 22:30Z is 00:30 of the next one.
  describe("the day an exchange was recorded is the Kyiv day", () => {
    it("recorded at 23:30 Kyiv on the anchor day (21:30Z): it is in the anchor's row and is taken off", async () => {
      const { solana, transfer } = await bought();
      at(`${D3}T21:30:00Z`);
      await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
      at(`${D4}T10:00:00Z`);
      await ensure();
      expect((await rows()).map((r) => [r.date, r.set_aside])).toEqual([[D3, 1_000_000], [D4, 1_000_000]]);

      const { report } = await command("--dry-run");
      expect(report.anchor).toEqual({ date: D3, real: true });
      expect(report.days.map((d) => [d.date, d.parts.setAside, d.total, d.exchanged.setAside])).toEqual([
        [D0, 600_000, 1_500_000, 400_000],
        [D1, 600_000, 1_500_000, 400_000],
        [D2, 1_000_000, 1_500_000, 0],
      ]);
      expect(report.days.map((d) => d.carried)).toEqual([PLAIN, PLAIN, PLAIN]);
    });

    it("recorded at 00:30 Kyiv the day after the anchor day (22:30Z, still the anchor's date in UTC): after the anchor, so nothing is taken off and the days say so", async () => {
      const { solana, transfer } = await bought();
      at(`${D3}T10:00:00Z`);
      await ensure();
      at(`${D3}T22:30:00Z`);
      await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });
      expect(await ds.query(`SELECT (created_at AT TIME ZONE 'UTC')::date::text AS utc FROM transfer_exchanges`)).toEqual([{ utc: D3 }]);
      at(`${D4}T10:00:00Z`);
      await ensure();
      expect((await rows()).map((r) => [r.date, r.set_aside])).toEqual([[D3, 600_000], [D4, 1_000_000]]);

      const { report } = await command("--dry-run");
      expect(report.anchor).toEqual({ date: D3, real: true });
      expect(report.days.map((d) => [d.date, d.parts.setAside, d.total, d.exchanged.setAside])).toEqual([
        [D0, 600_000, 1_500_000, 0],
        [D1, 600_000, 1_500_000, 0],
        [D2, 600_000, 1_100_000, 0],
      ]);
      expect(report.days.map((d) => d.carried)).toEqual([MARKED, MARKED, PLAIN]);
    });
  });

  it("rows restored before the exchange was recorded are not rewritten: a second run leaves them and only reports what it would give", async () => {
    const { solana, transfer } = await bought();
    await command();
    const was = await raw();
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 });

    const { report, lines } = await command();
    expect(report.written).toBe(0);
    expect(report.days.map((d) => [d.kept, d.exchanged.setAside])).toEqual([[true, 400_000], [true, 400_000], [true, 0], [true, 0]]);
    expect(lines[1]).toContain(`${TAKEN}: из Binance и своих ручных счетов 0\u00A0₴, из отложенного 4\u00A0000\u00A0₴  [строка уже есть, не тронута]`);
    expect((await raw()).slice(0, 4)).toEqual(was);
  });
});

describe("GET /capital", () => {
  /** What an app from before К2 reads of a day: the fields of К1 and no others. */
  const olderReader = z.object({
    days: z.array(
      z.object({
        date: z.string(), cards: z.number(), fop: z.number(), binance: z.number(), cash: z.number(), setAside: z.number(), creditUsed: z.number(),
        loans: z.number(), total: z.number(), items: z.array(z.unknown()), writtenAt: z.string(),
      }),
    ),
  });

  it("marks the restored days and names what they carry; a real day reads as before, and an older reader still reads all of it", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    await command();

    const r = await api.get(`/capital?from=${D0}&to=${D4}`).expect(200);
    expect(olderReader.safeParse(r.body).success).toBe(true);
    const all = await days(D0, D4);
    expect(all.map((d) => [d.date, d.restored, d.carried])).toEqual([
      [D0, true, ["binance", "setAsideManual"]],
      [D1, true, ["binance", "setAsideManual"]],
      [D2, true, ["binance", "setAsideManual"]],
      [D3, true, ["binance", "setAsideManual"]],
      [D4, undefined, undefined],
    ]);
    // The real day has the keys it had in К1 and no others.
    expect(Object.keys(all[4]!).sort()).toEqual(["binance", "cards", "cash", "creditUsed", "date", "fop", "items", "loans", "setAside", "total", "writtenAt"]);
    // A restored day's total is the one rule over its parts: the card's debt once, the loans off.
    const d1 = all[1]!;
    expect(d1).toMatchObject({ cards: 260_000, fop: 2_500_000, cash: 100_000, setAside: 2_500_000, creditUsed: 150_000, loans: 500_000, items: [] });
    expect(d1.total).toBe(d1.cards + d1.fop + d1.binance + d1.cash + d1.setAside - d1.loans);
    expect(d1.binance).toBe(real[4]!.binance);
  });
});

describe("only the owner's command can do this", () => {
  it("the running server has no backfill service, and its jobs and reads restore nothing", async () => {
    expect(() => app.get(CapitalBackfillService)).toThrow();
    await history();
    await forget(D0, D1, D2, D3);
    await ensure();
    await api.get("/today").expect(200);
    await days(D0, D4);
    expect((await rows()).map((r) => r.date)).toEqual([D4]);
  });

  /** The entry file itself, as `pnpm --filter @hale/api capital:backfill` starts it; its clock is the real one. */
  const entry = async (...argv: string[]): Promise<{ code: number; out: string; err: string }> => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    try {
      const r = await promisify(execFile)(`${root}node_modules/.bin/tsx`, ["src/capital/backfill.ts", ...argv], {
        cwd: root,
        env: { ...process.env, DATABASE_URL: url },
      });
      return { code: 0, out: r.stdout, err: r.stderr };
    } catch (e) {
      const x = e as { code?: number; stdout?: string; stderr?: string };
      return { code: x.code ?? -1, out: x.stdout ?? "", err: x.stderr ?? "" };
    }
  };

  it("the entry file runs on its own: a dry run prints and writes nothing, a run writes, bad arguments stop before the database", async () => {
    const real = await history();
    await forget(D0, D1, D2, D3);
    const was = await raw();

    const bad = await entry("--days=many");
    expect(bad).toMatchObject({ code: 2, out: "" });
    expect(bad.err.trim()).toBe(BACKFILL_USAGE);
    expect(BACKFILL_USAGE).toContain("Запуск: backfill.ts [--days=N] [--dry-run]");
    expect(await raw()).toEqual(was);

    const dry = await entry("--dry-run");
    expect(dry.code, dry.err).toBe(0);
    const printed = dry.out.trim().split("\n");
    expect(printed).toHaveLength(6);
    expect(printed[0]).toBe(`Опора: ${D4}, самый ранний настоящий снимок.`);
    expect(printed[5]).toBe("Пробный запуск: ничего не записано. Было бы записано дней: 4; уже есть и не будут тронуты: 0.");
    expect(await raw()).toEqual(was);

    const run = await entry();
    expect(run.code, run.err).toBe(0);
    expect(run.out.trim().split("\n").at(-1)).toBe("Записано дней: 4; уже были и не тронуты: 0.");
    const now = await rows();
    expect(now.slice(0, 4).map(restorable)).toEqual(real.slice(0, 4).map(restorable));
    expect(now.map((r) => r.restored)).toEqual([true, true, true, true, false]);
    expect((await raw()).slice(4)).toEqual(was);
  }, 60_000);

  it("arguments that do not read give no options, so nothing runs", () => {
    expect(parseBackfillArgs([])).toEqual({ dryRun: false });
    expect(parseBackfillArgs(["--", "--days=30", "--dry-run"])).toEqual({ dryRun: true, days: 30 });
    for (const bad of [["--days"], ["--days=0"], ["--days=-3"], ["--days=1.5"], ["--days=abc"], ["--dryrun"], ["30"], ["--force"]]) {
      expect(parseBackfillArgs(bad), bad.join(" ")).toBeNull();
    }
  });
});
