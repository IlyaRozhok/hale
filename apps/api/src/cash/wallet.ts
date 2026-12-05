import type { EntityManager } from "typeorm";
import { ownPairSql } from "../domain/own-pair";
import { counterKeySql } from "../transactions/counter-key";

/** The wallet account's external id: it has no bank statement. */
export const CASH_ACCOUNT_ID = "manual:cash";

/**
 * SQL condition over `t` (transactions): a transfer between the owner's own accounts, both legs in
 * our base. Either the other leg arrived on another account within the window (the pair rule of
 * domain/own-pair.ts, an exchange between currencies included), or the counterparty IBAN is one of
 * our accounts. Nothing can be paid with such a transfer.
 */
export const internalTransferSql = (t = "t"): string =>
  `(${t}.type = 'own_transfer'
    AND (EXISTS (SELECT 1 FROM transactions pair_o JOIN accounts pair_oa ON pair_oa.id = pair_o.account_id
                   JOIN accounts pair_ta ON pair_ta.id = ${t}.account_id
                  WHERE ${ownPairSql(t, "pair_ta", "pair_o", "pair_oa")})
         OR EXISTS (SELECT 1 FROM accounts oa WHERE oa.iban IS NOT NULL AND oa.iban = ${t}.counter_iban)))`;

/**
 * SQL condition over `t` (transactions): the operation happened since the wallet start, that is on or after its
 * first day and at or after the moment it started (Б39). Cash taken earlier on the first day is already inside the
 * opening balance. Without a moment (settings written by hand) the whole first day counts. Mirrors the start check
 * of walletChange in domain/ledger.ts.
 */
export const sinceWalletStartSql = (t = "t"): string =>
  `(${t}.local_date >= (SELECT cash_start FROM settings WHERE id=1)
    AND ${t}.occurred_at >= (SELECT COALESCE(cash_started_at, '-infinity') FROM settings WHERE id=1))`;

/** SQL condition over `t` (transactions): the owner said this transfer was an exchange (О1, transfer_exchanges). */
export const exchangedSql = (t = "t"): string => `EXISTS (SELECT 1 FROM transfer_exchanges ex WHERE ex.transaction_id = ${t}.id)`;

/**
 * SQL condition over `t` (transactions) and `a` (its account): money sent to the owner's own card at
 * another bank since the wallet start. Its other leg is not at monobank, so it may have been taken
 * out there as cash. Not a transfer the owner said was an exchange (О1): what came back for it is kept with the
 * exchange, and the card's answer about cash does not apply to it while it is one.
 */
export const cardTransferSql = (t = "t", a = "a"): string =>
  `(${t}.type = 'own_transfer' AND ${t}.amount < 0 AND ${a}.kind NOT IN ('jar','cash') AND NOT ${t}.from_wallet
    AND ${sinceWalletStartSql(t)}
    AND NOT ${exchangedSql(t)}
    AND NOT ${internalTransferSql(t)})`;

/**
 * SQL for the cash such a transfer gave: the amount set for it, else all of it if the card's answer that covers
 * it is yes, else 0. A card's answer covers its transfers from the one it was given about on (from_at), until the
 * next answer (Б47.6); the card's first answer covers the earlier ones too (from_at '-infinity').
 */
export const cardCashSql = (t = "t"): string =>
  `COALESCE(${t}.cash_amount, CASE WHEN (SELECT c.withdraws FROM cash_cards c
                                          WHERE c.counter_key = ${counterKeySql(t)} AND c.from_at <= ${t}.occurred_at
                                          ORDER BY c.from_at DESC LIMIT 1)
                                   THEN -${t}.amount_uah END, 0)`;

/**
 * SQL condition: the owner has answered about such a transfer, that is cardCashSql reads an answer rather than
 * falling back to 0. An amount set for the transfer, or a card's answer that covers it (the same from_at rule).
 */
export const cardCashAnsweredSql = (t = "t"): string =>
  `(${t}.cash_amount IS NOT NULL OR EXISTS (SELECT 1 FROM cash_cards c
                                             WHERE c.counter_key = ${counterKeySql(t)} AND c.from_at <= ${t}.occurred_at))`;

/**
 * SQL for every change to the wallet, one row (d date, x bigint kopecks) each, dated by the operation's Kyiv day:
 * rows on the wallet (opening balance, operations entered by hand, counts), plus cash withdrawn at ATMs since the
 * start (sinceWalletStartSql) and cash taken from the owner's card at another bank, less deposits the owner said came from the wallet,
 * plus cash received in an exchange for a transfer since the start (О1; `exchangeCash` of walletChange in domain/ledger.ts).
 * walletBalance adds them up; the ledger check and the days restored from operations (К2) add them up by day.
 */
export const walletChangesSql = (): string =>
  `SELECT t.local_date AS d, t.amount AS x FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE a.kind='cash'
   UNION ALL
   SELECT t.local_date, -t.amount_uah FROM transactions t JOIN accounts a ON a.id=t.account_id
    WHERE a.kind NOT IN ('jar','cash') AND t.type='cash_out' AND ${sinceWalletStartSql()}
   UNION ALL
   SELECT t.local_date, ${cardCashSql()} FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE ${cardTransferSql()}
   UNION ALL
   SELECT t.local_date, -t.amount_uah FROM transactions t WHERE t.from_wallet
   UNION ALL
   SELECT t.local_date, ex.received FROM transfer_exchanges ex JOIN transactions t ON t.id = ex.transaction_id
     JOIN accounts a ON a.id = t.account_id
    WHERE ex.target_kind = 'cash' AND a.kind <> 'cash' AND ${sinceWalletStartSql()}`;

/** The recorded cash in the pocket, never stored: the sum of walletChangesSql; 0 before the wallet starts. */
export async function walletBalance(m: EntityManager): Promise<{ start: string | null; balance: number }> {
  const r = (
    await m.query(
      `SELECT s.cash_start::text AS start, COALESCE((SELECT SUM(w.x) FROM (${walletChangesSql()}) w), 0)::float8 AS balance
         FROM settings s WHERE s.id=1`,
    )
  )[0] as { start: string | null; balance: number };
  return { start: r.start, balance: r.start === null ? 0 : r.balance };
}
