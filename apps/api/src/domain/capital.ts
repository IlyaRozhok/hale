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
  /**
   * What is left to repay of every loan taken and not repaid (amount less what was repaid), whatever its day, return
   * date or kind: more loans than the limit counts at a given moment.
   */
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
  /** Every loan taken and not repaid, with what is still owed on it; one below zero counts as nothing owed. */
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
 * THE RULE FOR «ВСЕ ДЕНЬГИ», in this one place (task К1). It is the owner's decision of 5 December 2026:
 * «Из капитала вычитаем остаток основного долга, который ты должен и который ещё не учтён в «своих деньгах». …
 * Отложенное, включая Solana, входит в капитал. Долг по кредитке учитывается один раз.»
 *
 *   total = own money (cards, fop, Binance, cash) + money set aside − what is left to repay on loans taken
 *
 * - The credit card's debt is inside `cards` already (own money is balance less credit limit), so it must NOT be
 *   subtracted here: that would count one debt twice. `creditUsed` only says how much of own money it took.
 * - A loan taken is not inside own money: its money came onto a card or into the pocket and raised own money, and
 *   nothing lowers own money for the debt. So it is subtracted here, once.
 * - Not subtracted: unpaid planned payments, instalments, the tax reserve and unpaid taxes. They are obligations
 *   ahead, not money already borrowed.
 * - What others owe the person («Мне должны») is kept out of the total by the same decision. The server has no figure
 *   for it today (a loan given is only an operation's type, with no record of what came back), so there is no part.
 *
 * Days are stored as parts, so changing this function changes every day's total.
 */
export function capitalTotal(p: CapitalParts): Minor {
  return p.cards + p.fop + p.binance + p.cash + p.setAside - p.loans;
}

/** The places of the day, own money first: kind, name and hryvnias only. */
export function capitalItems(items: readonly Place[], setAside: readonly Place[]): CapitalItem[] {
  const of = (group: CapitalItem["group"]) => (p: Place): CapitalItem => ({ group, kind: p.kind, name: p.name, uah: Math.round(p.own) });
  return [...items.map(of("own")), ...setAside.map(of("setAside"))];
}
