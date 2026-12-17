// Pure formatting for money and dates. No native imports: runs in node tests.

/*
 * How an amount is written (task Ф1, the owner's decision of 6 December 2026): the number with a space between
 * thousands, then a space and the currency's sign — «212 400 ₴», «−1 410 ₴», «+8 200 ₴». A minus is the real «−» and
 * stands before the number, a plus likewise. Other currencies go the same way, the sign or the code after the number:
 * «2 100 $», «100 €», «2 100 USDC». Decimals, where there are any, follow a comma: «25,50 €».
 *
 * Everything that writes an amount goes through `written` and `group` below, so the format is changed here alone.
 * The server writes its texts the same way in `apps/api/src/domain/text-format.ts`. Nothing reads a written amount
 * back: ask `readsBelowZero` and `readsAboveZero` about its sign, and `moneyParts` for the number without the sign.
 */

/**
 * The space inside an amount, between thousands and before the sign: a no-break space (U+00A0), so an amount is
 * never split over two lines. Not the narrow one (U+202F): this one is in every font, the system's and a
 * notification's alike.
 */
export const AMOUNT_SPACE = "\u00A0";
const MINUS = "−";
const DECIMAL = ",";

/** The signs of the currencies that have one; any other goes by its code. */
const SIGNS: Record<string, string> = { UAH: "₴", USD: "$", EUR: "€" };

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, AMOUNT_SPACE);

/** What an amount's number becomes while amounts are hidden (task Н5). */
export const HIDDEN_AMOUNT = "•••";

/*
 * «Скрыть суммы» (task Н5): while it is on, every amount of the person's money is written as dots with its currency
 * mark — «••• ₴», «••• $» — with no minus or plus that would hint at it. It is one switch for the whole app, kept here
 * because every amount is written here; the app sets it from the saved setting (privacy.tsx) and the screens draw
 * again when it changes. The dollar rate and percentages are not the person's money and stay as they are.
 */
let hidden = false;

/** Turns hidden amounts on or off for everything written from now on. */
export function setAmountsHidden(on: boolean): void {
  hidden = on;
}

/** Whether amounts are written as dots now. */
export const amountsHidden = (): boolean => hidden;

/**
 * An amount as the server writes it into its texts (`text-format.ts`), the same shape as here: a sign, digits with
 * spaces between thousands, decimals after a comma, a space, then the currency's sign or its code.
 */
const WRITTEN_AMOUNT = /[−+-]?\d{1,3}(?:[ \u00A0\u202F]\d{3})*(?:,\d+)?[ \u00A0](?:₴|\$|€|[A-Z]{3,5}\b)/g;

/**
 * A text the server wrote (a question, a note on «Сегодня») with its amounts as dots while amounts are hidden; as it
 * is otherwise. The one place that looks inside written text, and only to hide it.
 */
export function hideAmountsIn(text: string): string {
  return hidden ? text.replace(WRITTEN_AMOUNT, (m) => `${HIDDEN_AMOUNT}${AMOUNT_SPACE}${m.slice(m.search(/[^\d,\s\u00A0\u202F−+-]/))}`) : text;
}

/** The one line that says in what order an amount is written. `number` comes with its minus or plus. */
const written = (number: string, currency: string): string => `${number}${AMOUNT_SPACE}${SIGNS[currency] ?? currency}`;

/** An amount of the person's money: `written`, or dots while amounts are hidden. */
const amount = (number: string, currency: string): string => written(hidden ? HIDDEN_AMOUNT : number, currency);

/** Minor units as whole ones, with a real minus; no minus where it rounds to zero. */
function wholeNumber(minor: number): string {
  const whole = Math.round(Math.abs(minor) / 100);
  return `${minor < 0 && whole > 0 ? MINUS : ""}${group(whole)}`;
}

/** A plus on money coming in, unless amounts are hidden. */
const plus = (above: boolean): string => (above && !hidden ? "+" : "");

/** Whether `formatMoney` writes a minus: below zero by half a hryvnia or more. */
export const readsBelowZero = (kopecks: number): boolean => kopecks < 0 && Math.round(Math.abs(kopecks) / 100) > 0;

/** Whether `formatSignedMoney` writes a plus: above zero by half a hryvnia or more. */
export const readsAboveZero = (kopecks: number): boolean => Math.round(kopecks / 100) > 0;

/** Kopecks as whole hryvnias: 1032500 -> "10 325 ₴"; negatives get a real minus before the number. */
export function formatMoney(kopecks: number): string {
  return amount(wholeNumber(kopecks), "UAH");
}

/**
 * The same amount for a figure that draws its sign apart, quieter and after the number: the number with its minus,
 * and the sign. `number`, `AMOUNT_SPACE`, `sign` in a row are `formatMoney`.
 */
export function moneyParts(kopecks: number): { number: string; sign: string } {
  return { number: hidden ? HIDDEN_AMOUNT : wholeNumber(kopecks), sign: SIGNS.UAH! };
}

/** Like formatMoney, with a plus on money coming in. */
export function formatSignedMoney(kopecks: number): string {
  return `${plus(readsAboveZero(kopecks))}${formatMoney(kopecks)}`;
}

/** Whole dollars from cents: 50000 -> "500 $". */
export function formatDollars(cents: number): string {
  return amount(wholeNumber(cents), "USD");
}

/** Like formatDollars, with a plus on money coming in. */
export function formatSignedDollars(cents: number): string {
  return `${plus(readsAboveZero(cents))}${formatDollars(cents)}`;
}

/** Hryvnias for one dollar, to two decimals: 41.5 -> "41,50 ₴". */
export function formatRate(rate: number): string {
  const [whole = "0", decimals = "00"] = rate.toFixed(2).split(".");
  return written(`${group(Number(whole))}${DECIMAL}${decimals}`, "UAH");
}

/** Share of a goal reached, 0..100, rounded down so a goal only shows 100 when it is met. */
export function goalPercent(saved: number, target: number): number {
  if (!(target > 0)) return 0;
  return Math.min(100, Math.floor((saved / target) * 100));
}

/** The same amount in dollars at a UAH-per-USD rate; null when no rate is known. */
export function formatUsd(kopecks: number, usdRate: number): string | null {
  if (!(usdRate > 0)) return null;
  return amount(wholeNumber(kopecks / usdRate), "USD");
}

const DAY_MS = 86_400_000;
const toUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** An ISO calendar date moved by whole days. */
export function shiftDate(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The last `days` days ending today, today counted in: 7 from 9 Nov is 3–9 Nov. */
export function lastDays(today: string, days: number): { from: string; to: string } {
  return { from: shiftDate(today, 1 - days), to: today };
}

const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS);

/** Whole phrases, one per plural form, so they can be translated as they are. */
const IN_DAYS = ["через {n} день", "через {n} дня", "через {n} дней"] as const;
const WAITS_SINCE = "ждёт с {date}";

/** "через 1 день", "через 4 дня", "через 8 дней". */
export const inDaysText = (n: number): string => IN_DAYS[pluralIndex(n)].replace("{n}", String(n));

/** "сегодня", "завтра", "через 4 дня"; a past date is just the short date, "1 ноя". */
export function dueLabel(dueOn: string, today: string): string {
  return daysBetween(today, dueOn) < 0 ? shortDate(dueOn) : dueWords(dueOn, today);
}

/**
 * When a payment is due, in words (task ЧЛ6): "сегодня", "завтра", "через 4 дня"; one that is past its day
 * "ждёт с 6 ноя". The word «просрочен» is never said.
 */
export function dueWords(dueOn: string, today: string): string {
  const days = daysBetween(today, dueOn);
  if (days < 0) return WAITS_SINCE.replace("{date}", shortDate(dueOn));
  if (days === 0) return "сегодня";
  if (days === 1) return "завтра";
  return inDaysText(days);
}

/** A number as two digits: 5 -> "05". */
export const two = (n: number) => String(n).padStart(2, "0");

/** A moment's local calendar date on the device, as YYYY-MM-DD. */
const localIso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** A moment in the device's local time: "сегодня 09:05", "1 ноя, 23:40", or "31 дек 2025, 23:40" for another year. */
export function formatStamp(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const day = localIso(d);
  const today = localIso(now);
  return day === today ? `сегодня ${time}` : `${shortDate(day, today)}, ${time}`;
}

/** Today's calendar date in Kyiv, as the server counts days. */
export function kyivDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The Kyiv clock formatter: undefined until first asked for, null when the engine would not make one. */
let kyivParts: Intl.DateTimeFormat | null | undefined;

/**
 * Made on the first call, never while this file loads: almost every screen imports it, and an engine that rejects
 * these options (they are tested in Node, the phone runs Hermes) must not stop the app from opening (ЯВ5а).
 */
function kyivFormatter(): Intl.DateTimeFormat | null {
  if (kyivParts === undefined) {
    try {
      kyivParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
    } catch {
      kyivParts = null;
    }
  }
  return kyivParts;
}

const TWO_DIGITS = /^\d{2}$/;

/** A moment by the Kyiv calendar and clock; null when the engine cannot say it as a day and a 24-hour time. */
function kyivClock(d: Date): string | null {
  try {
    const part: Record<string, string> = {};
    for (const { type, value } of kyivFormatter()?.formatToParts(d) ?? []) part[type] = value;
    const { year = "", month = "", day = "", hour = "", minute = "" } = part;
    // A day period means the engine ignored hourCycle and counts twelve hours: "02" could be the night or the afternoon.
    if (part.dayPeriod !== undefined || !/^\d{4}$/.test(year) || ![month, day, hour, minute].every((v) => TWO_DIGITS.test(v))) return null;
    // An engine that counts the hours 1–24 calls the hour after midnight "24"; the day is already the new one.
    return `${shortDate(`${year}-${month}-${day}`)}, ${hour === "24" ? "00" : hour}:${minute}`;
  } catch {
    return null;
  }
}

/**
 * A moment on the Kyiv calendar and clock, whatever the device's own zone: "10 ноя, 14:32". The day is the one the
 * server files the moment under, so it agrees with the day headers of a list (ЯВ5). Where the engine cannot give the
 * Kyiv clock, the device's own clock is used, as before ЯВ5; a moment that cannot be read is a dash (ЯВ5а).
 */
export function kyivDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return kyivClock(d) ?? `${shortDate(localIso(d))}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** A typed balance ("1 500,50", "12.5", "0") as minor units; null for empty, negative or malformed text. */
export function parseBalance(text: string): number | null {
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.replace(/\s/g, ""));
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Typed hryvnias ("1 500,50", "12.5") as kopecks; null for empty, zero, negative or malformed text. */
export function parseHryvnias(text: string): number | null {
  const kopecks = parseBalance(text);
  return kopecks !== null && kopecks > 0 ? kopecks : null;
}

/** The quarter a tax payment is for, from its due date: the one before the due date's quarter. */
export function taxQuarterOfDue(due: string): string {
  const year = Number(due.slice(0, 4));
  const quarter = Math.floor((Number(due.slice(5, 7)) - 1) / 3) + 1;
  return quarter === 1 ? `${year - 1}-Q4` : `${year}-Q${quarter - 1}`;
}

/** An amount in its own account currency, cents shown only when there are any: "−10 $", "25,50 €" or "−1 000,50 PLN". */
export function formatOriginal(minor: number, currency: string): string {
  const abs = Math.abs(minor);
  const cents = abs % 100;
  const text = `${group(Math.floor(abs / 100))}${cents === 0 ? "" : `${DECIMAL}${String(cents).padStart(2, "0")}`}`;
  return amount(`${minor < 0 ? MINUS : ""}${text}`, currency);
}

/** Like formatOriginal, with a plus on money coming in. */
export function formatSignedOriginal(minor: number, currency: string): string {
  return `${plus(minor > 0)}${formatOriginal(minor, currency)}`;
}

const MASKED_CARD = /^\d{4,8}\*+(\d{4})$/;

/**
 * A transfer out whose description is only a masked card number ("545708****4563", as the bank sends it), in words:
 * «Перевод на карту ··4563». Null for anything else, money coming in included.
 */
export function cardTransferTitle(description: string, amount: number): string | null {
  if (amount >= 0) return null;
  const m = MASKED_CARD.exec(description.replace(/\s/g, ""));
  return m ? "Перевод на карту ··{last4}".replace("{last4}", m[1]!) : null;
}

/** What colour an amount carries: transfers between own accounts are neither spending nor income. */
export function amountTone(type: string | null, amount: number): "neutral" | "expense" | "income" {
  if (type === "own_transfer" || amount === 0) return "neutral";
  return amount < 0 ? "expense" : "income";
}

const MONTHS_FULL = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const dayOf = (iso: string) => String(Number(iso.slice(8, 10)));
const monthOf = (iso: string) => Number(iso.slice(5, 7)) - 1;

/** The parts of a date tile: day and short month. */
export function dayMonth(iso: string): { day: string; month: string } {
  return { day: dayOf(iso), month: MONTHS_SHORT[monthOf(iso)]! };
}

/** A section header: "Сегодня, 3 ноя", "Вчера, 2 ноя" or "31 окт". */
export function dayHeader(iso: string, today: string): string {
  const { day, month } = dayMonth(iso);
  const date = `${day} ${month}`;
  if (iso === today) return `Сегодня, ${date}`;
  if (iso === shiftDate(today, -1)) return `Вчера, ${date}`;
  return date;
}

/**
 * The one short date of the app: "2026-12-06" as "6 дек". Given today, a date in another year gets its year,
 * "6 янв 2027", so a far date is not ambiguous.
 */
export function shortDate(iso: string, today?: string): string {
  const { day, month } = dayMonth(iso);
  return today && today.slice(0, 4) !== iso.slice(0, 4) ? `${day} ${month} ${iso.slice(0, 4)}` : `${day} ${month}`;
}

/** A real calendar date typed as YYYY-MM-DD. */
export function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text);
}

/** "2026-08-04" as "4 августа". */
export function dayMonthLong(iso: string): string {
  return `${dayOf(iso)} ${MONTHS_FULL[monthOf(iso)]}`;
}

const MONTHS_IN = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];

/** A month in the prepositional case, for «в октябре». month is 1..12. */
export const inMonth = (month: number): string => MONTHS_IN[month - 1]!;

const MONTHS_TO = ["январю", "февралю", "марту", "апрелю", "маю", "июню", "июлю", "августу", "сентябрю", "октябрю", "ноябрю", "декабрю"];

/** A month in the dative case, for «к октябрю». month is 1..12. */
export const toMonth = (month: number): string => MONTHS_TO[month - 1]!;

/** "2026-11-03" as "3 ноября 2026". */
export function dateLabel(iso: string): string {
  return `${dayOf(iso)} ${MONTHS_FULL[monthOf(iso)]} ${iso.slice(0, 4)}`;
}

const MONTH_NAMES = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

/** month is 1..12. */
export const monthTitle = (year: number, month: number): string => `${MONTH_NAMES[month - 1]} ${year}`;

/** A month's dates for a calendar, Monday first, with blanks before the first day. month is 1..12. */
export function monthGrid(year: number, month: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  return [
    ...Array.from({ length: (first + 6) % 7 }, () => null),
    ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`),
  ];
}

/**
 * Whole weeks of dates for a calendar, Monday first, the last week holding today (task Н4):
 * at the start of a month the days just lived are in the month before.
 */
export function lastWeeks(today: string, weeks: number): string[] {
  const monday = shiftDate(today, -((new Date(toUtc(today)).getUTCDay() + 6) % 7));
  const first = shiftDate(monday, -7 * (weeks - 1));
  return Array.from({ length: weeks * 7 }, (_, i) => shiftDate(first, i));
}

/** The months from one "2026-11" to another: «Ноябрь 2026», «Ноябрь – декабрь 2026», «Декабрь 2026 – январь 2027». */
export function monthSpanTitle(from: string, to: string): string {
  const [fy, fm] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  if (from === to) return monthTitle(fy, fm);
  const last = (MONTH_NAMES[tm - 1] ?? "").toLowerCase();
  return fy === ty ? `${MONTH_NAMES[fm - 1]} – ${last} ${ty}` : `${MONTH_NAMES[fm - 1]} ${fy} – ${last} ${ty}`;
}

/** "дня" and so on, in the form that follows the number n. */
function daysWord(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return "дней";
  if (ones === 1) return "день";
  return ones >= 2 && ones <= 4 ? "дня" : "дней";
}

/** The current streak in words, or the calendar's name while there is none. */
export const streakLabel = (streak: number): string => (streak > 0 ? `Серия: ${streak} ${daysWord(streak)} в лимите` : "Календарь лимитов");

/** Which of the three Russian plural forms a count takes: 1 операция, 3 операции, 12 операций. */
export function pluralIndex(n: number): 0 | 1 | 2 {
  const d = Math.abs(n) % 100;
  if (d >= 11 && d <= 14) return 2;
  const u = d % 10;
  if (u === 1) return 0;
  return u >= 2 && u <= 4 ? 1 : 2;
}

/** Whole phrases, one per plural form, so they can be translated as they are. */
const DAYS_TO_INCOME = ["До дохода {n} день.", "До дохода {n} дня.", "До дохода {n} дней."] as const;

/** The «До дохода» section named aloud with its count of days: "До дохода 4 дня." */
export const daysToIncomeLabel = (n: number): string => DAYS_TO_INCOME[pluralIndex(n)].replace("{n}", String(n));

export const operationsText = (n: number): string => `${n} ${["операция", "операции", "операций"][pluralIndex(n)]}`;

/** A name as shown: its first letter capital, the rest as it was (a rule's bank text comes in lower case, Я6). */
export const firstCapital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A chosen period, short: "9 ноя", "3–9 ноя", "28 окт – 3 ноя". */
export function periodLabel(from: string, to: string): string {
  const a = dayMonth(from);
  const b = dayMonth(to);
  if (from === to) return `${a.day} ${a.month}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${a.day}–${b.day} ${b.month}`;
  return `${a.day} ${a.month} – ${b.day} ${b.month}`;
}
