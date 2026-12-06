// All the money of days the server kept no row for (task К2), worked back from a day whose figures are known.
// Pure: no Nest, no I/O, no clock. The rule for the total stays in capital.ts; here only the parts of a past day.
//
// What can be worked back, and how:
// - bank accounts (cards, fop, jars): the balance now less every operation after the day, each account on its own
//   and in its own currency, then split into the kinds the way «Сегодня» splits them (ownPart);
// - the cash wallet: its changes added up to the end of the day;
// - what is owed on loans: from the day a loan was taken to the day it was repaid.
// What cannot: Binance and every balance kept by hand have no history, so the anchor's value is carried back as it is
// and the day says so (`carried`).
// The one thing known about a balance kept by hand (task К2а): an exchange (О1) says on which day a transfer brought
// how much into it. The days before that transfer do not hold that amount (exchangesOff).
//
// The anchor's own figures are never recomputed. A day is the anchor's figure plus the change the operations give
// between that day and the anchor day, so the restored days join the anchor's row without a step even where the row
// and the operations disagree.
import type { CapitalParts } from "./capital";
import { ownPart } from "./ledger";
import { type Minor, addDays, kyivDate } from "./money";

/**
 * What a restored day could not work back and holds as the anchor had it: `binance` — the whole part (Binance and own
 * balances kept by hand); `setAsideManual` — the balances kept by hand inside `setAside` (its bank accounts are
 * restored); `fxRate` — a currency account counted at a rate later than the day, because no rate that old is stored;
 * `exchangeNotApplied` — an exchange made after the day brought money into a balance kept by hand, and it could not be
 * taken off the carried figure, or not all of it (exchangesOff): the day may hold that money twice.
 */
export type CarriedPart = "binance" | "setAsideManual" | "fxRate" | "exchangeNotApplied";

/** A bank account (never the cash wallet) as it is now. */
export interface HistoryAccount {
  id: number;
  /** accounts.kind; only 'fop' is told apart here: it has its own part. */
  kind: string;
  /** Alpha code, e.g. 'UAH'. */
  currency: string;
  /** Whether it is own money (countsAsOwn); the mark of now is applied to every past day. */
  own: boolean;
  /** Balance less credit limit now, in minor units of the account's currency. */
  net: Minor;
}

/** What the operations of one account added up to on one Kyiv day, in the account's currency. */
export interface HistoryMove {
  accountId: number;
  date: string;
  amount: Minor;
}

/** The last stored rate of a Kyiv day: hryvnias for one unit of the currency. */
export interface DayRate {
  currency: string;
  date: string;
  rate: number;
}

export interface HistoryLoan {
  amount: Minor;
  repaidAmount: Minor;
  /** The Kyiv day it was taken. */
  receivedOn: string;
  /** When it was repaid in full; null while it is open. */
  repaidAt: Date | null;
  /** Closed with no known day (loans from before tracking closed in one go): `repaidAt` is not that day. */
  repaidDateUnknown: boolean;
}

/**
 * An exchange that stands (О1, transfer_exchanges) into a balance kept by hand. One into the cash wallet is not given
 * here: the wallet has its own history, and the exchange is one of its changes already (walletChangesSql).
 */
export interface HistoryExchange {
  /** The Kyiv day of the transfer. */
  date: string;
  /** The Kyiv day the exchange was recorded: that day the balance was raised by `received`. */
  recordedOn: string;
  /** What came, in minor units of `currency`: the balance's currency when the exchange was recorded. */
  received: Minor;
  currency: string;
  /** The balance as it is now: its currency and whether it counts as own money; null when it was deleted since. */
  balance: { currency: string; own: boolean } | null;
  /**
   * «Уже учтено» (О1в): the exchange was recorded without raising the balance — the person had raised it by hand for
   * this purchase earlier. So `recordedOn` is NOT the day the balance got the amount; it got it before.
   */
  alreadyCounted: boolean;
}

export interface HistoryInput {
  /** The day whose figures are known: the earliest real row, or today's computed figures. */
  anchor: { date: string; parts: CapitalParts };
  /** The Kyiv days to restore, each before the anchor day. */
  days: readonly string[];
  accounts: readonly HistoryAccount[];
  /** Every account's operations by day, from the earliest day asked for up to now. */
  moves: readonly HistoryMove[];
  /** The cash wallet's changes by day (cash/wallet.ts walletChangesSql), all of them; empty while there is no wallet. */
  cashByDay: readonly { date: string; amount: Minor }[];
  rates: readonly DayRate[];
  /** Every loan on record, open or repaid. */
  loans: readonly HistoryLoan[];
  /** Every exchange into a balance kept by hand that stands now; left out, none. */
  exchanges?: readonly HistoryExchange[];
}

/** Hryvnia kopecks taken off the carried parts of a day for the exchanges made after it. */
export interface ExchangedOff {
  /** Off `binance`: balances kept by hand that count as own money. */
  binance: Minor;
  /** Off `setAside`: balances kept by hand out of own money. */
  setAside: Minor;
}

export interface RestoredDay {
  date: string;
  parts: CapitalParts;
  carried: CarriedPart[];
  /** What the exchanges made after the day took off its carried parts; already inside `parts`. */
  exchanged: ExchangedOff;
}

/** The rate a day's money is counted at: the last one stored by that day, else the earliest one there is (`late`). */
function rateOn(rates: readonly DayRate[], currency: string, day: string): { rate: number; late: boolean } | null {
  let before: DayRate | null = null;
  let earliest: DayRate | null = null;
  for (const r of rates) {
    if (r.currency !== currency) continue;
    if (r.date <= day && (before === null || r.date > before.date)) before = r;
    if (earliest === null || r.date < earliest.date) earliest = r;
  }
  if (before) return { rate: before.rate, late: false };
  return earliest ? { rate: earliest.rate, late: true } : null;
}

/** What the bank accounts held at the end of `day`, by kind, and whether a rate later than the day had to be used. */
function accountsOn(i: HistoryInput, day: string): { cards: Minor; fop: Minor; setAside: Minor; creditUsed: Minor; lateRate: boolean } {
  const out = { cards: 0, fop: 0, setAside: 0, creditUsed: 0, lateRate: false };
  for (const a of i.accounts) {
    const net = a.net - i.moves.reduce((s, m) => (m.accountId === a.id && m.date > day ? s + m.amount : s), 0);
    let rate = 1;
    if (a.currency !== "UAH") {
      // No rate at all counts as nothing, as on «Сегодня».
      const r = rateOn(i.rates, a.currency, day);
      rate = r?.rate ?? 0;
      if (r?.late && net !== 0) out.lateRate = true;
    }
    const part = ownPart(net, a.own);
    if (part.setAside > 0) {
      out.setAside += Math.round(part.setAside * rate);
      continue;
    }
    const own = Math.round(part.own * rate);
    if (a.kind === "fop") out.fop += own;
    else out.cards += own;
    if (own < 0) out.creditUsed -= own;
  }
  return out;
}

/**
 * What was owed on the loans at the end of `day`. Only whole days are on record: the day a loan was taken and the day
 * it was repaid in full. When its parts were repaid is not stored, so a loan repaid later counts in full until its last
 * day, and an open one counts by what is left of it now.
 */
function owedOn(loans: readonly HistoryLoan[], day: string): Minor {
  let owed = 0;
  for (const l of loans) {
    if (l.receivedOn > day) continue;
    if (l.repaidAt === null) owed += Math.max(0, l.amount - l.repaidAmount);
    else if (!l.repaidDateUnknown && kyivDate(l.repaidAt) > day) owed += l.amount;
  }
  return owed;
}

const cashOn = (i: HistoryInput, day: string): Minor => i.cashByDay.reduce((s, c) => (c.date <= day ? s + c.amount : s), 0);

export interface ExchangesOffInput {
  /** The Kyiv day the carried figures are of. */
  anchorDate: string;
  /** The most that can leave each carried part: what the anchor holds on balances kept by hand, never below zero. */
  held: ExchangedOff;
  exchanges: readonly HistoryExchange[];
  rates: readonly DayRate[];
}

/**
 * Task К2а (the owner's decision of 6 December 2026, «Да, через «Обмен»»): what the exchanges take off the carried
 * balances of `day`, a day before the anchor day.
 *
 * The carried figure is the anchor's: the balances kept by hand as they stood on the anchor day, at that day's rate.
 * An exchange for a transfer of Kyiv day D raised its balance by `received`, so on every day before D the balance was
 * lower by it. The card's history already shows the money leaving on D; without this the days before D hold that
 * money twice, on the card and inside the balance, and the graph falls by it on D though nothing was lost. With it
 * the money only changes its part on D, as rule К1 says an exchange does.
 *
 *   taken off a day = the sum of `received`, at the anchor day's rate, of the exchanges with day < D <= anchor day
 *
 * - Off which part: `binance` when the balance counts as own money now, `setAside` otherwise (the mark of now, as for
 *   bank accounts).
 * - At the anchor day's rate, not the day's own: the carried figure is units at the anchor's rate, and the exchange's
 *   units leave it at the same rate. A figure at another rate would leave a remainder that is no one's money.
 * - A transfer after the anchor day, and a day on or after D: nothing. The anchor's figure does not hold the first,
 *   and on the second the asset was already there.
 * - An exchange that was undone has no record and is not here.
 *
 * NOTHING IS GUESSED. An exchange is left out, and the days before D say `notApplied`, when its amount cannot be
 * shown to be inside the anchor's figure in known units:
 * - the balance is gone (when it went, and whether the anchor still held it, is not on record);
 * - the balance is in another currency now than the exchange was recorded in (no rate between the two is assumed);
 * - there is no rate for the currency by the anchor day (the anchor counts such a balance as nothing);
 * - the exchange was recorded after the anchor day, and is not «уже учтено». The anchor is then a stored row written
 *   before the exchange raised the balance: it holds the amount only if the person had already raised the balance by
 *   hand, which is not on record. Taken off where the row does not hold it, every earlier day would be too low by
 *   the amount for good.
 *
 * «УЖЕ УЧТЕНО» (task О1в) is that record. Such an exchange raised nothing when it was made: the person says the
 * balance already held the amount, raised by hand. So for it the day of the record means nothing, and it is taken off
 * the days before D like an exchange recorded by the anchor day — also when it was recorded after the anchor day.
 * THE ASSUMPTION, which nothing on record can check: the hand raised the balance NO LATER THAN THE ANCHOR DAY, so the
 * anchor's figure holds the amount. The owner said so for his purchases made before 6 December 2026, the day of his
 * earliest real row («Вы поднимали остаток Solana руками за покупки, сделанные до 6 декабря?» — «Да, поднял»). Where
 * the balance was raised by hand only after the anchor day, the days before D come out too low by the amount.
 * A transfer after the anchor day is left alone as any other (the first rule above), and the other reasons to leave
 * an exchange out — the balance gone or in another currency now, no rate, no more than `held` — hold for it too.
 * Never more leaves a part than `held`: a balance lowered by hand since gives only what there is (as exchangeTakeBack
 * does), and the day says `notApplied` for the rest.
 */
export function exchangesOff(i: ExchangesOffInput, day: string): ExchangedOff & { notApplied: boolean } {
  const out = { binance: 0, setAside: 0, notApplied: false };
  for (const e of i.exchanges) {
    if (e.date <= day || e.date > i.anchorDate) continue;
    const rate = e.currency === "UAH" ? { rate: 1, late: false } : rateOn(i.rates, e.currency, i.anchorDate);
    // Raised by the exchange itself after the anchor's row was written: the row does not hold the amount.
    const afterAnchor = !e.alreadyCounted && e.recordedOn > i.anchorDate;
    if (e.balance === null || e.balance.currency !== e.currency || afterAnchor || rate === null || rate.late) {
      out.notApplied = true;
      continue;
    }
    out[e.balance.own ? "binance" : "setAside"] += Math.round(e.received * rate.rate);
  }
  for (const part of ["binance", "setAside"] as const) {
    const most = Math.max(0, i.held[part]);
    if (out[part] <= most) continue;
    out[part] = most;
    out.notApplied = true;
  }
  return out;
}

/**
 * The parts of each day asked for, in the order given. Every figure is the anchor's plus the change between the day
 * and the anchor day; what cannot be worked back keeps the anchor's value and is named in `carried`. The balances
 * kept by hand are the anchor's less what the exchanges made after the day brought into them (exchangesOff).
 */
export function restoreCapital(i: HistoryInput): RestoredDay[] {
  const at = (day: string) => ({ accounts: accountsOn(i, day), cash: cashOn(i, day), loans: owedOn(i.loans, day) });
  const anchor = at(i.anchor.date);
  const p = i.anchor.parts;
  const exchanges: ExchangesOffInput = {
    anchorDate: i.anchor.date,
    // The set-aside money kept by hand is the anchor's less its bank accounts, which the operations restore.
    held: { binance: p.binance, setAside: p.setAside - anchor.accounts.setAside },
    exchanges: i.exchanges ?? [],
    rates: i.rates,
  };
  return i.days.map((date) => {
    const d = at(date);
    const { notApplied, ...exchanged } = exchangesOff(exchanges, date);
    const carried: CarriedPart[] = ["binance", "setAsideManual"];
    if (d.accounts.lateRate) carried.push("fxRate");
    if (notApplied) carried.push("exchangeNotApplied");
    return {
      date,
      parts: {
        cards: p.cards + d.accounts.cards - anchor.accounts.cards,
        fop: p.fop + d.accounts.fop - anchor.accounts.fop,
        binance: p.binance - exchanged.binance,
        cash: p.cash + d.cash - anchor.cash,
        setAside: p.setAside + d.accounts.setAside - anchor.accounts.setAside - exchanged.setAside,
        creditUsed: Math.max(0, p.creditUsed + d.accounts.creditUsed - anchor.accounts.creditUsed),
        loans: Math.max(0, p.loans + d.loans - anchor.loans),
      },
      carried,
      exchanged,
    };
  });
}

export interface BackfillSpan {
  /** The anchor's Kyiv day. */
  anchor: string;
  trackingStart: string;
  /** The Kyiv day of the earliest stored operation; null when there is none. */
  earliestOperation: string | null;
  /** The longest span of days a reader can ask for, the anchor day counted. */
  maxDays: number;
  /** How many days before the anchor at most; left out, as far back as the rest allows. */
  days?: number;
}

/**
 * The days to restore, oldest first: from the day tracking began to the day before the anchor, never earlier than the
 * earliest stored operation (before it there is nothing to take off), and with the anchor day never more than
 * `maxDays`. None when no operation is stored.
 */
export function backfillDays(s: BackfillSpan): string[] {
  if (s.earliestOperation === null) return [];
  let from = s.trackingStart > s.earliestOperation ? s.trackingStart : s.earliestOperation;
  const limits = [addDays(s.anchor, -(s.maxDays - 1))];
  if (s.days !== undefined) limits.push(addDays(s.anchor, -s.days));
  for (const l of limits) if (l > from) from = l;
  const out: string[] = [];
  for (let d = from; d < s.anchor; d = addDays(d, 1)) out.push(d);
  return out;
}
