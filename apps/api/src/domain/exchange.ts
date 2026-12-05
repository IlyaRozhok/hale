/**
 * Task О1 (the owner's decision of 5 December 2026): an outgoing transfer the person got something back for — cash,
 * or an asset kept as a balance by hand (crypto, a deposit). The money changed its form; it was not spent.
 *
 * - The limit: none. The row is stored as a transfer between own accounts (EXCHANGE_STORED_TYPE), so the ledger
 *   counts nothing for it (domain/ledger.ts), and an app that does not know exchanges still reads a type it knows.
 * - The cash wallet: grows by the cash received, as one more part of the ledger's wallet change (`exchangeCash` of
 *   LedgerRow, walletChange), so the wallet's balance and the days restored from operations (К2) see it.
 * - A balance kept by hand: grows by the amount received, in the balance's own currency (raisedBalance), and an undo
 *   takes off the same amount (exchangeTakeBack).
 * What is given and what is received are never compared here: when less came than was given, all the money falls by
 * the difference by itself, and that is the cost of the exchange.
 * Pure: no Nest, no I/O, no clock.
 */
import type { TxType } from "./classify";
import type { AccountKind } from "./ledger";
import type { Minor } from "./money";

export type ExchangeTarget = "cash" | "manual";

/** The type an exchanged transfer is stored with: no spending, no wallet change of its own. */
export const EXCHANGE_STORED_TYPE: TxType = "own_transfer";

/** The types of an outgoing row that can become an exchange: a transfer to a person, or one answered «Это мой счёт». */
export const EXCHANGEABLE_TYPES: readonly (TxType | null)[] = ["person_transfer", "own_transfer"];

/** The row an exchange is asked for, as the service read it. */
export interface ExchangeRow {
  /** Signed minor units in the account's currency; negative is money out. */
  amount: Minor;
  accountKind: AccountKind;
  type: TxType | null;
  /** Both legs of the transfer are on the person's own accounts here (cash/wallet.ts internalTransferSql). */
  internal: boolean;
  /** A deposit answered «Из кошелька». */
  fromWallet: boolean;
  /** The row closed a planned payment or is one of its parts. */
  paysPlanned: boolean;
  /** The row is an exchange already. */
  exchanged: boolean;
}

export type ExchangeRefusal = "not_outgoing" | "account" | "not_transfer" | "internal" | "pays_planned";

/**
 * Why this row cannot be an exchange; null when it can. Only money that left a bank account as a transfer: a row on
 * the wallet is changed in the wallet, a jar is outside the limit, a purchase or a payment is what it is. A transfer
 * whose other leg is on an own account here already moved its money there: an exchange would count it twice.
 */
export function exchangeRefusal(r: ExchangeRow): ExchangeRefusal | null {
  if (r.amount >= 0) return "not_outgoing";
  if (r.accountKind === "cash" || r.accountKind === "jar") return "account";
  if (r.paysPlanned) return "pays_planned";
  if (r.exchanged) return null;
  if (r.fromWallet || !EXCHANGEABLE_TYPES.includes(r.type)) return "not_transfer";
  if (r.internal) return "internal";
  return null;
}

/**
 * Kopecks an exchange puts into the cash wallet, before the wallet's start is looked at: what came, for a cash
 * exchange; nothing otherwise. It is `exchangeCash` of the ledger's row; walletChange counts it only since the start.
 */
export function exchangeWalletCash(e: { target: ExchangeTarget; received: Minor }): Minor {
  return e.target === "cash" ? e.received : 0;
}

/** A balance kept by hand after an exchange into it: what was there plus what came, in the balance's currency. */
export function raisedBalance(amount: Minor, received: Minor): Minor {
  return amount + received;
}

/**
 * What undoing (or changing) an exchange leaves on the balance it went to, and how much it really takes: the amount
 * the exchange added, never below zero. A hand edit made since is kept: only the exchange's own amount leaves, so a
 * balance raised by hand stays raised, and one lowered by hand gives only what it has. A balance that was deleted
 * (`null`), or re-entered in another currency, is left alone: the amount is not in its units any more.
 */
export function exchangeTakeBack(
  balance: { amount: Minor; currency: string } | null,
  e: { received: Minor; currency: string },
): { next: Minor | null; taken: Minor } {
  if (balance === null) return { next: null, taken: 0 };
  if (balance.currency !== e.currency) return { next: balance.amount, taken: 0 };
  const next = Math.max(balance.amount - e.received, 0);
  return { next, taken: balance.amount - next };
}

export interface ExchangeFacts {
  target: ExchangeTarget;
  /** The balance kept by hand; null for cash, and for one deleted since. */
  balanceId: number | null;
  received: Minor;
  currency: string;
}

/** The request asks for the exchange already kept: nothing is done, so a repeated request never adds twice. */
export function sameExchange(kept: ExchangeFacts, asked: ExchangeFacts): boolean {
  return kept.target === asked.target && kept.balanceId === asked.balanceId && kept.received === asked.received && kept.currency === asked.currency;
}

/**
 * Whether an undo puts the row back exactly as the exchange found it. A row typed by hand alone, automatically, or
 * before rules were marked (owner_rule_id −1) always is. One typed through a recipient's answer (a rule) only while
 * that rule still gives the same type: when the answer was changed or deleted since, the other rows of that recipient
 * were retyped without this one, and it is recognised afresh under the answers of now instead.
 */
export function restoresExactly(before: { typeBefore: string | null; ownerRuleIdBefore: number | null }, rule: { type: string } | null): boolean {
  if (before.ownerRuleIdBefore === null || before.ownerRuleIdBefore <= 0) return true;
  return rule !== null && rule.type === before.typeBefore;
}
