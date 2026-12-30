import type { CapitalDayDto, CapitalDto, InsightsMonthDto, RunwayDto, TodayDto } from "@hale/contracts";
import { AMOUNT_SPACE, amountsHidden, formatMoney, formatSignedMoney, readsAboveZero, readsBelowZero, shiftDate, shortDate } from "./format";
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

/** The periods of the chart of «Итоги» (task СБ5): those of «Сегодня» and two longer ones. */
export type ChartPeriodKey = PeriodKey | "quarter" | "year";

/**
 * The periods of the chart of «Итоги», in the order of its switch. «Сегодня» keeps `PERIODS`, its own two. A period
 * is offered only when more than `after` days are accumulated (`accumulatedDays`): `after` is the length of the
 * period before it, so a period is on the switch exactly when it draws a day the shorter one does not reach.
 * The first two are always offered.
 */
export const CHART_PERIODS: readonly { key: ChartPeriodKey; title: string; days: number; after: number | null }[] = [
  ...PERIODS.map((p) => ({ key: p.key, title: p.title, days: p.days, after: null })),
  { key: "quarter", title: "3 мес", days: 90, after: 30 },
  { key: "year", title: "Год", days: 365, after: 90 },
];

const DAY_MS = 86_400_000;

/**
 * How many days of the capital are accumulated: from the earliest row to the latest, as the difference of their
 * dates (rows of 6 December and 5 January are 30 days). Counted by the rows given — the server's answer — and not by
 * the calendar; a day in between that has no row does not shorten it. 0 with one row or none.
 */
export function accumulatedDays(days: readonly { date: string }[]): number {
  if (days.length === 0) return 0;
  // ISO dates compare as text.
  const first = days.reduce((min, d) => (d.date < min ? d.date : min), days[0]!.date);
  const last = days.reduce((max, d) => (d.date > max ? d.date : max), days[0]!.date);
  return Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS);
}

/** The periods the switch of «Итоги» offers for these rows: one with no days of its own is left out, not shown empty. */
export function chartPeriods(days: readonly { date: string }[]): typeof CHART_PERIODS {
  const accumulated = accumulatedDays(days);
  return CHART_PERIODS.filter((p) => p.after === null || accumulated > p.after);
}

/**
 * A period that ends on `to`: from its count of days before to `to`, both counted. `to` is a Kyiv day the server
 * named (the day of `GET /today`, or the day of the last row known), so the phone's own clock and zone take no part.
 */
export function capitalRange(to: string, key: ChartPeriodKey): { from: string; to: string } {
  return { from: shiftDate(to, -CHART_PERIODS.find((p) => p.key === key)!.days), to };
}

/** What «Итоги» ask the server for: the longest period ending on `to`. Every shorter one is drawn from that answer. */
export function chartRequest(to: string): { from: string; to: string } {
  return capitalRange(to, CHART_PERIODS[CHART_PERIODS.length - 1]!.key);
}

/** An answer of `GET /capital` at hand, with the moment it was received (ms; a query's `dataUpdatedAt`). */
export interface CapitalAnswer {
  dto: CapitalDto | null | undefined;
  updatedAt: number;
}

/** When the server wrote a row, in ms; null when the text is not a moment. */
const writtenMs = (row: CapitalDayDto): number | null => {
  const ms = Date.parse(row.writtenAt);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * Everything known about the capital, as one row a day, oldest first, none after `day` (the day «Обзор» shows).
 * `answers` are whatever answers of `GET /capital` are at hand: the spans asked for in this session and what the
 * device kept. Empty when nothing was ever received (an older server's null, no answers, no rows): only then is
 * there no capital to show.
 *
 * The same day can be in several answers — the month's and the week's — received at different times, and a refetch
 * renews only the span on the screen. Of two rows of one day the one the server wrote later wins (`writtenAt`); when
 * that does not tell them apart, the row of the answer received later; then the first given. So the head, the
 * change, the chart and «Из чего состоит» all read one row a day, and it is the freshest known.
 *
 * The last row is the screen's figure. Its own `date` says which day it is of: when that is not `day`, the screen
 * says the date beside the figure, so an earlier figure is never shown as the day's.
 */
export function knownDays(answers: readonly CapitalAnswer[], day: string): CapitalDayDto[] {
  const best = new Map<string, { row: CapitalDayDto; written: number | null; updatedAt: number }>();
  for (const { dto, updatedAt } of answers) {
    if (!dto) continue;
    for (const row of dto.days) {
      // ISO dates compare as text.
      if (row.date > day) continue;
      const written = writtenMs(row);
      const held = best.get(row.date);
      const later =
        held === undefined ||
        (written !== null && held.written !== null && written !== held.written ? written > held.written : updatedAt > held.updatedAt);
      if (later) best.set(row.date, { row, written, updatedAt });
    }
  }
  return [...best.values()].map((b) => b.row).sort((a, b) => a.date.localeCompare(b.date));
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
  /** «+8 200 ₴», «−3 100 ₴», «0 ₴». */
  amount: string;
  /** The period's whole phrase, «{sum} за месяц»: the head draws the amount in its place, in its own colour. */
  template: string;
  /** A rise that reads above «0 ₴»: the amount is sage. A fall is plain text, never red. */
  up: boolean;
  label: string;
}

export function changeLine(change: { delta: number; estimate: boolean }, key: PeriodKey): ChangeLine {
  const amount = formatSignedMoney(change.delta);
  const period = periodOf(key);
  const template = change.estimate ? period.estimate : period.change;
  return { amount, template, up: readsAboveZero(change.delta), label: template.replace("{sum}", amount) };
}

/**
 * Whole phrases, so they can be translated as they are. The first of a pair is for a row the server saw on its day,
 * the second for one restored from the operations later (К2): an estimate, and said to be one.
 */
const TITLE = ["Мои деньги", "Мои деньги · оценка"] as const;
const TITLE_ON = ["Мои деньги на {date}", "Мои деньги на {date} · оценка"] as const;
const HEAD = ["Мои деньги {sum}", "Мои деньги, оценка: {sum}"] as const;
const HEAD_CHANGE = ["Мои деньги {sum}, {change}", "Мои деньги, оценка: {sum}, {change}"] as const;
const HEAD_ON = ["Мои деньги на {date}: {sum}", "Мои деньги на {date}, оценка: {sum}"] as const;
const HEAD_ON_CHANGE = ["Мои деньги на {date}: {sum}, {change}", "Мои деньги на {date}, оценка: {sum}, {change}"] as const;
const PARTS_ON = ["на {date}", "на {date} · оценка"] as const;
const PARTS_ESTIMATE = "оценка";

/**
 * What stands over the figure. `on` is the figure's own day when it is not the day shown, else null; `estimate`
 * when the figure's row was restored.
 */
export const headTitle = (on: string | null, estimate: boolean): string => (on === null ? TITLE : TITLE_ON)[estimate ? 1 : 0].replace("{date}", on === null ? "" : shortDate(on));

/** The head said aloud: the total, its own date when it is an earlier day's, that it is an estimate, and the change when there is one. */
export function headLabel(total: number, change: ChangeLine | null, on: string | null, estimate: boolean): string {
  const pair = on === null ? (change ? HEAD_CHANGE : HEAD) : change ? HEAD_ON_CHANGE : HEAD_ON;
  return pair[estimate ? 1 : 0]
    .replace("{date}", on === null ? "" : shortDate(on))
    .replace("{sum}", formatMoney(total))
    .replace("{change}", change?.label ?? "");
}

/** The quiet line under the title of «Из чего состоит»: the figure's own date, and that it is an estimate; null with neither. */
export function partsNote(on: string | null, estimate: boolean): string | null {
  if (on !== null) return PARTS_ON[estimate ? 1 : 0].replace("{date}", shortDate(on));
  return estimate ? PARTS_ESTIMATE : null;
}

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
const TOTAL = "Итого с учётом долгов";
const PART_SPOKEN = "{label}: {value}";
const PART_SPOKEN_CREDIT = "{label}: {value}, {credit}";

/** A part that would read «0 ₴» is not shown. */
const reads = (kopecks: number): boolean => Math.round(Math.abs(kopecks) / 100) > 0;

export interface CapitalParts {
  /** `spoken` is the row said aloud; the cards' row with the credit that is inside it. */
  rows: { key: string; label: string; value: string; spoken: string }[];
  /** The used credit, already inside «Карты»: a quiet line for reference, never taken off again. Null when there is none. */
  credit: string | null;
  total: { label: string; value: string; spoken: string };
}

/**
 * «Из чего состоит»: the server's parts of the day as they are, the loans with a minus, and the server's own total,
 * named as what is left after the debts. Nothing is added up here.
 */
export function capitalParts(day: CapitalDayDto): CapitalParts {
  const credit = reads(day.creditUsed) ? CREDIT.replace("{sum}", formatMoney(day.creditUsed)) : null;
  const part = (key: string, label: string, value: string) => {
    const withCredit = key === "cards" && credit !== null;
    const spoken = (withCredit ? PART_SPOKEN_CREDIT : PART_SPOKEN).replace("{label}", label).replace("{value}", value).replace("{credit}", credit ?? "");
    return { key, label, value, spoken };
  };
  const rows = PARTS.filter((p) => reads(day[p.key])).map((p) => part(p.key, p.label, formatMoney(day[p.key])));
  if (reads(day.loans)) rows.push(part("loans", LOANS, formatMoney(-day.loans)));
  const total = part("total", TOTAL, formatMoney(day.total));
  return { rows, credit, total: { label: total.label, value: total.value, spoken: total.spoken } };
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
 *   reserve: that is what is left on the income's day if every day spends its limit — about 0 ₴ by construction. With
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
    // A shortage is what the figure itself would show with a minus: a few kopecks under zero read «0 ₴».
    const short = readsBelowZero(i.free);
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

// The space in them is the amount's own, so a caption is never split over two lines (task Ф1).
const THOUSANDS = `{n}${AMOUNT_SPACE}тыс.`;
const MILLIONS = `{n}${AMOUNT_SPACE}млн`;
/** Decimals follow a comma, as everywhere a number has thousands apart by spaces. */
const DECIMAL = ",";
/** A caption is at most this long, so it stands in its column whole (`CAPITAL_LAYOUT.scale`). */
const CAPTION_MAX = 10;

/**
 * A caption of the chart's scale: `value` kopecks on a scale whose lines stand `step` kopecks apart.
 * - From a million hryvnias up: «1,2 млн» — as many decimals as the step needs (a step of 100 000 ₴ one, of 10 000 ₴
 *   two, finer three), fewer where more would not fit, and no trailing zeros.
 * - Below that, on a scale of whole thousands: «216 тыс.».
 * - A finer scale below a million, and zero: plain money.
 * - While amounts are hidden (Н5), the dots of every amount: «••• ₴».
 * Whole phrases with the number in its place. Never longer than `CAPTION_MAX` characters up to 10 milliard hryvnias.
 */
export function compactMoney(value: number, step: number): string {
  if (value === 0 || amountsHidden()) return formatMoney(value);
  const sign = value < 0 ? "−" : "";
  const hryvnias = Math.abs(value) / 100;
  const stepHryvnias = Math.abs(step) / 100;
  if (hryvnias >= 1_000_000) {
    const millions = hryvnias / 1_000_000;
    const needed = stepHryvnias % 1_000_000 === 0 ? 0 : stepHryvnias % 100_000 === 0 ? 1 : stepHryvnias % 10_000 === 0 ? 2 : 3;
    const whole = `${sign}${Math.floor(millions)}`;
    const room = CAPTION_MAX - MILLIONS.replace("{n}", "").length - whole.length - 1;
    const text = millions.toFixed(Math.max(0, Math.min(needed, room)));
    return MILLIONS.replace("{n}", `${sign}${(text.includes(".") ? text.replace(/\.?0+$/, "") : text).replace(".", DECIMAL)}`);
  }
  if (stepHryvnias % 1_000 === 0 && hryvnias % 1_000 === 0) return THOUSANDS.replace("{n}", `${sign}${hryvnias / 1_000}`);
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
