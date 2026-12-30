import { type CapitalParts, capitalTotal } from "./capital";
import type { Minor } from "./money";

export interface ShelvesInput {
  /** Free money until the income, of the same moment as `capital`: the limit engine's live `free` (`computeDaily`). */
  free: Minor;
  /** The money by kind at that moment, as the day's row of «Мои деньги» would store it (`capitalParts`). */
  capital: CapitalParts;
}

/** The three shelves of «Сегодня» and «Мои деньги» at one moment (task СБ1), in whole hryvnia kopecks. */
export interface Shelves {
  /** «Свободно»: free money until the income; below zero in the shortage. */
  free: Minor;
  /** «Обещано»: own money less free money. */
  promised: Minor;
  /** «Отложено»: what the person keeps out of own money. */
  setAside: Minor;
  /** «Мои деньги» now: the parts and their total by the one rule (`capitalTotal`). */
  capital: CapitalParts & { total: Minor };
}

/**
 * The money on the accounts divided into three shelves (task СБ1; the owner's answer «13А» of 29 December 2026). No
 * new accounting: every figure is one the server already has, taken from one moment so that they add up.
 *
 *   free + promised = own money (cards, fop, Binance, cash)
 *   free + promised + setAside = the money on the accounts
 *   free + promised + setAside − loans = «Мои деньги» (`capitalTotal`)
 *
 * - `promised` is own money less free money, which is what the limit takes off own money before spreading it over the
 *   days: payments before the income, the tax reserve, what was borrowed and is to be returned (`LimitParts`). It is
 *   not added up from them here: the limit engine is the one place that knows them.
 * - Nothing is clamped. With free money below zero `promised` is more than own money; with own money below zero (a
 *   card in its credit limit) `free` and `promised` still add up to it. How a figure below zero is drawn is the app's.
 * - The loans are the capital's (`CapitalParts.loans`: what is left of every loan taken), not the limit's `borrowed`,
 *   which holds only the loans that lower free money now. So a loan can be inside `promised` and inside `loans` at
 *   once: the first says the money on the account is not free, the second that it is not the person's.
 * - Own money is read from `capital`, not passed beside it, so the shelves and «Мои деньги» cannot be of two moments.
 */
export function shelves(i: ShelvesInput): Shelves {
  const c = i.capital;
  const own = c.cards + c.fop + c.binance + c.cash;
  return {
    free: i.free,
    promised: own - i.free,
    setAside: c.setAside,
    capital: { ...c, total: capitalTotal(c) },
  };
}
