import type { CapitalDayDto, CapitalDto, InsightsMonthDto, RunwayDto, TodayDto } from "@hale/contracts";
import { formatMoney, formatSignedMoney, shiftDate, shortDate } from "./format";
import type { CategoryList } from "./labels";
import { monthSection } from "./monthSection";
import { paymentsSection } from "./paymentsSection";

// Pure: what «Обзор» (the capital screen, tasks К3 and its second look) shows and says. No native imports.
//
// Nothing here counts money. Every figure is the server's: the day's total and its parts (`GET /capital`), the free
// money and the runway's payments (`GET /today`), the month's spending (`GET /insights/month`). The only arithmetic
// is the difference of two of the server's totals, for the change over a period.

export type PeriodKey = "week" | "month";

/**
 * The periods of the chart, in the order of the switch. `days` is how far back the period starts from its last day.
 * `change` is the whole phrase about the change over it, with the amount's place marked; `estimate` is the same
 * phrase when one of the two days compared was restored (К2). Whole phrases, so they can be translated as they are.
 */
export const PERIODS: readonly { key: PeriodKey; title: string; days: number; change: string; estimate: string }[] = [
  { key: "week", title: "Неделя", days: 7, change: "{sum} за неделю", estimate: "{sum} за неделю · оценка" },
  { key: "month", title: "Месяц", days: 30, change: "{sum} за месяц", estimate: "{sum} за месяц · оценка" },
];
export const DEFAULT_PERIOD: PeriodKey = "month";

const periodOf = (key: PeriodKey) => PERIODS.find((p) => p.key === key)!;

/**
 * A period that ends on `to`: from its count of days before to `to`, both counted. `to` is a Kyiv day the server
 * named (the day of `GET /today`, or the day of the last row known), so the phone's own clock and zone take no part.
 */
export function capitalRange(to: string, key: PeriodKey): { from: string; to: string } {
  return { from: shiftDate(to, -periodOf(key).days), to };
}

/**
 * The latest row known, not after `day` (the day «Обзор» shows), with the answer it came in. `answers` are whatever
 * answers of `GET /capital` are at hand — the current span's first, then the others in memory or restored from the
 * device; of two with the same latest row the first given wins. Null when nothing was ever received (an older
 * server's null, no answers, no rows): only then is there no capital to show.
 *
 * The row's own `date` says which day the figure is of. When it is not `day`, the screen says the date beside the
 * figure: an earlier figure is never shown as the day's.
 */
export function lastKnown(answers: readonly (CapitalDto | null | undefined)[], day: string): { dto: CapitalDto; day: CapitalDayDto } | null {
  let best: { dto: CapitalDto; day: CapitalDayDto } | null = null;
  for (const dto of answers) {
    if (!dto) continue;
    // ISO dates compare as text.
    const latest = dto.days.reduce<CapitalDayDto | null>((max, d) => (d.date <= day && (max === null || d.date > max.date) ? d : max), null);
    if (latest && (best === null || latest.date > best.day.date)) best = { dto, day: latest };
  }
  return best;
}

/**
 * How the total changed over a period: the total of `to` less the total of `from`, in kopecks. Null when either day
 * has no row — then nothing is said, rather than a change counted from some other day. `estimate` when either of the
 * two rows was restored from the operations (К2) and not seen by the server on its day.
 */
export function capitalChange(days: readonly CapitalDayDto[], from: string, to: string): { delta: number; estimate: boolean } | null {
  const start = days.find((d) => d.date === from);
  const end = days.find((d) => d.date === to);
  return start && end ? { delta: end.total - start.total, estimate: start.restored === true || end.restored === true } : null;
}

export interface ChangeLine {
  /** «+₴8,200», «−₴3,100», «₴0». */
  amount: string;
  /** The period's whole phrase, «{sum} за месяц»: the head draws the amount in its place, in its own colour. */
  template: string;
  /** A rise that reads above «₴0»: the amount is sage. A fall is plain text, never red. */
  up: boolean;
  label: string;
}

export function changeLine(change: { delta: number; estimate: boolean }, key: PeriodKey): ChangeLine {
  const amount = formatSignedMoney(change.delta);
  const period = periodOf(key);
  const template = change.estimate ? period.estimate : period.change;
  return { amount, template, up: amount.startsWith("+"), label: template.replace("{sum}", amount) };
}

/** Whole phrases, so they can be translated as they are. */
const TITLE = "Мои деньги";
const TITLE_ON = "Мои деньги на {date}";
const HEAD = "Мои деньги {sum}";
const HEAD_CHANGE = "Мои деньги {sum}, {change}";
const HEAD_ON = "Мои деньги на {date}: {sum}";
const HEAD_ON_CHANGE = "Мои деньги на {date}: {sum}, {change}";

/** What stands over the figure. `on` is the figure's own day when it is not the day shown, else null. */
export const headTitle = (on: string | null): string => (on === null ? TITLE : TITLE_ON.replace("{date}", shortDate(on)));

/** The head said aloud: the total, its own date when it is an earlier day's, and the change when there is one. */
export function headLabel(total: number, change: ChangeLine | null, on: string | null): string {
  const template = on === null ? (change ? HEAD_CHANGE : HEAD) : change ? HEAD_ON_CHANGE : HEAD_ON;
  return template
    .replace("{date}", on === null ? "" : shortDate(on))
    .replace("{sum}", formatMoney(total))
    .replace("{change}", change?.label ?? "");
}

export const PARTS_TITLE = "Из чего состоит";
/** The date under the title of «Из чего состоит», when the figure is an earlier day's. */
export const PARTS_ON = "на {date}";
const PARTS: readonly { key: "cards" | "fop" | "binance" | "cash" | "setAside"; label: string }[] = [
  { key: "cards", label: "Карты" },
  { key: "fop", label: "ФОП" },
  { key: "binance", label: "Binance" },
  { key: "cash", label: "Наличные" },
  { key: "setAside", label: "Отложено" },
];
const LOANS = "Займы";
const CREDIT = "в том числе долг по кредитке {sum}";
const TOTAL = "Итого с учётом долгов";

/** A part that would read «₴0» is not shown. */
const reads = (kopecks: number): boolean => Math.round(Math.abs(kopecks) / 100) > 0;

export interface CapitalParts {
  rows: { key: string; label: string; value: string }[];
  /** The used credit, already inside «Карты»: a quiet line for reference, never taken off again. Null when there is none. */
  credit: string | null;
  total: { label: string; value: string };
}

/**
 * «Из чего состоит»: the server's parts of the day as they are, the loans with a minus, and the server's own total,
 * named as what is left after the debts. Nothing is added up here.
 */
export function capitalParts(day: CapitalDayDto): CapitalParts {
  const rows = PARTS.filter((p) => reads(day[p.key])).map((p) => ({ key: p.key as string, label: p.label, value: formatMoney(day[p.key]) }));
  if (reads(day.loans)) rows.push({ key: "loans", label: LOANS, value: formatMoney(-day.loans) });
  return {
    rows,
    credit: reads(day.creditUsed) ? CREDIT.replace("{sum}", formatMoney(day.creditUsed)) : null,
    total: { label: TOTAL, value: formatMoney(day.total) },
  };
}

const FREE = "Свободно до дохода";
const FREE_30 = "Свободно на 30 дней";
const SHORT = "Не хватает до дохода";
const SHORT_30 = "Не хватает на 30 дней";
const FREE_NOTE = "До {date} · платежи учтены";
const FREE_NOTE_30 = "Платежи учтены";
const PAYMENTS = "Платежи до дохода";
const NEAREST_TODAY = "Ближайший — сегодня";
const NEAREST_TOMORROW = "Ближайший — завтра";
const NEAREST_ON = "Ближайший — {date}";
const WAITS_SINCE = "Ждёт с {date}";
const SPENT = "Потрачено в этом месяце";
const ROW_SPOKEN = "{label}: {value}";
const ROW_SPOKEN_NOTE = "{label}: {value}. {note}";

export type CapitalRowKey = "until" | "payments" | "month";

export interface CapitalRow {
  key: CapitalRowKey;
  label: string;
  /** The quiet second line; null when there is nothing to add. */
  note: string | null;
  value: string;
  /** A shortage: the figure is sand. Nothing here is red. */
  sand: boolean;
  /** The row said aloud. */
  spoken: string;
}

/**
 * The rows under the chart:
 * - «Свободно до дохода» — `state.free` of `GET /today`: the free money the day's limit is a share of (the «свободно»
 *   of «Как посчитан лимит»), with the payments before the income already taken off — the second line says so, and
 *   until which day. Below zero it is what is missing, in sand («Не хватает до дохода»). It is not the runway's
 *   reserve: that is what is left on the income's day if every day spends its limit — about ₴0 by construction. With
 *   no income date the stretch is 30 days long and the row says so. The row is always there: its sheet is also the
 *   way to the day's limit, «Как посчитан лимит» and the calendar.
 * - «Платежи до дохода» — the sum of the unpaid payments before the income, as `paymentsSection` counts; the second
 *   line names the nearest by its real day.
 * - «Потрачено в этом месяце» — the month's spending, as `monthSection` and «Итоги» show it.
 * The other two rows are left out when they have nothing to say: no payments, no «Итоги» or nothing spent.
 */
export function capitalRows(i: {
  /** `state.free` of `GET /today`, in kopecks. */
  free: number;
  /** `state.needsIncomeDate`: no income date is known. Asked only when there is no runway to say it. */
  noIncomeDate?: boolean;
  runway: RunwayDto | null | undefined;
  upcoming: TodayDto["upcoming"];
  today: string;
  insights: InsightsMonthDto | null | undefined;
  categories: CategoryList;
}): CapitalRow[] {
  const rows: CapitalRow[] = [];
  const row = (key: CapitalRowKey, label: string, value: string, note: string | null, sand = false) => {
    const spoken = (note === null ? ROW_SPOKEN : ROW_SPOKEN_NOTE).replace("{label}", label).replace("{value}", value).replace("{note}", note ?? "");
    rows.push({ key, label, note, value, sand, spoken });
  };
  {
    const incomeOn = i.runway?.incomeOn ?? null;
    const income = i.runway ? incomeOn !== null : i.noIncomeDate !== true;
    // A shortage is what the figure itself would show with a minus: a few kopecks under zero read «₴0».
    const short = formatMoney(i.free).startsWith("−");
    const label = short ? (income ? SHORT : SHORT_30) : income ? FREE : FREE_30;
    // Without a runway (an older server) the income's day is not known here: the line says only what is counted.
    row("until", label, formatMoney(Math.abs(i.free)), incomeOn ? FREE_NOTE.replace("{date}", shortDate(incomeOn)) : FREE_NOTE_30, short);
  }
  const payments = paymentsSection(i.runway, i.upcoming, i.today);
  const nearest = payments?.rows[0];
  if (payments && nearest) {
    const note =
      nearest.dueOn < i.today
        ? WAITS_SINCE.replace("{date}", shortDate(nearest.dueOn))
        : nearest.dueOn === i.today
          ? NEAREST_TODAY
          : nearest.dueOn === shiftDate(i.today, 1)
            ? NEAREST_TOMORROW
            : NEAREST_ON.replace("{date}", shortDate(nearest.dueOn));
    row("payments", PAYMENTS, formatMoney(payments.total), note);
  }
  const month = monthSection(i.insights, i.categories);
  if (month) row("month", SPENT, formatMoney(month.total), null);
  return rows;
}

const THOUSANDS = "{n} тыс.";
const MILLIONS = "{n} млн";
const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * A caption of the chart's scale: `value` kopecks on a scale whose lines stand `step` kopecks apart. Whole thousands
 * of hryvnias read «216 тыс.», whole millions «2 млн»; a finer scale, and zero, are plain money. Never a fraction.
 */
export function compactMoney(value: number, step: number): string {
  if (value === 0) return formatMoney(0);
  const sign = value < 0 ? "−" : "";
  const hryvnias = Math.abs(value) / 100;
  if (step % 100_000_000 === 0 && hryvnias % 1_000_000 === 0) return MILLIONS.replace("{n}", `${sign}${group(hryvnias / 1_000_000)}`);
  if (step % 100_000 === 0 && hryvnias % 1_000 === 0) return THOUSANDS.replace("{n}", `${sign}${group(hryvnias / 1_000)}`);
  return formatMoney(value);
}

const POINT_ESTIMATE = "{date} · оценка";

/** What the touched day's note says over its sum: the date, and «оценка» when the day was restored (К2). */
export const pointNote = (date: string, restored: boolean): string => (restored ? POINT_ESTIMATE.replace("{date}", shortDate(date)) : shortDate(date));

const LABEL_SPAN = "Мои деньги с {from} по {to}: было {start}, стало {now}.";
const LABEL_SPAN_ESTIMATE = "Мои деньги с {from} по {to}: было {start}, стало {now}. Часть дней — оценка.";
const LABEL_DAY = "Мои деньги на {to}: {now}.";

/**
 * The chart in words, for VoiceOver: one thing to read, by the real dates of its ends. `from` and `start` are the
 * first drawn day and its total (null with one day alone); `to` and `now` the last. `estimate` when any drawn day was
 * restored.
 */
export function chartLabel(i: { from: string | null; start: number | null; to: string; now: number; estimate: boolean }): string {
  const template = i.from === null || i.start === null ? LABEL_DAY : i.estimate ? LABEL_SPAN_ESTIMATE : LABEL_SPAN;
  return template
    .replace("{from}", i.from === null ? "" : shortDate(i.from))
    .replace("{start}", i.start === null ? "" : formatMoney(i.start))
    .replace("{to}", shortDate(i.to))
    .replace("{now}", formatMoney(i.now));
}
