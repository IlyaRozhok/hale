import type { Minor } from "./money";

/**
 * All the money on a Kyiv day (task К1), in whole hryvnia kopecks, kept apart by kind so the rule for the total can
 * change without the stored days changing.
 */
export interface CapitalParts {
  /**
   * Own money on bank accounts other than the fop account, as the limit counts it: balance less credit limit, so it
   * is below zero by the used part of a credit limit. The cash wallet is not in it.
   */
  cards: Minor;
  /** Own money on the fop account. */
  fop: Minor;
  /** Binance and every other balance kept by hand that counts as own money. */
  binance: Minor;
  /** The cash wallet. */
  cash: Minor;
  /** Accounts and balances the person keeps out of own money, at the day's rate. */
  setAside: Minor;
  /** How far bank accounts are below zero: the used part of the credit limits. Already inside `cards` (and `fop`). */
  creditUsed: Minor;
  /** What is still owed on the open loans taken. */
  loans: Minor;
}

/** One place money lies, for a later screen to draw layers: no ids, no account numbers. */
export interface CapitalItem {
  group: "own" | "setAside";
  kind: string;
  name: string;
  uah: Minor;
}

/** A place money lies as `TodayService` lists it (`OwnMoneyItemDto`): only what is read here. */
interface Place {
  kind: string;
  name: string;
  /** Hryvnia kopecks; below zero for a bank account in its credit limit. */
  own: Minor;
  source?: "account" | "manual" | "cash";
}

export interface CapitalInput {
  /** The limit's cards slot: own bank accounts other than fop, and the cash wallet. */
  cardsMoney: Minor;
  fopMoney: Minor;
  binanceMoney: Minor;
  /** The cash wallet, already inside `cardsMoney`. */
  cash: Minor;
  /** The places own money lies; they add up to own money. */
  items: readonly Place[];
  /** The places kept out of own money. */
  setAside: readonly Place[];
  /** Every open loan taken, with what is still owed on it. */
  loans: readonly { remaining: Minor }[];
}

/**
 * The day's parts from the figures the limit is already computed from: nothing is counted another way here. The used
 * credit is not a separate figure of the limit: own money is balance less credit limit, so it is read as how far each
 * bank account is below zero.
 */
export function capitalParts(i: CapitalInput): CapitalParts {
  const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
  return {
    cards: Math.round(i.cardsMoney - i.cash),
    fop: Math.round(i.fopMoney),
    binance: Math.round(i.binanceMoney),
    cash: Math.round(i.cash),
    setAside: Math.round(sum(i.setAside.map((p) => p.own))),
    creditUsed: Math.round(sum(i.items.filter((p) => p.source === "account" && p.own < 0).map((p) => -p.own))),
    loans: Math.round(sum(i.loans.map((l) => Math.max(0, l.remaining)))),
  };
}

/**
 * THE RULE FOR «ВСЕ ДЕНЬГИ», in this one place (task К1). It is the lead agent's proposal, NOT the owner's decision:
 * what counts as capital (whether money set aside and Solana enter it, whether loans and the used credit limit are
 * taken off) is still to be asked. Days are stored as parts, so changing this function changes every day's total.
 *
 *   total = own money (cards, fop, Binance, cash; the credit card's debt is already in it) + money set aside − open loans
 *
 * The used credit is inside `cards` already (own money is balance less credit limit), so it must NOT be subtracted
 * here: that would count the same debt twice. `creditUsed` is stored only to say how much of own money it took.
 */
export function capitalTotal(p: CapitalParts): Minor {
  return p.cards + p.fop + p.binance + p.cash + p.setAside - p.loans;
}

/** The places of the day, own money first: kind, name and hryvnias only. */
export function capitalItems(items: readonly Place[], setAside: readonly Place[]): CapitalItem[] {
  const of = (group: CapitalItem["group"]) => (p: Place): CapitalItem => ({ group, kind: p.kind, name: p.name, uah: Math.round(p.own) });
  return [...items.map(of("own")), ...setAside.map(of("setAside"))];
}
