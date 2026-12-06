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
 * - «Уже учтено» (task О1в, the owner's answer of 6 December 2026): the person raised the balance by hand for the
 *   purchase before marking the transfer. The exchange is recorded, the transfer is no spending, and the balance is
 *   left alone — when it is made, changed and ended (exchangeRaised, exchangeMove).
 * THE INVARIANT: a transaction that is an exchange is never spending. It holds because the row stays
 * EXCHANGE_STORED_TYPE, typed by the owner, for as long as the exchange stands: whatever gives a row another type
 * either leaves an exchanged row alone or ends its exchange first, and the database refuses the rest (the triggers of
 * migration 0045).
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
  /** «Уже учтено» (О1в): the balance held what came before the exchange was recorded, so the exchange raised nothing. */
  alreadyCounted: boolean;
}

/**
 * Whether the exchange itself put its amount on a balance kept by hand. Only then is there something of the
 * exchange's own to take back when it ends or changes. Not for cash (the wallet is the sum of its changes, and the
 * exchange's row is one of them), and not for an exchange «уже учтено»: the hand raised that balance, not the exchange.
 */
export function exchangeRaised(e: ExchangeFacts): boolean {
  return e.target === "manual" && !e.alreadyCounted;
}

/**
 * The request asks for the exchange already kept: nothing is done, so a repeated request never adds twice. The request
 * names a target and an amount, no currency, so the currency is not compared: an exchange keeps the currency it was
 * made in even after its balance was re-entered in another one, and the same request again still adds nothing.
 * Another amount is then recorded in the balance's currency of now, and adds nothing either (exchangeAdds).
 * «Уже учтено» said or taken back is a change even with the same target and amount: it moves the amount (exchangeMove).
 */
export function sameExchange(kept: ExchangeFacts, asked: ExchangeFacts): boolean {
  return (
    kept.target === asked.target &&
    kept.balanceId === asked.balanceId &&
    kept.received === asked.received &&
    kept.alreadyCounted === asked.alreadyCounted
  );
}

/**
 * What a new or changed exchange adds to the balance kept by hand it names (`kept`: the exchange it replaces, null
 * for none; what that one added is taken back separately, exchangeTakeBack). Cash adds to no balance: the wallet is
 * the sum of its changes.
 *
 * One exchange adds its amount once. The rare case: the SAME balance was re-entered in another currency since the
 * kept exchange. The figure entered by hand then already holds what the transfer brought, and the earlier amount
 * cannot be taken back from it (other units), so adding the new amount would count the one transfer twice. Nothing is
 * added: the exchange is only recorded anew, in the balance's currency of now, and a later undo takes off exactly
 * that recorded amount. The difference between the new amount and what the earlier one was worth is not applied.
 * That case is only about a kept exchange that raised the balance itself: one «уже учтено» put nothing there, so
 * there is nothing of it inside the hand's figure to protect.
 *
 * An exchange asked for as «уже учтено» adds nothing, whatever it replaces.
 */
export function exchangeAdds(kept: ExchangeFacts | null, asked: ExchangeFacts): Minor {
  if (!exchangeRaised(asked)) return 0;
  const reEntered = kept !== null && exchangeRaised(kept) && kept.balanceId === asked.balanceId && kept.currency !== asked.currency;
  return reEntered ? 0 : asked.received;
}

/**
 * Task О1в: what one step in the life of a transfer's exchange moves on the balances kept by hand. `kept` is the
 * exchange that stands (null: none yet), `asked` the one it becomes (null: it is ended — an undo, or a type given to
 * the row by hand).
 * - `back`: the amount asked back from the balance `kept` went to — what `kept` itself put there, so nothing for cash
 *   and nothing for one «уже учтено». How much of it the balance really gives is exchangeTakeBack (never below zero;
 *   a balance gone or in another currency now is left alone).
 * - `adds`: the amount the balance `asked` names gets (exchangeAdds).
 * `back` is taken first, then `adds` is added.
 *
 * ONE TRANSFER IS COUNTED ONCE, in every direction (a = the amount of `kept`, b = the amount of `asked`):
 *
 *   kept                  → asked                 | back (from kept's balance) | adds (to asked's balance)
 *   none                  → balance               | 0                          | b
 *   none                  → balance, уже учтено   | 0                          | 0
 *   none                  → cash                  | 0                          | 0 (the wallet grows by its own change)
 *   balance               → same balance          | a                          | b
 *   balance               → same, уже учтено      | a                          | 0     false → true
 *   balance, уже учтено   → same balance          | 0                          | b     true → false
 *   balance, уже учтено   → same, уже учтено      | 0                          | 0
 *   balance               → other balance         | a                          | b
 *   balance               → other, уже учтено     | a                          | 0
 *   balance, уже учтено   → other balance         | 0                          | b
 *   balance, уже учтено   → other, уже учтено     | 0                          | 0
 *   balance               → cash                  | a                          | 0
 *   balance, уже учтено   → cash                  | 0                          | 0
 *   cash                  → balance               | 0                          | b
 *   cash                  → balance, уже учтено   | 0                          | 0
 *   balance               → ended                 | a                          | —
 *   balance, уже учтено   → ended                 | 0                          | —
 *   cash                  → ended                 | 0                          | —
 *   The same balance re-entered in another currency since `kept` (the rule of exchangeAdds):
 *   balance               → same (any flag)       | a (not given: other units) | 0
 *   balance, уже учтено   → same balance          | 0                          | b
 *
 * So after any chain of steps a balance holds, of this transfer, exactly what the exchange that stands put there:
 * its amount, or nothing when it is «уже учтено», cash, or ended.
 */
export function exchangeMove(kept: ExchangeFacts | null, asked: ExchangeFacts | null): { back: Minor; adds: Minor } {
  return {
    back: kept !== null && exchangeRaised(kept) ? kept.received : 0,
    adds: asked === null ? 0 : exchangeAdds(kept, asked),
  };
}

/**
 * Whether an undo puts the row back exactly as the exchange found it. While the exchange stood, answers about the
 * recipient retyped the recipient's other rows without this one, so two things can make its old type stale:
 * - `ruleBehind`: the rule it was typed through (owner_rule_id above 0), as it is now, null when it is gone. Changed
 *   or deleted, the type it gave is no longer anyone's answer.
 * - `answeredSince`: an answer about the recipient given after the exchange that matches the row, null for none.
 *   Giving another type, it is what the row would have become with the recipient's other rows — also for a row with
 *   no rule behind it (typed by hand alone, before rules were marked, or under an answer that stored no rule).
 * In both cases the row is recognised afresh under the answers of now instead. An answer that was already there when
 * the exchange was made is not `answeredSince`: a type the owner gave by hand in spite of it comes back as it was.
 */
export function restoresExactly(
  before: { typeBefore: string | null; ownerRuleIdBefore: number | null },
  ruleBehind: { type: string } | null,
  answeredSince: { type: string } | null,
): boolean {
  if (answeredSince !== null && answeredSince.type !== before.typeBefore) return false;
  if (before.ownerRuleIdBefore === null || before.ownerRuleIdBefore <= 0) return true;
  return ruleBehind !== null && ruleBehind.type === before.typeBefore;
}
