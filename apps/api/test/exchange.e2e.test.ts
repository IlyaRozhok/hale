import type { INestApplication } from "@nestjs/common";
import type { CapitalDayDto, TransactionDto } from "@hale/contracts";
import request from "supertest";
import { DataSource as DS, type DataSource, type QueryRunner } from "typeorm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigratedDatabase, createTestApp, TEST_PASSWORD } from "./app";
import { walletChangesSql } from "../src/cash/wallet";
import type { TxType } from "../src/domain/classify";
import { type AccountKind, type LedgerRow, walletChange } from "../src/domain/ledger";
import { Clock } from "../src/time/clock";
import { LimitService } from "../src/today/limit.service";
import { TodayService } from "../src/today/today.service";
import { ReclassifyService } from "../src/transactions/reclassify.service";

/**
 * Task О1 (the owner's decision of 5 December 2026): «Обмен» about one outgoing transfer. The person says where the
 * value came back (the cash wallet or a balance kept by hand) and how much; the transfer stops being spending and the
 * target grows by what came. With one request: no dip in all the money (К1), no spending in the limit; when less came
 * than was given, all the money falls by exactly the difference. Changing moves what was added, undoing puts
 * everything back, the same request twice adds once; the recipient's other transfers and the answer about the
 * recipient are not touched; no past day's row moves.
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
  put: (p: string, b: object = {}) => request(http()).put(p).set("Authorization", auth).send(b),
  patch: (p: string, b: object = {}) => request(http()).patch(p).set("Authorization", auth).send(b),
  del: (p: string) => request(http()).delete(p).set("Authorization", auth),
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
              payment_links, notifications_log, ledger_checks
     RESTART IDENTITY CASCADE`,
  );
  await ds.query(
    `UPDATE settings SET lifestyle_cap=100000000, food_floor=45000, tax_rate_bp=600, esv_quarter=0, limit_visual='mercury',
                         cash_start=NULL, cash_started_at=NULL, cash_counted_at=NULL, last_sync_at=NULL, last_contact_at=NULL, tracking_start='2026-01-01'`,
  );
  await ds.query(`INSERT INTO fx_rates (currency, fetched_at, rate) VALUES ('USD', '2026-10-30T08:00:00Z', 40)`);
  at(`${TODAY}T10:00:00Z`);
});
afterEach(() => {
  clock.fixed = null;
});

async function account(kind: string, balance: number, over: { creditLimit?: number; iban?: string } = {}): Promise<number> {
  seq++;
  return (
    await ds.query(
      `INSERT INTO accounts (external_id, kind, currency, balance, credit_limit, iban) VALUES ($1,$2,'UAH',$3,$4,$5) RETURNING id`,
      [`acc-${seq}`, kind, balance, over.creditLimit ?? 0, over.iban ?? null],
    )
  )[0].id;
}
const setBalance = (id: number, balance: number) => ds.query(`UPDATE accounts SET balance=$2 WHERE id=$1`, [id, balance]);
const SELLER = "545708****4563";
async function tx(
  accountId: number,
  amount: number,
  type: string | null,
  over: { date?: string; time?: string; description?: string; needsLabel?: boolean; counterIban?: string } = {},
): Promise<number> {
  seq++;
  const date = over.date ?? TODAY;
  return (
    await ds.query(
      `INSERT INTO transactions (external_id, account_id, occurred_at, local_date, description, amount, amount_uah, type, category, needs_label, mcc, counter_iban, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7,'transfer',$8,4829,$9,'{}') RETURNING id`,
      [`tx-${seq}`, accountId, `${date}T${over.time ?? "08:00:00"}Z`, date, over.description ?? SELLER, amount, type, over.needsLabel ?? false, over.counterIban ?? null],
    )
  )[0].id;
}
async function balance(name: string, amount: number, currency = "USD", own = false): Promise<number> {
  return (await ds.query(`INSERT INTO manual_balances (name, amount, currency, counts_as_own) VALUES ($1,$2,$3,$4) RETURNING id`, [name, amount, currency, own]))[0].id;
}
const balances = async (): Promise<Record<string, number>> =>
  Object.fromEntries(((await ds.query(`SELECT name, amount::float8 AS amount FROM manual_balances ORDER BY id`)) as { name: string; amount: number }[]).map((b) => [b.name, b.amount]));
const wallet = async (): Promise<number> => (await api.get("/cash").expect(200)).body.balance as number;
/** The cash wallet started at 08:00 Kyiv today with `amount` in it; the test's transfers happen at 10:00 Kyiv. */
async function startWallet(amount: number): Promise<void> {
  at(`${TODAY}T06:00:00Z`);
  await api.post("/cash/start", { amount }).expect(201);
  at(`${TODAY}T10:00:00Z`);
}

const ensure = () => app.get(TodayService).ensureSnapshot();
const refix = () => app.get(LimitService).invalidate("settings");
const day = async (date = TODAY): Promise<CapitalDayDto> => (await api.get(`/capital?from=${date}&to=${date}`).expect(200)).body.days[0];
interface LimitParts { own: number; borrowed: number; free: number; dailyLimit: number }
const limitParts = async (): Promise<LimitParts> =>
  ((await ds.query(`SELECT parts FROM daily_snapshots WHERE local_date=$1`, [TODAY])) as { parts: LimitParts }[])[0]!.parts;
const dump = async (table: string, order: string): Promise<string[]> =>
  ((await ds.query(`SELECT row_to_json(x)::text AS r FROM ${table} x ORDER BY ${order}`)) as { r: string }[]).map((x) => x.r);
const limitRows = () => dump("daily_snapshots", "local_date");
const capitalRows = () => dump("capital_snapshots", "local_date");
/** Everything an exchange may touch, as stored. */
const everything = async () => ({
  transactions: await dump("transactions", "id"),
  balances: await dump("manual_balances", "id"),
  limit: await limitRows(),
  capital: await capitalRows(),
  rules: await dump("rules", "id"),
  cards: await dump("cash_cards", "counter_key, from_at"),
  exchanges: await dump("transfer_exchanges", "transaction_id"),
  wallet: await wallet(),
});
const exchange = (id: number, body: object) => api.put(`/transactions/${id}/exchange`, body);
const undo = (id: number) => api.del(`/transactions/${id}/exchange`);
const row = async (id: number): Promise<TransactionDto> =>
  ((await api.get("/transactions?limit=200").expect(200)).body.items as TransactionDto[]).find((t) => t.id === id)!;
const spentToday = async (): Promise<number> => {
  const s = (await api.get("/today").expect(200)).body.state as { dailyLimit: number; leftToday: number };
  return s.dailyLimit - s.leftToday;
};

/** The owner's day of К1: a card ₴10,000 into its ₴30,000 limit, Solana $500 at ₴40 set aside, ₴5,000 left of a loan. */
async function ownersDay(): Promise<{ card: number; solana: number }> {
  const card = await account("black", 2_000_000, { creditLimit: 3_000_000 });
  const solana = await balance("Solana", 50_000);
  await ds.query(`INSERT INTO loans (amount, received_on, repaid_amount) VALUES (800000, '2026-10-20', 300000)`);
  return { card, solana };
}
/** ₴4,000 leave the card to a person who sells Solana. */
async function p2p(card: number, over: Parameters<typeof tx>[3] = {}): Promise<number> {
  const id = await tx(card, -400_000, "person_transfer", { needsLabel: true, ...over });
  await ds.query(`UPDATE accounts SET balance = balance - 400000 WHERE id=$1`, [card]);
  return id;
}

describe("the owner's one-point check through «Обмен»", () => {
  it("₴4,000 for $100 of Solana at ₴40: all the money is the same right after the one request, with no dip in between", async () => {
    const { card, solana } = await ownersDay();
    await ensure();
    const before = await day();
    expect(before).toMatchObject({ cards: -1_000_000, fop: 0, binance: 0, cash: 0, setAside: 2_000_000, creditUsed: 1_000_000, loans: 500_000, total: 500_000 });

    const transfer = await p2p(card);
    const r = await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(r.body).toMatchObject({
      id: transfer, type: "own_transfer", category: "own", needsLabel: false, inLimit: false, exchange: null,
      exchangeTo: { target: "manual", balanceId: solana, name: "Solana", received: 10_000, currency: "USD", counted: true },
    });

    // The day's row of all the money was replaced by the same request: nothing else ran in between.
    const after = await day();
    expect(after).toMatchObject({ cards: -1_400_000, setAside: 2_400_000, creditUsed: 1_400_000, loans: 500_000, total: 500_000 });
    expect(after.total).toBe(before.total);
    expect(await capitalRows()).toHaveLength(1);
    // The loan is as it was; the card's debt is inside own money once, and own money is the limit's.
    expect(after.loans).toBe(before.loans);
    expect(after.cards + after.fop + after.binance + after.cash).toBe((await limitParts()).own);
    expect(after.total).toBe(after.cards + after.fop + after.binance + after.cash + after.setAside - after.loans);
    expect(after.items).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: -1_400_000 },
      { group: "setAside", kind: "manual", name: "Solana", uah: 2_400_000 },
    ]);
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect(await ds.query(`SELECT amount::float8 AS amount, repaid_amount::float8 AS repaid FROM loans`)).toEqual([{ amount: 800_000, repaid: 300_000 }]);
  });

  it("the limit treats it as a transfer between own accounts: nothing is spent, and the day's limit row is the one «Это мой счёт» gives", async () => {
    const { card, solana } = await ownersDay();
    await ensure();
    const transfer = await p2p(card);
    // Left as it came, the transfer is today's spending.
    expect(await spentToday()).toBe(400_000);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await spentToday()).toBe(0);
    const exchanged = await limitRows();
    expect((await limitParts()).own).toBe(-1_400_000);

    // The earlier way: the type «Между своими» by hand, and the day fixed afresh.
    await undo(transfer).expect(200);
    await api.patch(`/transactions/${transfer}`, { type: "own_transfer" }).expect(200);
    await refix();
    expect(await limitRows()).toEqual(exchanged);
  });

  it("into a balance that is own money (Binance) the limit is the one of a day without the transfer", async () => {
    const card = await account("white", 1_000_000);
    const binance = await balance("Binance", 20_000, "USD", true);
    await ensure();
    const without = await limitRows();
    const before = await day();

    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: binance, received: 10_000 }).expect(200);
    expect(await limitRows()).toEqual(without);
    expect(await spentToday()).toBe(0);
    expect(await day()).toMatchObject({ cards: 600_000, binance: 1_200_000, total: before.total });
  });

  it("less came than was given (₴4,000 for $90 at ₴40): all the money falls by exactly ₴400", async () => {
    const { card, solana } = await ownersDay();
    await ensure();
    const before = await day();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 9_000 }).expect(200);
    const after = await day();
    expect(after).toMatchObject({ cards: -1_400_000, setAside: 2_360_000, loans: 500_000 });
    expect(after.total).toBe(before.total - 40_000);
    // Still no spending: the cost of the exchange is in all the money, not in the day's limit.
    expect(await spentToday()).toBe(0);
  });

  it("a friend's ₴1,500 of cash for ₴1,500 by card: the wallet grows by it, the limit and all the money stay", async () => {
    const card = await account("white", 1_000_000);
    await startWallet(50_000);
    await ensure();
    const without = await limitRows();
    const before = await day();
    expect(before).toMatchObject({ cards: 1_000_000, cash: 50_000, total: 1_050_000 });

    const transfer = await tx(card, -150_000, "person_transfer", { description: "Оля К." });
    await setBalance(card, 850_000);
    const r = await exchange(transfer, { target: "cash", received: 150_000 }).expect(200);
    expect(r.body).toMatchObject({
      type: "own_transfer", inLimit: false, cashOut: null,
      exchangeTo: { target: "cash", balanceId: null, name: "Наличные", received: 150_000, currency: "UAH", counted: true },
    });
    expect(await wallet()).toBe(200_000);
    expect(await limitRows()).toEqual(without);
    expect(await spentToday()).toBe(0);
    const after = await day();
    expect(after).toMatchObject({ cards: 850_000, cash: 200_000, total: 1_050_000 });
    expect(after.total).toBe(before.total);
  });
});

describe("undo", () => {
  it("puts back everything, byte for byte: the transfer, the balance, the wallet, the day's limit row and the day's money", async () => {
    const { card, solana } = await ownersDay();
    await startWallet(50_000);
    const transfer = await p2p(card);
    await refix();
    const was = await everything();
    expect(was.exchanges).toEqual([]);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await everything()).not.toEqual(was);
    const back = await undo(transfer).expect(200);
    expect(back.body).toMatchObject({ id: transfer, type: "person_transfer", needsLabel: true, exchangeTo: null });
    expect(await everything()).toEqual(was);

    await exchange(transfer, { target: "cash", received: 380_000 }).expect(200);
    expect(await wallet()).toBe(430_000);
    await undo(transfer).expect(200);
    expect(await everything()).toEqual(was);
  });

  it("of a transfer that is no exchange changes nothing; twice is once", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    await refix();
    const was = await everything();
    await undo(transfer).expect(200);
    expect(await everything()).toEqual(was);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await undo(transfer).expect(200);
    await undo(transfer).expect(200);
    expect(await everything()).toEqual(was);
  });
});

describe("change", () => {
  it("another target moves the amount: the first one loses exactly what it got", async () => {
    const { card, solana } = await ownersDay();
    const deposit = await balance("Депозит", 1_000_000, "UAH");
    await startWallet(50_000);
    const transfer = await p2p(card);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 60_000, Депозит: 1_000_000 });

    const moved = await exchange(transfer, { target: "manual", balanceId: deposit, received: 400_000 }).expect(200);
    expect(moved.body.exchangeTo).toEqual({ target: "manual", balanceId: deposit, name: "Депозит", received: 400_000, currency: "UAH", counted: true, alreadyCounted: false });
    expect(await balances()).toEqual({ Solana: 50_000, Депозит: 1_400_000 });

    await exchange(transfer, { target: "cash", received: 400_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 50_000, Депозит: 1_000_000 });
    expect(await wallet()).toBe(450_000);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 9_500 }).expect(200);
    expect(await balances()).toEqual({ Solana: 59_500, Депозит: 1_000_000 });
    expect(await wallet()).toBe(50_000);
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges`)).toEqual([{ n: 1 }]);
  });

  it("another amount on the same target replaces the earlier one, and the day's money follows at once", async () => {
    const { card, solana } = await ownersDay();
    await ensure();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 9_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 59_000 });
    expect((await day()).setAside).toBe(2_360_000);
  });

  it("an undo after changes gives the row back as the first exchange found it", async () => {
    const { card, solana } = await ownersDay();
    await startWallet(0);
    const transfer = await p2p(card);
    await refix();
    const was = await everything();
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await exchange(transfer, { target: "cash", received: 400_000 }).expect(200);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 7_000 }).expect(200);
    await undo(transfer).expect(200);
    expect(await everything()).toEqual(was);
  });
});

describe("the same request twice", () => {
  it("adds once, in turn and at the same moment", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    const body = { target: "manual", balanceId: solana, received: 10_000 };
    const first = await exchange(transfer, body).expect(200);
    const once = await everything();
    const second = await exchange(transfer, body).expect(200);
    expect(second.body).toEqual(first.body);
    expect(await everything()).toEqual(once);
    expect(await balances()).toEqual({ Solana: 60_000 });

    await undo(transfer).expect(200);
    const both = await Promise.all([exchange(transfer, body), exchange(transfer, body), exchange(transfer, body)]);
    expect(both.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges`)).toEqual([{ n: 1 }]);
  });

  it("cash twice is one wallet change", async () => {
    const card = await account("white", 1_000_000);
    await startWallet(50_000);
    const transfer = await tx(card, -150_000, "person_transfer");
    await exchange(transfer, { target: "cash", received: 150_000 }).expect(200);
    await exchange(transfer, { target: "cash", received: 150_000 }).expect(200);
    expect(await wallet()).toBe(200_000);
  });
});

describe("a balance changed by hand after the exchange", () => {
  async function exchanged(): Promise<{ transfer: number; solana: number }> {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    return { transfer, solana };
  }

  it("keeps the hand's figure: nothing writes over it, and the same request again adds nothing", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 75_000 }).expect(200);
    await refix();
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 75_000 });
    // Lowered by hand below what the exchange added: the same request again still does nothing at all.
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 4_000 }).expect(200);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 4_000 });
  });

  it("an undo takes off the exchange's own amount and leaves the rest of the hand edit", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 75_000 }).expect(200);
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 65_000 });
  });

  it("an undo never takes the balance below zero", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 4_000 }).expect(200);
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 0 });
    expect((await row(transfer)).type).toBe("person_transfer");
  });

  it("the same request after the balance was re-entered in another currency adds nothing; another amount is recorded in the balance's currency of now and still adds nothing", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 2_400_000, currency: "UAH" }).expect(200);
    await refix();
    const same = await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 2_400_000 });
    // The exchange is still the one made in dollars.
    expect(same.body.exchangeTo).toMatchObject({ received: 10_000, currency: "USD" });
    const before = await day();

    // A changed amount: the 24,000 hryvnias entered by hand already hold what this transfer brought, and the old
    // dollars cannot be taken off hryvnias. The exchange is recorded anew and the balance is not raised a second time.
    const changed = await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 }).expect(200);
    expect(changed.body.exchangeTo).toMatchObject({ received: 400_000, currency: "UAH", counted: true });
    expect(await balances()).toEqual({ Solana: 2_400_000 });
    expect(await day()).toEqual(before);
    // From here it is an exchange in the balance's currency like any other: another amount moves the difference,
    // and an undo takes off exactly what is recorded.
    await exchange(transfer, { target: "manual", balanceId: solana, received: 500_000 }).expect(200);
    expect(await balances()).toEqual({ Solana: 2_500_000 });
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 2_000_000 });
  });

  it("re-entered in another currency, a changed amount, then an undo: exactly the recorded amount leaves", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 2_400_000, currency: "UAH" }).expect(200);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 400_000 }).expect(200);
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 2_000_000 });
    expect((await row(transfer)).exchangeTo).toBeNull();
  });

  it("a balance re-entered in another currency is left alone by an undo", async () => {
    const { transfer, solana } = await exchanged();
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 2_400_000, currency: "UAH" }).expect(200);
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 2_400_000 });
  });

  it("a deleted balance leaves the exchange: still no spending, named as it was, and an undo gives the row back", async () => {
    const { transfer, solana } = await exchanged();
    await api.del(`/plan/manual-balances/${solana}`).expect(200);
    const t = await row(transfer);
    expect(t).toMatchObject({ type: "own_transfer", inLimit: false, exchangeTo: { target: "manual", balanceId: null, name: "Solana", received: 10_000, currency: "USD", counted: false } });
    const back = await undo(transfer).expect(200);
    expect(back.body).toMatchObject({ type: "person_transfer", needsLabel: true, exchangeTo: null });
    expect(await balances()).toEqual({});
  });
});

describe("«Это мой счёт» and the answer about the recipient", () => {
  /** Two transfers to one seller, both answered «Это мой счёт». */
  async function answered(): Promise<{ first: number; second: number; solana: number; key: string }> {
    const { card, solana } = await ownersDay();
    const first = await p2p(card, { date: YESTERDAY });
    const second = await p2p(card);
    const key = (await row(second)).counterKey;
    expect((await api.post("/recipients/label", { counterKey: key, label: "own_account" }).expect(201)).body.updated).toBe(2);
    return { first, second, solana, key };
  }
  const stored = async (id: number) =>
    (await ds.query(`SELECT type, category, type_source, owner_rule_id, needs_label FROM transactions WHERE id=$1`, [id]))[0] as {
      type: string; category: string; type_source: string; owner_rule_id: number | null; needs_label: boolean;
    };

  it("a transfer already answered «Это мой счёт» becomes an exchange; the recipient's other transfer and the answer stay", async () => {
    const { first, second, solana, key } = await answered();
    const other = await dump("transactions", "id").then((rows) => rows.find((r) => (JSON.parse(r) as { id: number }).id === first));
    const rules = await dump("rules", "id");
    const was = await stored(second);
    expect(was).toMatchObject({ type: "own_transfer", type_source: "owner" });
    expect(was.owner_rule_id).toBeGreaterThan(0);

    const r = await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(r.body).toMatchObject({ type: "own_transfer", recipientLabel: "own_account", exchangeTo: { name: "Solana", received: 10_000 } });
    expect(await balances()).toEqual({ Solana: 60_000 });
    // The recipient-wide answer and its other transfer are exactly as they were.
    expect(await dump("rules", "id")).toEqual(rules);
    expect((await dump("transactions", "id")).find((x) => (JSON.parse(x) as { id: number }).id === first)).toBe(other);
    expect((await row(first)).exchangeTo).toBeNull();
    expect((await api.get(`/recipients/${key}`).expect(200)).body).toMatchObject({ label: "own_account", count: 2 });

    // Undone, it is under the recipient's answer again, as it was.
    await undo(second).expect(200);
    expect(await stored(second)).toEqual(was);
    expect(await balances()).toEqual({ Solana: 50_000 });
  });

  it("a new answer about the recipient leaves the exchanged transfer an exchange, and retypes the rest", async () => {
    const { first, second, solana, key } = await answered();
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect((await api.post("/recipients/label", { counterKey: key, label: "one_off" }).expect(201)).body.updated).toBe(1);
    expect((await stored(first)).type).toBe("person_transfer");
    expect(await row(second)).toMatchObject({ type: "own_transfer", inLimit: false, exchangeTo: { name: "Solana" } });
    expect(await balances()).toEqual({ Solana: 60_000 });

    // Undone now, it follows the answer of now rather than the one that was changed meanwhile.
    const back = await undo(second).expect(200);
    expect(back.body).toMatchObject({ type: "person_transfer", exchangeTo: null, inLimit: true });
    expect(await balances()).toEqual({ Solana: 50_000 });
  });

  it("a deleted answer leaves the exchanged transfer; undone after it, the transfer is recognised afresh", async () => {
    const { first, second, solana } = await answered();
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    const rule = ((await api.get("/rules").expect(200)).body as { id: number }[])[0]!.id;
    expect((await api.del(`/rules/${rule}`).expect(200)).body.updated).toBe(1);
    expect((await stored(first)).type_source).not.toBe("owner");
    expect(await row(second)).toMatchObject({ type: "own_transfer", exchangeTo: { name: "Solana" } });

    await undo(second).expect(200);
    const now = await stored(second);
    expect(now.type_source).not.toBe("owner");
    expect(now.owner_rule_id).toBeNull();
    expect(now.type).toBe((await stored(first)).type);
  });

  it("typed «Между своими» by hand with no rule behind it, and the recipient answered since: undone, it follows that answer instead of the stale type", async () => {
    const { card, solana } = await ownersDay();
    const first = await p2p(card, { date: YESTERDAY });
    const second = await p2p(card);
    await api.patch(`/transactions/${second}`, { type: "own_transfer" }).expect(200);
    expect(await stored(second)).toMatchObject({ type: "own_transfer", type_source: "owner", owner_rule_id: null });
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    const key = (await row(first)).counterKey;
    await api.post("/recipients/label", { counterKey: key, label: "one_off" }).expect(201);

    const back = await undo(second).expect(200);
    expect(back.body).toMatchObject({ type: "person_transfer", exchangeTo: null, inLimit: true, recipientLabel: "one_off" });
    expect(await balances()).toEqual({ Solana: 50_000 });
  });

  it("an answer about the recipient that was already there when the row was typed by hand does not take the hand's type on undo", async () => {
    const { card, solana } = await ownersDay();
    await p2p(card, { date: YESTERDAY });
    const second = await p2p(card);
    const key = (await row(second)).counterKey;
    await api.post("/recipients/label", { counterKey: key, label: "one_off" }).expect(201);
    await api.patch(`/transactions/${second}`, { type: "own_transfer" }).expect(200);
    const was = await stored(second);
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await undo(second).expect(200);
    expect(await stored(second)).toEqual(was);
  });

  it("«Применить ко всем похожим» from another transfer does not reach an exchanged one", async () => {
    const { first, second, solana } = await answered();
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect((await api.get(`/transactions/${first}/similar?type=person_transfer`).expect(200)).body.count).toBe(1);
    expect((await api.patch(`/transactions/${first}`, { type: "person_transfer", applyToSimilar: true }).expect(200)).body.updated).toBe(1);
    expect(await row(second)).toMatchObject({ type: "own_transfer", exchangeTo: { name: "Solana" } });
    expect(await balances()).toEqual({ Solana: 60_000 });
  });

  it("a type given by hand to the exchanged transfer ends the exchange: the balance loses what it got and the day is fixed afresh", async () => {
    const { second, solana } = await answered();
    await ensure();
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect((await day()).setAside).toBe(2_400_000);
    const r = await api.patch(`/transactions/${second}`, { type: "person_transfer" }).expect(200);
    expect(r.body.transaction).toMatchObject({ type: "person_transfer", exchangeTo: null, inLimit: true });
    expect(await balances()).toEqual({ Solana: 50_000 });
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges`)).toEqual([{ n: 0 }]);
    expect((await day()).setAside).toBe(2_000_000);
  });

  it("a category alone leaves the exchange as it is", async () => {
    const { second, solana } = await answered();
    await exchange(second, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await api.patch(`/transactions/${second}`, { category: "cafe" }).expect(200);
    expect(await row(second)).toMatchObject({ type: "own_transfer", exchangeTo: { name: "Solana" } });
    expect(await balances()).toEqual({ Solana: 60_000 });
  });

  it("a type given by hand to an exchanged transfer that carries a kept «не USDC» answer ends the exchange and the answer, with no error", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    // The app asks «Это вывод с Binance?» only about incoming rows; the route itself takes any row.
    await api.post(`/plan/transactions/${transfer}/not-usdc`).expect(201);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await ensure();

    const edited = await api.patch(`/transactions/${transfer}`, { type: "person_transfer" }).expect(200);
    expect(edited.body.transaction).toMatchObject({ type: "person_transfer", inLimit: true, exchangeTo: null });
    expect(await balances()).toEqual({ Solana: 50_000 });
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges`)).toEqual([{ n: 0 }]);
    expect(await ds.query(`SELECT count(*)::int AS n FROM cash_answers`)).toEqual([{ n: 0 }]);
    expect(await spentToday()).toBe(400_000);
  });

  it("the same answer given while the transfer is an exchange: an undo of the exchange leaves the row a transfer again, and a type by hand ends the exchange", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await api.post(`/plan/transactions/${transfer}/not-usdc`).expect(201);
    expect(await row(transfer)).toMatchObject({ type: "own_transfer", inLimit: false, exchangeTo: { name: "Solana" } });
    await undo(transfer).expect(200);
    expect(await row(transfer)).toMatchObject({ type: "person_transfer", exchangeTo: null });
    expect(await balances()).toEqual({ Solana: 50_000 });

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await api.patch(`/transactions/${transfer}`, { type: "spend" }).expect(200);
    expect(await row(transfer)).toMatchObject({ type: "spend", inLimit: true, exchangeTo: null });
    expect(await balances()).toEqual({ Solana: 50_000 });
  });

  it("a transfer to «my card at another bank» answered «снял наличными»: the exchange replaces that cash for this one transfer, and an undo gives it back", async () => {
    const { card, solana } = await ownersDay();
    await startWallet(50_000);
    const earlier = await tx(card, -100_000, "own_transfer", { time: "07:00:00" });
    const transfer = await tx(card, -400_000, "own_transfer", { time: "08:30:00" });
    await api.post(`/cash/cards/${earlier}`, { answer: "yes" }).expect(201);
    expect(await wallet()).toBe(550_000);
    expect(await row(transfer)).toMatchObject({ cashOut: 400_000, cashOutAnswered: true });
    const was = await everything();

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    // This transfer's cash is out of the wallet; the card's answer still fills it from the other transfer.
    expect(await wallet()).toBe(150_000);
    expect(await row(transfer)).toMatchObject({ cashOut: null, exchangeTo: { name: "Solana" } });
    expect(await row(earlier)).toMatchObject({ cashOut: 100_000 });
    expect(await dump("cash_cards", "counter_key, from_at")).toEqual(was.cards);
    await api.patch(`/cash/cards/${transfer}`, { amount: 1 }).expect(422);

    await undo(transfer).expect(200);
    expect(await wallet()).toBe(550_000);
    const now = await everything();
    expect({ ...now, limit: [], capital: [] }).toEqual({ ...was, limit: [], capital: [] });
  });
});

/**
 * THE INVARIANT (О1): a transaction that has a row in transfer_exchanges is never spending. It is kept by keeping the
 * row a transfer between own accounts typed by the owner for as long as the exchange stands: every path that can give
 * a row another type either leaves an exchanged row alone or ends its exchange first (the target loses the amount).
 * The database refuses anything else (the triggers of migration 0045), so a path missed here fails loudly instead of
 * counting the same money as spent and as an asset.
 */
describe("the invariant: an exchanged transfer is never spending", () => {
  const stored = async (id: number) =>
    (await ds.query(`SELECT type, category, type_source, owner_rule_id, needs_label FROM transactions WHERE id=$1`, [id]))[0] as {
      type: string; category: string; type_source: string; owner_rule_id: number | null; needs_label: boolean;
    };
  const questions = async () => ((await api.get("/today").expect(200)).body.questions as { id: string; kind: string }[]).filter((q) => q.kind === "recipient_label");
  const rulesNow = async () => (await api.get("/rules").expect(200)).body as { id: number }[];
  /** Still an exchange and still no spending, whatever was done to it. */
  async function intact(id: number): Promise<void> {
    expect(await stored(id)).toMatchObject({ type: "own_transfer", type_source: "owner", needs_label: false });
    expect(await row(id)).toMatchObject({ type: "own_transfer", inLimit: false, needsLabel: false });
    expect(await spentToday()).toBe(0);
    expect(await questions()).toEqual([]);
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges WHERE transaction_id=$1`, [id])).toEqual([{ n: 1 }]);
  }

  it("a category with «применить ко всем похожим» on the exchanged row, then every rule deleted: still an exchange into Solana, nothing spent, the balance as it was", async () => {
    const { card, solana } = await ownersDay();
    await ensure();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await api.patch(`/transactions/${transfer}`, { category: "cafe", applyToSimilar: true }).expect(200);
    const made = await rulesNow();
    for (const r of made) await api.del(`/rules/${r.id}`).expect(200);

    await intact(transfer);
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect((await row(transfer)).exchangeTo).toEqual({ target: "manual", balanceId: solana, name: "Solana", received: 10_000, currency: "USD", counted: true, alreadyCounted: false });
    expect(await day()).toMatchObject({ setAside: 2_400_000, total: 500_000 });
    // An exchange says nothing about the counterparty: no rule is made from the type it is stored with.
    expect(made).toEqual([]);
    expect((await stored(transfer)).owner_rule_id).toBeNull();
  });

  it("the same three steps on a transfer exchanged for cash: nothing spent, the wallet as it was", async () => {
    const card = await account("white", 1_000_000);
    await startWallet(50_000);
    await ensure();
    const transfer = await tx(card, -150_000, "person_transfer", { description: "Оля К.", needsLabel: true });
    await setBalance(card, 850_000);
    await exchange(transfer, { target: "cash", received: 150_000 }).expect(200);
    await api.patch(`/transactions/${transfer}`, { category: "cafe", applyToSimilar: true }).expect(200);
    for (const r of await rulesNow()) await api.del(`/rules/${r.id}`).expect(200);

    await intact(transfer);
    expect(await wallet()).toBe(200_000);
    expect((await row(transfer)).exchangeTo).toEqual({ target: "cash", balanceId: null, name: "Наличные", received: 150_000, currency: "UAH", counted: true, alreadyCounted: false });
    expect(await day()).toMatchObject({ cards: 850_000, cash: 200_000, total: 1_050_000 });
  });

  it("a rule deleted while an exchanged row carries its mark (rows marked before this rule existed) leaves the row", async () => {
    const { card, solana } = await ownersDay();
    const other = await p2p(card, { date: YESTERDAY });
    const transfer = await p2p(card);
    await api.patch(`/transactions/${other}`, { type: "own_transfer", applyToSimilar: true }).expect(200);
    const rule = (await rulesNow())[0]!.id;
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    await ds.query(`UPDATE transactions SET owner_rule_id=$2 WHERE id=$1`, [transfer, rule]);
    expect((await api.del(`/rules/${rule}`).expect(200)).body.updated).toBe(1);
    // (The recipient is asked about again because of the other row; this one is not what the question is for.)
    expect(await stored(transfer)).toMatchObject({ type: "own_transfer", type_source: "owner", needs_label: false });
    expect(await row(transfer)).toMatchObject({ inLimit: false, needsLabel: false, exchangeTo: { name: "Solana" } });
    expect(await spentToday()).toBe(0);
    expect(await balances()).toEqual({ Solana: 60_000 });
    // The other row of that rule went back to automatic recognition, as before.
    expect((await stored(other)).type_source).not.toBe("owner");
  });

  it("a reclassify of the whole history, and of this row, leaves it", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    const was = await stored(transfer);
    await app.get(ReclassifyService).reclassifyPending();
    await app.get(ReclassifyService).reclassifyIds([transfer]);
    expect(await stored(transfer)).toEqual(was);
    await intact(transfer);
  });

  it("the database itself refuses another type or another source on an exchanged row, and an exchange on a row that is not the owner's own transfer", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    const plain = await tx(card, -400_000, "person_transfer", { description: "Другой", date: YESTERDAY });
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    for (const sql of [
      `UPDATE transactions SET type='person_transfer' WHERE id=$1`,
      `UPDATE transactions SET type='spend', category='cafe', type_source='owner' WHERE id=$1`,
      `UPDATE transactions SET type_source=NULL, owner_rule_id=NULL WHERE id=$1`,
      `UPDATE transactions SET type_source='rule' WHERE id=$1`,
      `UPDATE transactions SET type=NULL WHERE id=$1`,
    ]) {
      await expect(ds.query(sql, [transfer]), sql).rejects.toThrow(/is an exchange/);
    }
    // What does not make it spending is free: a category, a mark, the same type again.
    await ds.query(`UPDATE transactions SET category='cafe', type='own_transfer', type_source='owner' WHERE id=$1`, [transfer]);
    await expect(
      ds.query(
        `INSERT INTO transfer_exchanges (transaction_id, target_kind, target_name, received, currency, needs_label_before, created_at)
         VALUES ($1,'cash','Наличные',1,'UAH',false,'2026-11-02T10:00:00Z')`,
        [plain],
      ),
    ).rejects.toThrow(/only a transfer between own accounts/);
    await intact(transfer);
  });

  it("a type by hand and an exchange asked at the same moment never fail and never leave half of either", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    for (let i = 0; i < 12; i++) {
      await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
      const [put, patch] = await Promise.all([
        exchange(transfer, { target: "manual", balanceId: solana, received: 9_000 + i }),
        api.patch(`/transactions/${transfer}`, { type: "person_transfer" }),
      ]);
      expect([put.status, patch.status], `round ${i}`).toEqual([200, 200]);
      const kept = (await ds.query(`SELECT received::int AS received FROM transfer_exchanges WHERE transaction_id=$1`, [transfer])) as { received: number }[];
      const t = await stored(transfer);
      if (kept.length === 1) {
        // The exchange came last: an exchange of the retyped transfer.
        expect(t.type).toBe("own_transfer");
        expect(await balances()).toEqual({ Solana: 50_000 + kept[0]!.received });
      } else {
        expect(t.type).toBe("person_transfer");
        expect(await balances()).toEqual({ Solana: 50_000 });
      }
      await undo(transfer).expect(200);
      await api.patch(`/transactions/${transfer}`, { type: "person_transfer" }).expect(200);
      expect(await balances()).toEqual({ Solana: 50_000 });
    }
  });

  /**
   * Requests that each change many rows of one counterparty, sent at the same moment. No request fails with a
   * deadlock, and the rows end as one of the two requests alone would leave them.
   */
  describe("bulk changes at the same moment", () => {
    const ROUNDS = 16;
    const types = async (...ids: number[]) => Promise.all(ids.map(async (id) => (await stored(id)).type));
    async function twoToOneSeller(): Promise<{ a: number; b: number; card: number; solana: number; key: string }> {
      const { card, solana } = await ownersDay();
      const a = await p2p(card, { date: YESTERDAY });
      const b = await p2p(card);
      return { a, b, card, solana, key: (await row(b)).counterKey };
    }

    it("«применить ко всем похожим» from two rows of one counterparty", async () => {
      const { a, b } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        const [ta, tb] = i % 2 === 0 ? ["spend", "person_transfer"] : ["own_transfer", "spend"];
        const [pa, pb] = await Promise.all([
          api.patch(`/transactions/${a}`, { type: ta, applyToSimilar: true }),
          api.patch(`/transactions/${b}`, { type: tb, applyToSimilar: true }),
        ]);
        expect([pa.status, pb.status], `round ${i}: ${JSON.stringify([pa.body, pb.body])}`).toEqual([200, 200]);
        // Whichever came last gave both rows its type, and its rule is the one that stands.
        const [typeA, typeB] = await types(a, b);
        expect(typeA, `round ${i}`).toBe(typeB);
        expect([ta, tb]).toContain(typeA);
        const rules = (await ds.query(`SELECT id, type FROM rules`)) as { id: number; type: string }[];
        expect(rules.map((r) => r.type), `round ${i}`).toEqual([typeA]);
        for (const id of [a, b]) expect(await stored(id), `round ${i}`).toMatchObject({ type_source: "owner", owner_rule_id: rules[0]!.id });
      }
    });

    it("an answer about the recipient and «применить ко всем похожим» from one of the recipient's rows", async () => {
      const { a, b, key } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        const [label, labelType] = i % 2 === 0 ? ["service", "spend"] : ["one_off", "person_transfer"];
        const type = i % 2 === 0 ? "person_transfer" : "own_transfer";
        const [answer, patch] = await Promise.all([
          api.post("/recipients/label", { counterKey: key, label }),
          api.patch(`/transactions/${b}`, { type, applyToSimilar: true }),
        ]);
        expect([answer.status, patch.status], `round ${i}: ${JSON.stringify([answer.body, patch.body])}`).toEqual([201, 200]);
        const [typeA, typeB] = await types(a, b);
        expect(typeA, `round ${i}`).toBe(typeB);
        expect([labelType, type]).toContain(typeA);
      }
    });

    it("a rule deleted and «применить ко всем похожим» replacing that rule", async () => {
      const { a, b } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        await api.patch(`/transactions/${a}`, { type: "own_transfer", applyToSimilar: true }).expect(200);
        const rule = (await rulesNow())[0]!.id;
        const type = i % 2 === 0 ? "spend" : "person_transfer";
        const [del, patch] = await Promise.all([api.del(`/rules/${rule}`), api.patch(`/transactions/${b}`, { type, applyToSimilar: true })]);
        // The rule is gone already when the edit replaced it first: that is a plain 404, never a failure.
        expect([200, 404], `round ${i}: ${JSON.stringify(del.body)}`).toContain(del.status);
        expect(patch.status, `round ${i}: ${JSON.stringify(patch.body)}`).toBe(200);
        expect(await types(a, b), `round ${i}`).toEqual([type, type]);
        expect(await stored(b)).toMatchObject({ type_source: "owner" });
      }
    });

    it("an exchange of one row, and «применить ко всем похожим» from another row or an answer about the recipient: the exchange stands and neither request fails", async () => {
      const { a, b, solana, key } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        const bulk =
          i % 2 === 0
            ? api.patch(`/transactions/${a}`, { type: i % 4 === 0 ? "own_transfer" : "person_transfer", applyToSimilar: true })
            : api.post("/recipients/label", { counterKey: key, label: i % 4 === 1 ? "own_account" : "one_off" });
        const [put, other] = await Promise.all([exchange(b, { target: "manual", balanceId: solana, received: 10_000 }), bulk]);
        expect([put.status, other.status], `round ${i}: ${JSON.stringify([put.body, other.body])}`).toEqual([200, i % 2 === 0 ? 200 : 201]);
        expect(await stored(b)).toMatchObject({ type: "own_transfer", type_source: "owner" });
        expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges WHERE transaction_id=$1`, [b])).toEqual([{ n: 1 }]);
        expect(await balances(), `round ${i}`).toEqual({ Solana: 60_000 });
        await undo(b).expect(200);
        expect(await balances(), `round ${i}`).toEqual({ Solana: 50_000 });
      }
    });

    it("an exchange of a row, and the rule that row is under deleted: the exchange stands and neither request fails", async () => {
      const { a, b, solana } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        await api.patch(`/transactions/${a}`, { type: "own_transfer", applyToSimilar: true }).expect(200);
        const rule = (await rulesNow())[0]!.id;
        const [put, del] = await Promise.all([exchange(b, { target: "manual", balanceId: solana, received: 10_000 }), api.del(`/rules/${rule}`)]);
        expect([put.status, del.status], `round ${i}: ${JSON.stringify([put.body, del.body])}`).toEqual([200, 200]);
        expect(await stored(b)).toMatchObject({ type: "own_transfer", type_source: "owner" });
        expect(await row(b)).toMatchObject({ inLimit: false, exchangeTo: { name: "Solana" } });
        expect(await balances(), `round ${i}`).toEqual({ Solana: 60_000 });
        await undo(b).expect(200);
        expect(await balances(), `round ${i}`).toEqual({ Solana: 50_000 });
      }
    });

    it("a balance deleted while an exchange is moved into or out of it", async () => {
      const { b, solana } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        const deposit = await balance(`Deposit ${i}`, 0, "UAH");
        await exchange(b, { target: "manual", balanceId: i % 2 === 0 ? deposit : solana, received: 10_000 }).expect(200);
        const [put, del] = await Promise.all([
          exchange(b, { target: "manual", balanceId: i % 2 === 0 ? solana : deposit, received: 10_000 + i }),
          api.del(`/plan/manual-balances/${deposit}`),
        ]);
        // Moved into a balance that was deleted first: refused, as for any balance that does not exist.
        expect([200, 422], `round ${i}: ${JSON.stringify(put.body)}`).toContain(put.status);
        expect(del.status, `round ${i}: ${JSON.stringify(del.body)}`).toBe(200);
        expect(await stored(b)).toMatchObject({ type: "own_transfer", type_source: "owner" });
        await undo(b).expect(200);
        expect(await balances(), `round ${i}`).toEqual({ Solana: 50_000 });
      }
    });

    /** Holds the row as another request would, lets `send` run into the lock, makes `change` and lets go. */
    async function whileRowHeld<T>(id: number, send: () => PromiseLike<T>, change: (q: QueryRunner) => Promise<unknown>): Promise<T> {
      const q = ds.createQueryRunner();
      await q.connect();
      await q.startTransaction();
      try {
        await q.query(`SELECT id FROM transactions WHERE id=$1 FOR UPDATE`, [id]);
        const pending = Promise.resolve(send());
        let waits = 0;
        for (let i = 0; i < 500 && waits === 0; i++) {
          await new Promise((r) => setTimeout(r, 10));
          waits = ((await ds.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)) as { n: number }[])[0]!.n;
        }
        expect(waits, "the request waits for the row").toBeGreaterThan(0);
        await change(q);
        await q.commitTransaction();
        return await pending;
      } finally {
        if (q.isTransactionActive) await q.rollbackTransaction();
        await q.release();
      }
    }
    /** What an undo of the exchange leaves of the row. */
    const UNDONE = [
      `DELETE FROM transfer_exchanges WHERE transaction_id=$1`,
      `UPDATE transactions SET type='person_transfer', type_source=NULL, owner_rule_id=NULL, needs_label=true WHERE id=$1`,
    ];
    /** A later transfer to the same seller, recognised under the rules of now. */
    async function nextTransfer(card: number): Promise<number> {
      const id = await tx(card, -250_000, null, { time: "09:30:00" });
      await app.get(ReclassifyService).reclassifyIds([id]);
      return id;
    }

    it("an exchange undone, and a category with «применить ко всем похожим» on that row: no rule says the seller is one's own account, in either order", async () => {
      const { a, b, card, solana } = await twoToOneSeller();
      for (let i = 0; i < ROUNDS; i++) {
        await exchange(b, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
        const patch = () => api.patch(`/transactions/${b}`, { category: "cafe", applyToSimilar: true });
        const [first, second] = await Promise.all(i % 2 === 0 ? [undo(b), patch()] : [patch(), undo(b)]);
        expect([first.status, second.status], `round ${i}: ${JSON.stringify([first.body, second.body])}`).toEqual([200, 200]);

        const rules = (await ds.query(`SELECT type FROM rules`)) as { type: string }[];
        expect(rules.map((r) => r.type), `round ${i}`).not.toContain("own_transfer");
        expect(await stored(b), `round ${i}`).toMatchObject({ type: "person_transfer" });
        expect(await balances(), `round ${i}`).toEqual({ Solana: 50_000 });
        // The next transfer to that seller is spending: 4 000 ₴ of this one and 2 500 ₴ of the next.
        const next = await nextTransfer(card);
        expect(await row(next), `round ${i}`).toMatchObject({ type: "person_transfer", inLimit: true });
        expect(await spentToday(), `round ${i}`).toBe(650_000);

        await ds.query(`DELETE FROM transactions WHERE id=$1`, [next]);
        await ds.query(`DELETE FROM rules`);
        await ds.query(
          `UPDATE transactions SET type='person_transfer', category='transfer', type_source=NULL, owner_rule_id=NULL, needs_label=true WHERE id = ANY($1::int[])`,
          [[a, b]],
        );
      }
    });

    it("the exchange ended while the category edit waited for the row: the rule is made from the row as it is under the lock", async () => {
      const { a, b, card, solana } = await twoToOneSeller();
      await exchange(b, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
      const patch = await whileRowHeld(
        b,
        () => api.patch(`/transactions/${b}`, { category: "cafe", applyToSimilar: true }),
        async (q) => {
          for (const sql of UNDONE) await q.query(sql, [b]);
        },
      );
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      expect(await ds.query(`SELECT type, category FROM rules`)).toEqual([{ type: "person_transfer", category: "cafe" }]);
      expect(await types(a, b)).toEqual(["person_transfer", "person_transfer"]);
      expect(await row(await nextTransfer(card))).toMatchObject({ type: "person_transfer", category: "cafe", inLimit: true });
    });

    it("the exchange made while the category edit waited for the row: no rule, and the exchange stands", async () => {
      const { a, b, card } = await twoToOneSeller();
      const patch = await whileRowHeld(
        b,
        () => api.patch(`/transactions/${b}`, { category: "cafe", applyToSimilar: true }),
        async (q) => {
          await q.query(`UPDATE transactions SET type='own_transfer', type_source='owner', owner_rule_id=NULL, needs_label=false WHERE id=$1`, [b]);
          await q.query(
            `INSERT INTO transfer_exchanges (transaction_id, target_kind, target_name, received, currency, type_before, needs_label_before, created_at)
             VALUES ($1,'cash','Наличные',400000,'UAH','person_transfer',true,'2026-11-02T10:00:00Z')`,
            [b],
          );
        },
      );
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      expect(await ds.query(`SELECT type FROM rules`)).toEqual([]);
      expect(await stored(b)).toMatchObject({ type: "own_transfer", type_source: "owner", owner_rule_id: null, category: "cafe" });
      expect(await stored(a)).toMatchObject({ type: "person_transfer", category: "cafe" });
      expect(await row(await nextTransfer(card))).toMatchObject({ type: "person_transfer", inLimit: true });
    });

    it("the row became another counterparty's while «применить ко всем похожим» waited for it: refused, nothing changes", async () => {
      const { a, b } = await twoToOneSeller();
      const patch = await whileRowHeld(
        b,
        () => api.patch(`/transactions/${b}`, { type: "spend", applyToSimilar: true }),
        (q) => q.query(`UPDATE transactions SET description='Other seller' WHERE id=$1`, [b]),
      );
      expect(patch.status, JSON.stringify(patch.body)).toBe(409);
      expect(await ds.query(`SELECT type FROM rules`)).toEqual([]);
      expect(await types(a, b)).toEqual(["person_transfer", "person_transfer"]);
      expect((await stored(b)).type_source).not.toBe("owner");
    });

    it("a row retyped by hand while the deletion of its rule waited for it stays the owner's", async () => {
      const { a, b } = await twoToOneSeller();
      await api.patch(`/transactions/${a}`, { type: "own_transfer", applyToSimilar: true }).expect(200);
      const rule = (await rulesNow())[0]!.id;
      const del = await whileRowHeld(
        b,
        () => api.del(`/rules/${rule}`),
        (q) => q.query(`UPDATE transactions SET type='spend', category='cafe', type_source='owner', owner_rule_id=NULL WHERE id=$1`, [b]),
      );
      expect(del.status, JSON.stringify(del.body)).toBe(200);
      expect(del.body).toEqual({ updated: 1 });
      expect(await stored(b)).toMatchObject({ type: "spend", category: "cafe", type_source: "owner", owner_rule_id: null });
      expect((await stored(a)).type_source).not.toBe("owner");
    });

    /**
     * A category given to a row while that category is deleted. Either the edit comes first and the deletion then
     * moves the row with the rest, or the category is gone and the edit is refused; neither request fails.
     */
    async function categoryDeletedDuringEdit(applyToSimilar: boolean, rounds: number): Promise<void> {
      const { a, b, card } = await twoToOneSeller();
      const c = await p2p(card, { time: "09:00:00" });
      for (let i = 0; i < rounds; i++) {
        const key = (await api.post("/categories", { name: `Deleted ${applyToSimilar ? "similar" : "one"} ${i}`, icon: "paw" }).expect(201)).body.key as string;
        await ds.query(`UPDATE transactions SET category=$2 WHERE id = ANY($1::int[])`, [[a, b, c], key]);
        const patch = () => api.patch(`/transactions/${b}`, applyToSimilar ? { category: key, applyToSimilar } : { category: key });
        const [first, second] = await Promise.all(i % 4 === 3 ? [api.del(`/categories/${key}`), patch()] : [patch(), api.del(`/categories/${key}`)]);
        const [edit, del] = i % 4 === 3 ? [second, first] : [first, second];
        expect(del.status, `round ${i}: ${JSON.stringify(del.body)}`).toBe(200);
        expect([200, 400], `round ${i}: ${JSON.stringify(edit.body)}`).toContain(edit.status);
        expect(await Promise.all([a, b, c].map(async (id) => (await stored(id)).category)), `round ${i}`).toEqual(["uncategorized", "uncategorized", "uncategorized"]);
        const rules = (await ds.query(`SELECT category FROM rules`)) as { category: string | null }[];
        expect(rules, `round ${i}`).toEqual(applyToSimilar && edit.status === 200 ? [{ category: "uncategorized" }] : []);
        await ds.query(`DELETE FROM rules`);
      }
    }

    it("a category given to one row while that category is deleted", async () => {
      await categoryDeletedDuringEdit(false, 32);
    });

    it("a category given with «применить ко всем похожим» while that category is deleted", async () => {
      await categoryDeletedDuringEdit(true, ROUNDS);
    });
  });
});

/**
 * Task О1в (the owner's answer of 6 December 2026, «Да, поднял»): the balance was raised by hand for the purchase
 * before the transfer was marked. `alreadyCounted` records the exchange without raising the balance again; ending or
 * changing such an exchange takes nothing off it. One transfer is counted once, whichever way the record is changed.
 */
describe("«уже учтено»: an exchange recorded without raising the balance", () => {
  /** The owner's day, the transfer made, and Solana already raised by hand by the $100 it brought. */
  async function raisedByHand(): Promise<{ card: number; solana: number; transfer: number }> {
    const { card, solana } = await ownersDay();
    await ensure();
    const transfer = await p2p(card);
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 60_000 }).expect(200);
    await refix();
    return { card, solana, transfer };
  }
  const flagged = (solana: number, received = 10_000) => ({ target: "manual", balanceId: solana, received, alreadyCounted: true });
  const plain = (solana: number, received = 10_000) => ({ target: "manual", balanceId: solana, received });
  const kept = () => ds.query(`SELECT target_kind AS target, manual_balance_id AS balance, received::int AS received, already_counted AS flag FROM transfer_exchanges`);

  it("the transfer stops being spending, the balance stays as the hand left it, and all the money of the day does not move", async () => {
    const { solana, transfer } = await raisedByHand();
    expect(await spentToday()).toBe(400_000);
    const before = await day();
    expect(before).toMatchObject({ cards: -1_400_000, setAside: 2_400_000, loans: 500_000, total: 500_000 });

    const r = await exchange(transfer, flagged(solana)).expect(200);
    expect(r.body).toMatchObject({ id: transfer, type: "own_transfer", category: "own", needsLabel: false, inLimit: false });
    expect(r.body.exchangeTo).toEqual({ target: "manual", balanceId: solana, name: "Solana", received: 10_000, currency: "USD", counted: true, alreadyCounted: true });
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect(await kept()).toEqual([{ target: "manual", balance: solana, received: 10_000, flag: true }]);
    // Nothing of all the money moved: the balance held the $100 before the record was made.
    expect(await day()).toEqual(before);
    expect(await capitalRows()).toHaveLength(1);
    expect(await spentToday()).toBe(0);

    // The limit's row of the day is the one the earlier way gives: «Между своими» by hand over the same balances.
    const exchanged = await limitRows();
    await undo(transfer).expect(200);
    await api.patch(`/transactions/${transfer}`, { type: "own_transfer" }).expect(200);
    await refix();
    expect(await limitRows()).toEqual(exchanged);
  });

  it("the owner's case — the transfer already typed «Между своими» and the balance raised by hand: the record changes no figure at all", async () => {
    const { solana, transfer } = await raisedByHand();
    await api.patch(`/transactions/${transfer}`, { type: "own_transfer" }).expect(200);
    await refix();
    const was = { limit: await limitRows(), capital: await capitalRows(), balances: await balances(), spent: await spentToday() };
    expect(was.spent).toBe(0);

    await exchange(transfer, flagged(solana)).expect(200);
    expect({ limit: await limitRows(), capital: await capitalRows(), balances: await balances(), spent: await spentToday() }).toEqual(was);
    expect(await row(transfer)).toMatchObject({ type: "own_transfer", inLimit: false, exchangeTo: { name: "Solana", received: 10_000, alreadyCounted: true } });
  });

  it("without the flag the same request raises the balance a second time: that is what the flag is for", async () => {
    const { solana, transfer } = await raisedByHand();
    await exchange(transfer, plain(solana)).expect(200);
    expect(await balances()).toEqual({ Solana: 70_000 });
  });

  it("an undo takes nothing off the balance and puts everything else back, byte for byte", async () => {
    const { solana, transfer } = await raisedByHand();
    const was = await everything();
    await exchange(transfer, flagged(solana)).expect(200);
    await undo(transfer).expect(200);
    expect(await everything()).toEqual(was);
    expect(await balances()).toEqual({ Solana: 60_000 });
  });

  it("an undo leaves a balance lowered by hand since exactly as it is", async () => {
    const { solana, transfer } = await raisedByHand();
    await exchange(transfer, flagged(solana)).expect(200);
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 4_000 }).expect(200);
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 4_000 });
  });

  it("a type given by hand ends it and takes nothing off the balance", async () => {
    const { solana, transfer } = await raisedByHand();
    await exchange(transfer, flagged(solana)).expect(200);
    const r = await api.patch(`/transactions/${transfer}`, { type: "person_transfer" }).expect(200);
    expect(r.body.transaction).toMatchObject({ type: "person_transfer", exchangeTo: null, inLimit: true });
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect(await kept()).toEqual([]);
    expect(await spentToday()).toBe(400_000);
  });

  it("the same request twice changes nothing, in turn and at the same moment; no flag and `false` are one request", async () => {
    const { solana, transfer } = await raisedByHand();
    const first = await exchange(transfer, flagged(solana)).expect(200);
    const once = await everything();
    expect((await exchange(transfer, flagged(solana)).expect(200)).body).toEqual(first.body);
    expect(await everything()).toEqual(once);

    await undo(transfer).expect(200);
    const all = await Promise.all([exchange(transfer, flagged(solana)), exchange(transfer, flagged(solana)), exchange(transfer, flagged(solana))]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await balances()).toEqual({ Solana: 60_000 });
    expect(await kept()).toHaveLength(1);

    await undo(transfer).expect(200);
    const unflagged = await exchange(transfer, plain(solana)).expect(200);
    expect(unflagged.body.exchangeTo).toMatchObject({ alreadyCounted: false });
    const raised = await everything();
    expect((await exchange(transfer, { ...plain(solana), alreadyCounted: false }).expect(200)).body).toEqual(unflagged.body);
    expect(await everything()).toEqual(raised);
    expect(await balances()).toEqual({ Solana: 70_000 });
  });

  it("every change keeps one transfer counted once: the flag, the amount and the target, in each direction", async () => {
    const { solana, transfer } = await raisedByHand();
    const deposit = await balance("Депозит", 1_000_000, "UAH");
    await startWallet(50_000);
    const was = { Solana: 60_000, Депозит: 1_000_000 };
    const step = async (body: object, balancesNow: Record<string, number>, walletNow: number, exchangeTo: object) => {
      const r = await exchange(transfer, body).expect(200);
      expect(r.body.exchangeTo, JSON.stringify(body)).toMatchObject(exchangeTo);
      expect(await balances(), JSON.stringify(body)).toEqual(balancesNow);
      expect(await wallet(), JSON.stringify(body)).toBe(walletNow);
      expect(await spentToday(), JSON.stringify(body)).toBe(0);
      expect(await kept()).toHaveLength(1);
    };
    // new, «уже учтено»
    await step(flagged(solana), was, 50_000, { alreadyCounted: true, received: 10_000 });
    // true → false: the amount is added now
    await step(plain(solana), { ...was, Solana: 70_000 }, 50_000, { alreadyCounted: false });
    // false → true: the earlier addition is taken back
    await step(flagged(solana), was, 50_000, { alreadyCounted: true });
    // another amount, both «уже учтено»: only the record changes
    await step(flagged(solana, 9_000), was, 50_000, { alreadyCounted: true, received: 9_000 });
    // true → false with another amount
    await step(plain(solana, 8_000), { ...was, Solana: 68_000 }, 50_000, { alreadyCounted: false, received: 8_000 });
    // false → true with another amount
    await step(flagged(solana, 9_000), was, 50_000, { alreadyCounted: true, received: 9_000 });
    // another balance from one «уже учтено»: nothing leaves the first, the second gets its amount
    await step({ target: "manual", balanceId: deposit, received: 400_000 }, { ...was, Депозит: 1_400_000 }, 50_000, { name: "Депозит", alreadyCounted: false });
    // another balance, the new one «уже учтено»: the first gives back what it got, the second gets nothing
    await step(flagged(solana), was, 50_000, { name: "Solana", alreadyCounted: true });
    // another balance, both «уже учтено»
    await step({ target: "manual", balanceId: deposit, received: 400_000, alreadyCounted: true }, was, 50_000, { name: "Депозит", alreadyCounted: true });
    // to cash from one «уже учтено»: the wallet grows, no balance moves
    await step({ target: "cash", received: 400_000 }, was, 450_000, { target: "cash", alreadyCounted: false });
    // from cash to a balance «уже учтено»: the wallet gives the cash back, the balance gets nothing
    await step(flagged(solana), was, 50_000, { name: "Solana", alreadyCounted: true });
    // counted → cash → counted, as before this task
    await step(plain(solana), { ...was, Solana: 70_000 }, 50_000, { alreadyCounted: false });
    await step({ target: "cash", received: 400_000 }, was, 450_000, { target: "cash" });
    await step(flagged(solana), was, 50_000, { alreadyCounted: true });

    await undo(transfer).expect(200);
    expect(await balances()).toEqual(was);
    expect(await wallet()).toBe(50_000);
    expect(await kept()).toEqual([]);
  });

  it("recorded «уже учтено», the balance re-entered in another currency, then said not to be counted: the amount is added, and an undo takes off exactly it", async () => {
    const { solana, transfer } = await raisedByHand();
    await exchange(transfer, flagged(solana)).expect(200);
    await api.patch(`/plan/manual-balances/${solana}`, { amount: 2_400_000, currency: "UAH" }).expect(200);
    // The exchange added nothing before, so nothing of this transfer is in the hand's figure by the exchange's doing.
    const r = await exchange(transfer, plain(solana, 400_000)).expect(200);
    expect(r.body.exchangeTo).toMatchObject({ received: 400_000, currency: "UAH", alreadyCounted: false });
    expect(await balances()).toEqual({ Solana: 2_800_000 });
    await undo(transfer).expect(200);
    expect(await balances()).toEqual({ Solana: 2_400_000 });
  });

  it("a deleted balance leaves the record; an undo gives the row back", async () => {
    const { solana, transfer } = await raisedByHand();
    await exchange(transfer, flagged(solana)).expect(200);
    await api.del(`/plan/manual-balances/${solana}`).expect(200);
    expect((await row(transfer)).exchangeTo).toEqual({ target: "manual", balanceId: null, name: "Solana", received: 10_000, currency: "USD", counted: false, alreadyCounted: true });
    expect((await undo(transfer).expect(200)).body).toMatchObject({ type: "person_transfer", exchangeTo: null });
  });

  it("cash cannot be «уже учтено»: the wallet is the sum of its changes — refused, and nothing changes", async () => {
    const { solana, transfer } = await raisedByHand();
    await startWallet(50_000);
    await refix();
    const was = await everything();
    await exchange(transfer, { target: "cash", received: 400_000, alreadyCounted: true }).expect(422);
    expect(await everything()).toEqual(was);
    // Neither over an exchange that stands.
    await exchange(transfer, flagged(solana)).expect(200);
    const stands = await everything();
    await exchange(transfer, { target: "cash", received: 400_000, alreadyCounted: true }).expect(422);
    expect(await everything()).toEqual(stands);
    // `false` is the cash exchange there always was.
    await exchange(transfer, { target: "cash", received: 400_000, alreadyCounted: false }).expect(200);
    expect(await wallet()).toBe(450_000);
    // The database refuses it too.
    await expect(ds.query(`UPDATE transfer_exchanges SET already_counted = true`)).rejects.toThrow();
  });

  it("the flag is a boolean or absent", async () => {
    const { solana, transfer } = await raisedByHand();
    for (const alreadyCounted of ["true", 1, 0, null, "да"]) {
      expect((await exchange(transfer, { ...plain(solana), alreadyCounted })).status, JSON.stringify(alreadyCounted)).toBe(400);
    }
    expect(await kept()).toEqual([]);
    expect(await balances()).toEqual({ Solana: 60_000 });
  });

  it("with and without the flag, and an undo, at the same moment: no request fails and the balance holds exactly what the record that stands added", async () => {
    const { solana, transfer } = await raisedByHand();
    for (let i = 0; i < 16; i++) {
      const sent = [exchange(transfer, flagged(solana)), exchange(transfer, plain(solana)), exchange(transfer, plain(solana, 9_000)), undo(transfer)];
      const done = await Promise.all(i % 2 === 0 ? sent : sent.reverse());
      expect(done.map((r) => r.status), `round ${i}`).toEqual([200, 200, 200, 200]);
      const now = (await kept()) as { received: number; flag: boolean }[];
      expect(now.length, `round ${i}`).toBeLessThanOrEqual(1);
      const added = now[0] && !now[0].flag ? now[0].received : 0;
      expect(await balances(), `round ${i}: ${JSON.stringify(now)}`).toEqual({ Solana: 60_000 + added });
      await undo(transfer).expect(200);
      expect(await balances(), `round ${i}`).toEqual({ Solana: 60_000 });
    }
  });

  it("a balance deleted while a record «уже учтено» is moved into or out of it", async () => {
    const { solana, transfer } = await raisedByHand();
    for (let i = 0; i < 16; i++) {
      const deposit = await balance(`Deposit ${i}`, 0, "UAH");
      await exchange(transfer, { target: "manual", balanceId: i % 2 === 0 ? deposit : solana, received: 10_000, alreadyCounted: i % 4 < 2 }).expect(200);
      const [put, del] = await Promise.all([
        exchange(transfer, { target: "manual", balanceId: i % 2 === 0 ? solana : deposit, received: 10_000 + i, alreadyCounted: i % 4 >= 2 }),
        api.del(`/plan/manual-balances/${deposit}`),
      ]);
      expect([200, 422], `round ${i}: ${JSON.stringify(put.body)}`).toContain(put.status);
      expect(del.status, `round ${i}: ${JSON.stringify(del.body)}`).toBe(200);
      await undo(transfer).expect(200);
      expect(await balances(), `round ${i}`).toEqual({ Solana: 60_000 });
    }
  });
});

describe("past days", () => {
  it("an exchange of a transfer dated yesterday rewrites no past row: yesterday's limit and yesterday's money stay as stored", async () => {
    const { card, solana } = await ownersDay();
    await startWallet(0);
    await ds.query(`UPDATE settings SET cash_start=$1, cash_started_at=$2`, [YESTERDAY, `${YESTERDAY}T05:00:00Z`]);
    at(`${YESTERDAY}T10:00:00Z`);
    const transfer = await p2p(card, { date: YESTERDAY });
    await ensure();
    at(`${TODAY}T10:00:00Z`);
    await ensure();
    const [limitYesterday] = await limitRows();
    const [capitalYesterday, capitalToday] = await capitalRows();
    expect(JSON.parse(capitalYesterday!)).toMatchObject({ local_date: YESTERDAY, set_aside: 2_000_000 });

    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect((await limitRows())[0]).toBe(limitYesterday);
    expect((await capitalRows())[0]).toBe(capitalYesterday);
    // Today's row holds the asset from the moment of the request.
    expect((await capitalRows())[1]).not.toBe(capitalToday);
    expect(await day()).toMatchObject({ setAside: 2_400_000 });

    // Cash: the wallet's change is dated by the transfer's own day, where the days worked back from operations (К2) read it.
    await exchange(transfer, { target: "cash", received: 400_000 }).expect(200);
    expect(await ds.query(`SELECT w.d::text AS d, SUM(w.x)::float8 AS x FROM (${walletChangesSql()}) w GROUP BY w.d`)).toEqual([{ d: YESTERDAY, x: 400_000 }]);
    expect((await limitRows())[0]).toBe(limitYesterday);
    expect((await capitalRows())[0]).toBe(capitalYesterday);
    expect(await day()).toMatchObject({ cash: 400_000, setAside: 2_000_000 });

    await undo(transfer).expect(200);
    expect((await limitRows())[0]).toBe(limitYesterday);
    expect((await capitalRows())[0]).toBe(capitalYesterday);
  });
});

describe("cash and the wallet's start", () => {
  it("without a wallet the cash has nowhere to be kept: refused, and nothing changes", async () => {
    const card = await account("white", 1_000_000);
    const transfer = await tx(card, -150_000, "person_transfer");
    await refix();
    const was = await everything();
    await exchange(transfer, { target: "cash", received: 150_000 }).expect(409);
    expect(await everything()).toEqual(was);
  });

  it("a transfer from before the wallet started is no spending, but the wallet does not grow: its opening balance holds that cash", async () => {
    const card = await account("white", 1_000_000);
    const dayBefore = await tx(card, -150_000, "person_transfer", { date: YESTERDAY });
    const sameMorning = await tx(card, -70_000, "person_transfer", { time: "05:00:00" });
    await startWallet(50_000);
    expect(await spentToday()).toBe(70_000);

    for (const id of [dayBefore, sameMorning]) {
      const r = await exchange(id, { target: "cash", received: 150_000 }).expect(200);
      expect(r.body).toMatchObject({ type: "own_transfer", inLimit: false, exchangeTo: { target: "cash", received: 150_000, counted: false } });
    }
    expect(await wallet()).toBe(50_000);
    expect(await spentToday()).toBe(0);
  });

  it("the wallet the server gives is the ledger's: every stored row through walletChange", async () => {
    const card = await account("white", 1_000_000);
    const solana = await balance("Solana", 50_000);
    const early = await tx(card, -70_000, "person_transfer", { time: "05:00:00" });
    await startWallet(50_000);
    const cash = await tx(card, -150_000, "person_transfer");
    const asset = await tx(card, -400_000, "person_transfer", { description: "Продавец" });
    await tx(card, -30_000, "cash_out", { description: "Банкомат" });
    await exchange(early, { target: "cash", received: 70_000 }).expect(200);
    await exchange(cash, { target: "cash", received: 140_000 }).expect(200);
    await exchange(asset, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);

    const s = (await ds.query(`SELECT cash_start::text AS start, cash_started_at AS at FROM settings`))[0] as { start: string; at: Date };
    const rows = (await ds.query(
      `SELECT t.type, a.kind, t.amount_uah::float8 AS amount_uah, t.local_date::text AS date, t.category, t.occurred_at,
              (SELECT e.received::float8 FROM transfer_exchanges e WHERE e.transaction_id = t.id AND e.target_kind = 'cash') AS exchange_cash
         FROM transactions t JOIN accounts a ON a.id = t.account_id`,
    )) as { type: TxType | null; kind: AccountKind; amount_uah: number; date: string; category: string | null; occurred_at: Date; exchange_cash: number | null }[];
    const ledger = rows.map((r): LedgerRow => ({
      type: r.type, accountKind: r.kind, amountUah: r.amount_uah, localDate: r.date, category: r.category,
      occurredAt: r.occurred_at.getTime(), exchangeCash: r.exchange_cash ?? undefined,
    }));
    const want = ledger.reduce((sum, r) => sum + walletChange(r, { cashStart: s.start, cashStartedAt: s.at.getTime() }), 0);
    expect(want).toBe(50_000 + 140_000 + 30_000);
    expect(await wallet()).toBe(want);
  });
});

describe("what an exchanged transfer is not offered for", () => {
  it("no «Это снятие наличных?» question, no payment candidate, and no lone leg for the ledger check", async () => {
    const card = await account("white", 1_000_000);
    const solana = await balance("Solana", 50_000);
    await startWallet(0);
    const transfer = await tx(card, -150_000, "own_transfer");
    const payment = (
      await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('obligation', 'Аренда', 150000, 'UAH', $1) RETURNING id`, [TODAY])
    )[0].id as number;
    const questions = async () => ((await api.get("/today").expect(200)).body.questions as { id: string }[]).map((q) => q.id);
    const candidates = async () => ((await api.get(`/cash/payments/${payment}/candidates`).expect(200)).body as { id: number }[]).map((c) => c.id);
    const loneLegs = async () => ((await api.post("/check/run").expect(200)).body.issues as { kind: string }[]).filter((i) => i.kind === "own_transfers");
    expect(await questions()).toContain(`cash_card:${transfer}`);
    expect(await candidates()).toEqual([transfer]);
    expect(await loneLegs()).toHaveLength(1);

    await exchange(transfer, { target: "manual", balanceId: solana, received: 3_700 }).expect(200);
    expect(await questions()).not.toContain(`cash_card:${transfer}`);
    expect(await candidates()).toEqual([]);
    expect(await loneLegs()).toEqual([]);
    await api.post(`/cash/payments/${payment}/links`, { transactionIds: [transfer] }).expect(422);
    await api.post(`/cash/cards/${transfer}`, { answer: "yes" }).expect(422);
  });
});

describe("what is refused", () => {
  it("needs the owner's sign-in", async () => {
    await request(http()).put("/transactions/1/exchange").send({ target: "cash", received: 1 }).expect(401);
    await request(http()).delete("/transactions/1/exchange").expect(401);
  });

  it("an unknown operation", async () => {
    await exchange(999, { target: "cash", received: 1 }).expect(404);
    await undo(999).expect(404);
  });

  it("a body that is not a target and a positive whole amount within bounds", async () => {
    const { card, solana } = await ownersDay();
    const transfer = await p2p(card);
    for (const body of [
      {},
      { target: "manual", received: 10_000 },
      { target: "cash", balanceId: solana, received: 10_000 },
      { target: "manual", balanceId: solana, received: 0 },
      { target: "manual", balanceId: solana, received: -5 },
      { target: "manual", balanceId: solana, received: 1.5 },
      { target: "manual", balanceId: solana, received: 100_000_000_01 },
      { target: "manual", balanceId: solana, received: 10_000, currency: "UAH" },
      { target: "jar", received: 10_000 },
    ]) {
      expect((await exchange(transfer, body)).status, JSON.stringify(body)).toBe(400);
    }
    await exchange(transfer, { target: "manual", balanceId: solana + 100, received: 10_000 }).expect(422);
    expect(await balances()).toEqual({ Solana: 50_000 });
    expect(await ds.query(`SELECT count(*)::int AS n FROM transfer_exchanges`)).toEqual([{ n: 0 }]);
  });

  it("anything but an outgoing transfer from a bank account", async () => {
    const card = await account("white", 1_000_000, { iban: "UA000000000000000000000000001" });
    const other = await account("black", 500_000, { iban: "UA000000000000000000000000002" });
    const jar = await account("jar", 500_000);
    const solana = await balance("Solana", 50_000);
    await startWallet(50_000);
    const cashRow = (await api.post("/cash/operations", { kind: "own_out", amount: 10_000 }).expect(201)).body.id as number;
    const payment = (
      await ds.query(`INSERT INTO scheduled_payments (kind, name, amount, currency, due_on) VALUES ('obligation', 'Аренда', 150000, 'UAH', $1) RETURNING id`, [TODAY])
    )[0].id as number;
    const paid = await tx(card, -150_000, "person_transfer", { description: "Хозяйка" });
    await api.post(`/cash/payments/${payment}/links`, { transactionIds: [paid] }).expect(201);
    const refused = [
      await tx(card, 400_000, "person_in"),
      await tx(card, -400_000, "spend", { description: "Сільпо" }),
      await tx(card, -400_000, "cash_out", { description: "Банкомат" }),
      await tx(card, -400_000, "loan_out", { description: "Друг" }),
      await tx(card, -400_000, "debt_payment", { description: "Банк" }),
      await tx(card, -400_000, null, { description: "Что-то" }),
      await tx(jar, -400_000, "person_transfer"),
      // Sent to the person's own other account here: that money is already counted there.
      await tx(card, -400_000, "own_transfer", { description: "На чёрную", counterIban: "UA000000000000000000000000002" }),
      cashRow,
      paid,
    ];
    expect(other).toBeGreaterThan(0);
    await refix();
    const was = await everything();
    for (const id of refused) {
      expect((await exchange(id, { target: "manual", balanceId: solana, received: 10_000 })).status, String(id)).toBe(422);
      expect((await exchange(id, { target: "cash", received: 10_000 })).status, String(id)).toBe(422);
    }
    expect(await everything()).toEqual(was);
  });
});

describe("the list", () => {
  it("names the exchange on its row and leaves every other row without one", async () => {
    const { card, solana } = await ownersDay();
    const plain = await tx(card, -50_000, "spend", { description: "Сільпо" });
    const transfer = await p2p(card);
    await exchange(transfer, { target: "manual", balanceId: solana, received: 10_000 }).expect(200);
    expect(await row(transfer)).toMatchObject({
      type: "own_transfer", amount: -400_000, currency: "UAH", inLimit: false, exchange: null,
      exchangeTo: { target: "manual", balanceId: solana, name: "Solana", received: 10_000, currency: "USD", counted: true },
    });
    expect((await row(plain)).exchangeTo).toBeNull();
    // A renamed balance is named as it is now.
    await api.patch(`/plan/manual-balances/${solana}`, { name: "SOL" }).expect(200);
    expect((await row(transfer)).exchangeTo).toMatchObject({ name: "SOL" });
    // Not on the «Траты» list, as a transfer between own accounts is not.
    const spend = (await api.get("/transactions?group=spend").expect(200)).body.items as TransactionDto[];
    expect(spend.map((t) => t.id)).toEqual([plain]);
  });
});
