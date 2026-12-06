import type { EntityManager } from "typeorm";
import { sinceWalletStartSql } from "../cash/wallet";
import { type ExchangeFacts, type ExchangeTarget, exchangeMove, exchangeTakeBack, raisedBalance } from "../domain/exchange";

/**
 * Task О1: a transfer that was an exchange is kept in transfer_exchanges with where the value came, how much, and the
 * row as the exchange found it, so that changing or undoing it takes back what it added and puts the row back.
 * Everything here runs in the caller's transaction, after the caller has locked the transfer's row; the caller fixes
 * the day afresh. The figures are domain/exchange.ts.
 *
 * Locks, in one order everywhere: the transfer's row, then the balances kept by hand (by id), then the exchange's
 * row (lockExchange). Deleting a balance takes the balance and then, through the foreign key, the exchanges that
 * name it — the same order, so it never waits in a ring with a change of an exchange.
 */

/** The cash wallet's name as a target, as «Сегодня» names it among the places money lies. */
export const CASH_TARGET_NAME = "Наличные";

/** A row of transfer_exchanges. */
export interface KeptExchange extends ExchangeFacts {
  name: string;
  typeBefore: string | null;
  categoryBefore: string | null;
  typeSourceBefore: string | null;
  ownerRuleIdBefore: number | null;
  needsLabelBefore: boolean;
  /** The newest rule there was when the exchange was made (0 for none): a later answer has a higher id. */
  lastRuleIdBefore: number;
}

/** The transfer's row as an exchange is about to find it. */
export interface RowBefore {
  type: string | null;
  category: string | null;
  type_source: string | null;
  owner_rule_id: number | null;
  needs_label: boolean;
}

/** What `exchangeToColumnSql` gives: TransferExchangeDto, built in the database. */
export interface ExchangeToRow {
  target: ExchangeTarget;
  balanceId: number | null;
  name: string;
  received: number;
  currency: string;
  counted: boolean;
  alreadyCounted: boolean;
}

/**
 * SQL column over `t` (transactions): the exchange's other side as the app is given it, null when the row is no
 * exchange. The balance is named as it is now, or as it was at the exchange when it is gone. `counted`: cash is in
 * the wallet only for a transfer since the wallet start (walletChangesSql); a balance holds it while it exists —
 * also one «уже учтено» (`alreadyCounted`, О1в), which the hand raised instead of the exchange.
 */
export const exchangeToColumnSql = (t = "t"): string =>
  `(SELECT json_build_object(
      'target', ex.target_kind, 'balanceId', b.id, 'name', COALESCE(b.name, ex.target_name),
      'received', ex.received, 'currency', ex.currency,
      'counted', CASE WHEN ex.target_kind = 'cash' THEN COALESCE(${sinceWalletStartSql(t)}, false) ELSE b.id IS NOT NULL END,
      'alreadyCounted', ex.already_counted)
     FROM transfer_exchanges ex LEFT JOIN manual_balances b ON b.id = ex.manual_balance_id
    WHERE ex.transaction_id = ${t}.id) AS exchange_to`;

async function readExchange(m: EntityManager, id: number, lock: boolean): Promise<KeptExchange | null> {
  const r = (
    await m.query(
      `SELECT target_kind AS target, manual_balance_id AS "balanceId", target_name AS name, received::float8 AS received, currency,
              already_counted AS "alreadyCounted",
              type_before AS "typeBefore", category_before AS "categoryBefore", type_source_before AS "typeSourceBefore",
              owner_rule_id_before AS "ownerRuleIdBefore", needs_label_before AS "needsLabelBefore", last_rule_id_before AS "lastRuleIdBefore"
         FROM transfer_exchanges WHERE transaction_id = $1${lock ? " FOR UPDATE" : ""}`,
      [id],
    )
  )[0] as KeptExchange | undefined;
  return r ?? null;
}

/**
 * The transfer's exchange, locked, null when it is none — after the balance it names and the balances in `also`
 * (the one a change is about to name) are locked, in id order. The caller holds the transfer's row, so nothing but a
 * deleted balance can change the exchange between the look for its balance and the lock: the exchange is then read
 * again and names no balance.
 */
export async function lockExchange(m: EntityManager, id: number, also: readonly (number | null | undefined)[] = []): Promise<KeptExchange | null> {
  const seen = await readExchange(m, id, false);
  await lockBalances(m, [seen?.balanceId, ...also]);
  return readExchange(m, id, true);
}

/** Locks the balances an exchange and its replacement touch, in one order, so two changes never wait on each other. */
async function lockBalances(m: EntityManager, ids: readonly (number | null | undefined)[]): Promise<void> {
  const known = [...new Set(ids.filter((x): x is number => typeof x === "number"))];
  if (known.length > 0) await m.query(`SELECT id FROM manual_balances WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`, [known]);
}

/** Raises a balance kept by hand by what came. The balance exists: the caller has locked it. */
export async function raiseBalance(m: EntityManager, balanceId: number, received: number): Promise<void> {
  const b = (await m.query(`SELECT amount::float8 AS amount FROM manual_balances WHERE id = $1 FOR UPDATE`, [balanceId]))[0] as { amount: number };
  await m.query(`UPDATE manual_balances SET amount = $2 WHERE id = $1`, [balanceId, raisedBalance(b.amount, received)]);
}

/**
 * Takes back from its target what the exchange added (exchangeTakeBack): a balance kept by hand loses the same amount,
 * never below zero, unless it is gone or in another currency now. Cash needs nothing: the wallet is the sum of its
 * changes, and the exchange's row is one of them. An exchange «уже учтено» (О1в) needs nothing either: it added
 * nothing, so its balance is not touched (exchangeMove). Every way an exchange ends or changes comes through here.
 */
export async function takeBack(m: EntityManager, e: KeptExchange): Promise<void> {
  if (exchangeMove(e, null).back === 0 || e.balanceId === null) return;
  const b = (await m.query(`SELECT amount::float8 AS amount, currency FROM manual_balances WHERE id = $1 FOR UPDATE`, [e.balanceId]))[0] as
    | { amount: number; currency: string }
    | undefined;
  const back = exchangeTakeBack(b ?? null, e);
  if (back.taken !== 0) await m.query(`UPDATE manual_balances SET amount = $2 WHERE id = $1`, [e.balanceId, back.next]);
}

/**
 * Keeps a new exchange with the row as it found it. The caller has already made the row an own transfer typed by the
 * owner: the database refuses an exchange for any other row (migration 0045).
 */
export async function keepExchange(m: EntityManager, id: number, e: ExchangeFacts & { name: string }, before: RowBefore, at: Date): Promise<void> {
  await m.query(
    `INSERT INTO transfer_exchanges (transaction_id, target_kind, manual_balance_id, target_name, received, currency,
                                     type_before, category_before, type_source_before, owner_rule_id_before, needs_label_before, created_at,
                                     last_rule_id_before, already_counted)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, COALESCE((SELECT max(id) FROM rules), 0), $13)`,
    [id, e.target, e.balanceId, e.name, e.received, e.currency, before.type, before.category, before.type_source, before.owner_rule_id, before.needs_label, at, e.alreadyCounted],
  );
}

/** Gives a kept exchange another target, amount or «уже учтено»; the row as the first exchange found it stays. */
export async function retargetExchange(m: EntityManager, id: number, e: ExchangeFacts & { name: string }): Promise<void> {
  await m.query(
    `UPDATE transfer_exchanges SET target_kind = $2, manual_balance_id = $3, target_name = $4, received = $5, currency = $6, already_counted = $7
      WHERE transaction_id = $1`,
    [id, e.target, e.balanceId, e.name, e.received, e.currency, e.alreadyCounted],
  );
}

/** Whether the transfer is an exchange now. */
export async function isExchanged(m: EntityManager, id: number): Promise<boolean> {
  return ((await m.query(`SELECT 1 FROM transfer_exchanges WHERE transaction_id = $1`, [id])) as unknown[]).length > 0;
}

/**
 * Ends the transfer's exchange without putting the row back: its target loses what the exchange added (nothing for
 * one «уже учтено») and the exchange is forgotten. For a type the owner gives the row by hand, which says what the row is from now on.
 * True when the row was an exchange. The caller has locked the transfer's row first, as ExchangeService does: the
 * same order everywhere, so the two never wait on each other.
 */
export async function dropExchange(m: EntityManager, id: number): Promise<boolean> {
  const kept = await lockExchange(m, id);
  if (!kept) return false;
  await takeBack(m, kept);
  await m.query(`DELETE FROM transfer_exchanges WHERE transaction_id = $1`, [id]);
  return true;
}
