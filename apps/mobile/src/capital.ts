import type { CapitalDayDto, CapitalDto, InsightsMonthDto, RunwayDto, TodayDto } from "@hale/contracts";
import { formatMoney, formatSignedMoney, shiftDate, shortDate } from "./format";
import type { CategoryList } from "./labels";
import { monthSection } from "./monthSection";
import { paymentsSection } from "./paymentsSection";

// Pure: what the capital screen of «Сегодня» shows and says (task К3). No native imports.
//
// Nothing here counts money. Every figure is the server's: the day's capital and its parts (`GET /capital`), the
// free money and the runway's payments (`GET /today`), the month's spending (`GET /insights/month`). The only
// arithmetic is the difference of two of the server's totals, for the change over a period.

export type PeriodKey = "week" | "month" | "quarter" | "year";

/**
 * The periods of the chart, in the order of the switch. `days` is how far back the period starts from today; `change`
 * is the whole phrase about the change over it, with the amount's place marked, so it can be translated as it is.
 */
export const PERIODS: readonly { key: PeriodKey; title: string; days: number; change: string }[] = [
  { key: "week", title: "Неделя", days: 7, change: "{sum} за 7 дней" },
  { key: "month", title: "Месяц", days: 30, change: "{sum} за 30 дней" },
  { key: "quarter", title: "3 месяца", days: 90, change: "{sum} за 90 дней" },
  { key: "year", title: "Год", days: 365, change: "{sum} за год" },
];
export const DEFAULT_PERIOD: PeriodKey = "month";

const periodOf = (key: PeriodKey) => PERIODS.find((p) => p.key === key)!;

/**
 * The days `GET /capital` is asked for: from the period's count of days before `today` to `today`, both counted.
 * `today` is the Kyiv day the server named in `GET /today`, so the phone's own clock and zone take no part.
 */
export function capitalRange(today: string, key: PeriodKey): { from: string; to: string } {
  return { from: shiftDate(today, -periodOf(key).days), to: today };
}

/** The capital row of the day «Сегодня» shows; null from an older server, after a failed request and with no such row. */
export function capitalToday(dto: CapitalDto | null | undefined, today: string): CapitalDayDto | null {
  return dto?.days.find((d) => d.date === today) ?? null;
}

/**
 * How the capital changed over the period: today's total less the total of the period's first day, in kopecks.
 * Null when either day has no row — then nothing is said, rather than a change counted from some other day.
 */
export function capitalChange(days: readonly CapitalDayDto[], from: string, today: string): number | null {
  const start = days.find((d) => d.date === from);
  const now = days.find((d) => d.date === today);
  return start && now ? now.total - start.total : null;
}

export interface ChangeLine {
  /** «+₴8,200», «−₴3,100», «₴0». */
  amount: string;
  /** The period's whole phrase, «{sum} за 30 дней»: the head draws the amount in its place, in its own colour. */
  template: string;
  /** A rise that reads above «₴0»: the amount is sage. A fall is plain text, never red. */
  up: boolean;
  label: string;
}

export function changeLine(delta: number, key: PeriodKey): ChangeLine {
  const amount = formatSignedMoney(delta);
  const template = periodOf(key).change;
  return { amount, template, up: amount.startsWith("+"), label: template.replace("{sum}", amount) };
}

/** Whole phrases, so they can be translated as they are. */
export const CAPITAL = "Капитал";
const HEAD = "Капитал {sum}";
const HEAD_CHANGE = "Капитал {sum}, {change}";

/** The head said aloud: the day's total, and the change when there is one. */
export const headLabel = (total: number, change: ChangeLine | null): string =>
  (change ? HEAD_CHANGE.replace("{change}", change.label) : HEAD).replace("{sum}", formatMoney(total));
export const PARTS_TITLE = "Из чего состоит";
const PARTS: readonly { key: "cards" | "fop" | "binance" | "cash" | "setAside"; label: string }[] = [
  { key: "cards", label: "Карты" },
  { key: "fop", label: "ФОП" },
  { key: "binance", label: "Binance" },
  { key: "cash", label: "Наличные" },
  { key: "setAside", label: "Отложено" },
];
const LOANS = "Займы";
const CREDIT = "в том числе долг по кредитке {sum}";

/** A part that would read «₴0» is not shown. */
const reads = (kopecks: number): boolean => Math.round(Math.abs(kopecks) / 100) > 0;

export interface CapitalParts {
  rows: { key: string; label: string; value: string }[];
  /** The used credit, already inside «Карты»: a quiet line for reference, never taken off again. Null when there is none. */
  credit: string | null;
  total: { label: string; value: string };
}

/**
 * «Из чего состоит»: the server's parts of the day as they are, the loans with a minus, and the server's own total.
 * Nothing is added up here.
 */
export function capitalParts(day: CapitalDayDto): CapitalParts {
  const rows = PARTS.filter((p) => reads(day[p.key])).map((p) => ({ key: p.key as string, label: p.label, value: formatMoney(day[p.key]) }));
  if (reads(day.loans)) rows.push({ key: "loans", label: LOANS, value: formatMoney(-day.loans) });
  return {
    rows,
    credit: reads(day.creditUsed) ? CREDIT.replace("{sum}", formatMoney(day.creditUsed)) : null,
    total: { label: CAPITAL, value: formatMoney(day.total) },
  };
}

/** One whole phrase per month, so each can be translated as it is. */
const SPENT_IN = [
  "Потрачено в январе",
  "Потрачено в феврале",
  "Потрачено в марте",
  "Потрачено в апреле",
  "Потрачено в мае",
  "Потрачено в июне",
  "Потрачено в июле",
  "Потрачено в августе",
  "Потрачено в сентябре",
  "Потрачено в октябре",
  "Потрачено в ноябре",
  "Потрачено в декабре",
] as const;

/** month is 1..12. */
export const spentInMonth = (month: number): string => SPENT_IN[month - 1]!;

const FREE = "Свободно до дохода";
const FREE_30 = "Свободно на 30 дней";
const SHORT = "Не хватает до дохода";
const SHORT_30 = "Не хватает на 30 дней";
const PAYMENTS = "Платежи до дохода";
const PAYMENTS_VALUE = "{n} · {sum}";
const PAYMENTS_SPOKEN = "{n}, {sum}";
const ROW_SPOKEN = "{label}: {value}";

export type CapitalRowKey = "until" | "payments" | "month";

export interface CapitalRow {
  key: CapitalRowKey;
  label: string;
  value: string;
  /** A shortage: the figure is sand. Nothing here is red. */
  sand: boolean;
  /** The row said aloud. */
  spoken: string;
}

/**
 * The rows under the chart, each the short form of a section «Сегодня» already has and opens on a touch:
 * - «Свободно до дохода» — `state.free` of `GET /today`: the free money the day's limit is a share of (the «свободно»
 *   of «Как посчитан лимит»). Below zero it is what is missing, in sand («Не хватает до дохода»). It is not the
 *   runway's reserve: that is what is left on the income's day if every day spends its limit — about ₴0 by
 *   construction when the limit is the free money's share, and below zero after a day a little over the limit. The
 *   sheet the row opens shows the reserve under its own exact caption («к доходу, 7 ноя»). With no income date the
 *   stretch is 30 days long and the row says so. The row needs a runway, because its sheet does.
 * - «Платежи до дохода» — how many unpaid payments stand before the income and their sum, as `paymentsSection` counts.
 * - «Потрачено в декабре» — the month's spending, as `monthSection` and «Итоги» show it.
 * A row with nothing to say is left out, as its section would be: no runway (an older server), no payments, no
 * «Итоги» or nothing spent.
 */
export function capitalRows(i: {
  /** `state.free` of `GET /today`, in kopecks. */
  free: number;
  runway: RunwayDto | null | undefined;
  upcoming: TodayDto["upcoming"];
  today: string;
  insights: InsightsMonthDto | null | undefined;
  categories: CategoryList;
}): CapitalRow[] {
  const rows: CapitalRow[] = [];
  const row = (key: CapitalRowKey, label: string, value: string, spoken = value, sand = false) =>
    rows.push({ key, label, value, sand, spoken: ROW_SPOKEN.replace("{label}", label).replace("{value}", spoken) });
  if (i.runway) {
    const income = i.runway.incomeOn !== null;
    // A shortage is what the figure itself would show with a minus: a few kopecks under zero read «₴0».
    const short = formatMoney(i.free).startsWith("−");
    const value = formatMoney(Math.abs(i.free));
    row("until", short ? (income ? SHORT : SHORT_30) : income ? FREE : FREE_30, value, value, short);
  }
  const payments = paymentsSection(i.runway, i.upcoming, i.today);
  if (payments && i.runway) {
    const values = { n: String(i.runway.events.length), sum: formatMoney(payments.total) };
    const fill = (text: string) => text.replace("{n}", values.n).replace("{sum}", values.sum);
    row("payments", PAYMENTS, fill(PAYMENTS_VALUE), fill(PAYMENTS_SPOKEN));
  }
  const month = monthSection(i.insights, i.categories);
  if (month && i.insights) row("month", spentInMonth(Number(i.insights.month.slice(5, 7))), formatMoney(month.total));
  return rows;
}

const LABEL_PAST = "Капитал с {from} по сегодня: было {start}, сейчас {now}.";
const LABEL_TODAY = "Капитал сегодня: {now}.";
const LABEL_TO_INCOME = "К доходу {date} — около {end}.";
const LABEL_TO_DAY = "К {date} — около {end}.";

/**
 * The chart in words, for VoiceOver: one thing to read. `from` and `start` are the first drawn day of the past and
 * its total (null with today alone); `endOn` and `end` are where the dashes end (null with no forecast).
 */
export function chartLabel(i: { from: string | null; start: number | null; now: number; endOn: string | null; end: number | null; income: boolean }): string {
  const now = formatMoney(i.now);
  const past =
    i.from !== null && i.start !== null
      ? LABEL_PAST.replace("{from}", shortDate(i.from)).replace("{start}", formatMoney(i.start)).replace("{now}", now)
      : LABEL_TODAY.replace("{now}", now);
  if (i.endOn === null || i.end === null) return past;
  return `${past} ${(i.income ? LABEL_TO_INCOME : LABEL_TO_DAY).replace("{date}", shortDate(i.endOn)).replace("{end}", formatMoney(i.end))}`;
}
