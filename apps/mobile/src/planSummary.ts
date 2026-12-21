// What the Plan screen's lines say, from the same rows its windows list. No native imports: runs in node tests.
import type { ExpectedIncomeDto, GoalDto, IncomeAccount, IncomeEventDto, LoanHistoryDto, OwnMoneyItemDto, RecurringDto, ScheduledPaymentDto } from "@hale/contracts";
import { dateLabel, dayMonthLong, formatDollars, formatMoney, formatSignedDollars, formatSignedMoney, pluralIndex, shiftDate, shortDate } from "./format";
import { goalMoney, placeName } from "./ownMoney";

/** An amount in its own currency, whole units: the lines are a summary. */
export const moneyIn = (minor: number, currency: string): string => (currency === "USD" ? formatDollars(minor) : formatMoney(minor));

/** The same with a plus before the number, for money coming in: «+65 000 ₴». */
export const signedMoneyIn = (minor: number, currency: string): string => (currency === "USD" ? formatSignedDollars(minor) : formatSignedMoney(minor));

const unpaid = (payments: readonly ScheduledPaymentDto[], kind: ScheduledPaymentDto["kind"]) =>
  payments.filter((p) => p.kind === kind && p.paid_at === null).sort((a, b) => a.due_on.localeCompare(b.due_on));

export function nextEvent(events: readonly IncomeEventDto[], expectedId?: number): IncomeEventDto | undefined {
  return events
    .filter((e) => e.status !== "received" && (expectedId === undefined || e.expected_income_id === expectedId))
    .sort((a, b) => a.expected_on.localeCompare(b.expected_on))[0];
}

/** When an income comes (Д3б): its window or day, both days of a twice-monthly one, or no schedule. An older server: its window. */
export function incomeWhen(i: ExpectedIncomeDto): string {
  const end = i.window_end_day;
  if (i.schedule === "none") return "без расписания";
  if (i.schedule === "twice" && i.second_day != null) return `${end}-го и ${i.second_day}-го`;
  return i.window_start_day === end ? `${end}-го` : `${i.window_start_day}–${end} числа`;
}

/** A place money lies that an income can come to, with the account the server knows it by. */
export interface IncomePlace {
  account: IncomeAccount;
  name: string;
  /** A bank account reads «на счёт …», a balance kept by hand «на …», the wallet «наличными». */
  to: string;
}

/** The places «Сегодня» lists (own and set aside) that an income can be sent to: those with an id, and the wallet. */
export function incomePlaces(items: readonly OwnMoneyItemDto[]): IncomePlace[] {
  const out: IncomePlace[] = [];
  for (const item of items) {
    if (item.source === "cash") out.push({ account: { source: "cash" }, name: item.name, to: "наличными" });
    else if (item.id === undefined) continue;
    else if (item.source === "account") out.push({ account: { source: "account", id: item.id }, name: placeName(item), to: `на счёт ${placeName(item)}` });
    else if (item.source === "manual") out.push({ account: { source: "manual", id: item.id }, name: item.name, to: `на ${item.name}` });
  }
  return out;
}

export const sameAccount = (a: IncomeAccount | null | undefined, b: IncomeAccount | null | undefined): boolean =>
  !!a && !!b && a.source === b.source && (a.source === "cash" || a.id === (b as { id: number }).id);

/** An income's row: its amount, when it comes and, when known, where to. */
export function incomeDetail(i: ExpectedIncomeDto, items: readonly OwnMoneyItemDto[]): string {
  const place = incomePlaces(items).find((p) => sameAccount(p.account, i.account));
  return [moneyIn(i.amount, i.currency), incomeWhen(i), ...(place ? [place.to] : [])].join(" · ");
}

/** A server since Д3а names every income; an older one does not, and takes only the old fields. No incomes: a newer server is assumed. */
export const hasNamedIncomes = (incomes: readonly ExpectedIncomeDto[]): boolean => incomes.every((i) => i.name !== undefined);

export interface InstallmentGroup {
  name: string;
  amount: number;
  currency: string;
  left: number;
  nextDue: string;
  total: number;
}

/** Installments are stored payment by payment; to the owner each series is one thing, known by its name. */
export function installmentGroups(payments: readonly ScheduledPaymentDto[]): InstallmentGroup[] {
  const groups = new Map<string, InstallmentGroup>();
  for (const p of unpaid(payments, "installment")) {
    const g = groups.get(p.name);
    if (g) {
      g.left += 1;
      g.total += p.amount;
    } else {
      groups.set(p.name, { name: p.name, amount: p.amount, currency: p.currency, left: 1, nextDue: p.due_on, total: p.amount });
    }
  }
  return [...groups.values()];
}

/**
 * Task Д4: «Налоги» is on «План» unless the server says the person has no taxes (no income pays the fop tax) and no
 * tax payment here is still unpaid. An older server does not say, and then it is shown, as before.
 */
export function taxesShown(taxes: boolean | undefined, payments: readonly ScheduledPaymentDto[] | undefined): boolean {
  return taxes !== false || (payments !== undefined && unpaid(payments, "tax").length > 0);
}

/** «Платежи» on «План»: the monthly obligations and the one-off ones still to pay, as its window lists them. */
export function paymentsCount(recurring: readonly RecurringDto[], payments: readonly ScheduledPaymentDto[]): number {
  const monthly = recurring.filter((r) => r.active && r.kind === "obligation").length;
  return monthly + payments.filter((p) => p.kind === "obligation" && p.recurring_id === null && p.paid_at === null).length;
}

/** «Налоги» on «План»: the tax payments still to pay. */
export const unpaidTaxCount = (payments: readonly ScheduledPaymentDto[]): number => unpaid(payments, "tax").length;

/** The expected income whose payment not yet received falls on `day` (the runway's income day), if one is known. */
export function incomeOnDay(expected: readonly ExpectedIncomeDto[], events: readonly IncomeEventDto[], day: string): ExpectedIncomeDto | undefined {
  for (const e of events) {
    if (e.status === "received" || e.expected_on !== day) continue;
    const income = expected.find((x) => x.id === e.expected_income_id);
    if (income) return income;
  }
  return undefined;
}

/** The parts of «Разделы», in the order of their rows. */
export type PlanPart = "incomes" | "payments" | "installments" | "tax" | "loans" | "goals";

/** What a part's row says besides its name (Н3); nothing at all while its data is not there. */
export interface PartLine {
  value?: string;
  subtitle?: string;
  /** Value and subtitle as VoiceOver reads them: months in full, no dot between. */
  spoken?: string;
  /** The value is only a count, drawn quieter than an amount. */
  count?: boolean;
}

/** A part's line, or null for a part that has loaded and is empty: it goes into «Добавить» instead of a row. */
type PartState = PartLine | null;

/** Whole phrases, so they can be translated as they are. */
const NEXT = "следующий {date}";
const NEAREST = "ближайший {date}";
const DUE = "срок {date}";
const RETURN_BY = "вернуть до {date}";
/** As «Сегодня» says of a payment past its day (ЧЛ6). */
const WAITS_SINCE = "ждёт с {date}";
const A_MONTH = "{n} в месяц";
const SAVED_OF = "{saved} из {target}";
const LOANS = ["{n} займ · {sum}", "{n} займа · {sum}", "{n} займов · {sum}"] as const;
const LOANS_SPOKEN = ["{n} займ, {sum}", "{n} займа, {sum}", "{n} займов, {sum}"] as const;
const ADD = "Добавить: {parts}";
const ADD_PART: Record<PlanPart, string> = { incomes: "доход", payments: "платёж", installments: "рассрочку", tax: "налог", loans: "займ", goals: "цель" };

const fill = (template: string, values: Record<string, string>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

interface Words {
  text: string;
  spoken: string;
}

/** A phrase with a date, for the eye and for VoiceOver; the year only on a day a year away or more. */
function dated(template: string, iso: string, today: string): Words {
  const far = iso > shiftDate(today, 364);
  return { text: fill(template, { date: far ? shortDate(iso, today) : shortDate(iso) }), spoken: fill(template, { date: far ? dateLabel(iso) : dayMonthLong(iso) }) };
}

/** The day of the earliest thing still to pay; one past its day is never called the next one. */
const toPay = (template: string, iso: string, today: string): Words => dated(iso < today ? WAITS_SINCE : template, iso, today);

function said(value: string, under?: Words, spokenValue = value): PartLine {
  return { value, ...(under && { subtitle: under.text }), spoken: under ? `${spokenValue}, ${under.spoken}` : spokenValue };
}

const counted = (n: number, under?: Words): PartLine => ({ ...said(String(n), under), count: true });

/** «Доходы»: the nearest income not received, from today on, with its amount; with none ahead, how many there are. */
export function incomesLine(incomes: readonly ExpectedIncomeDto[] | undefined, events: readonly IncomeEventDto[] | undefined, today: string): PartState {
  if (incomes?.length === 0) return null;
  if (!incomes || !events) return {};
  const next = nextEvent(events.filter((e) => e.expected_on >= today && incomes.some((i) => i.id === e.expected_income_id)));
  const income = next && incomes.find((i) => i.id === next.expected_income_id);
  return income ? said(goalMoney(income.amount, income.currency), dated(NEXT, next.expected_on, today)) : counted(incomes.length);
}

/** «Платежи»: how many, «в месяц» only when every one is monthly, and the earliest still to pay. */
export function paymentsLine(recurring: readonly RecurringDto[] | undefined, payments: readonly ScheduledPaymentDto[] | undefined, today: string): PartState {
  if (!recurring || !payments) return {};
  const n = paymentsCount(recurring, payments);
  if (n === 0) return null;
  const left = unpaid(payments, "obligation");
  const under = left[0] && toPay(NEAREST, left[0].due_on, today);
  return left.some((p) => p.recurring_id === null) ? counted(n, under) : said(fill(A_MONTH, { n: String(n) }), under);
}

/** «Рассрочки»: one series says its payment and next date, several how many and the nearest date. */
export function installmentsLine(payments: readonly ScheduledPaymentDto[] | undefined, today: string): PartState {
  if (!payments) return {};
  const groups = installmentGroups(payments);
  const first = groups[0];
  if (!first) return null;
  return groups.length === 1 ? said(goalMoney(first.amount, first.currency), toPay(NEXT, first.nextDue, today)) : counted(groups.length, toPay(NEAREST, first.nextDue, today));
}

/** «Налоги»: one still to pay says its amount and day, several how many and the nearest. Paid ones keep the row: they are seen in its window. */
export function taxLine(payments: readonly ScheduledPaymentDto[] | undefined, today: string): PartState {
  if (!payments) return {};
  const left = unpaid(payments, "tax");
  const first = left[0];
  if (!first) return payments.some((p) => p.kind === "tax") ? {} : null;
  return left.length === 1 ? said(goalMoney(first.amount, first.currency), toPay(DUE, first.due_on, today)) : counted(left.length, toPay(NEAREST, first.due_on, today));
}

/**
 * «Займы»: one open loan says what is left of it and when to return it; several, how many and the server's total. The
 * total leaves out loans from before tracking, so next to those there is only the count. Repaid ones keep the row.
 */
export function loansLine(history: LoanHistoryDto | undefined, today: string): PartState {
  if (!history) return {};
  const { open, old, repaid, stats } = history;
  const n = open.length + old.length;
  if (n + repaid.length === 0) return null;
  if (open.length === 0) return {};
  if (old.length > 0) return counted(n);
  const only = open.length === 1 ? open[0] : undefined;
  if (only) return said(formatMoney(only.remaining), only.dueOn ? dated(RETURN_BY, only.dueOn, today) : undefined);
  const values = { n: String(n), sum: formatMoney(stats.stillOpen) };
  return said(fill(LOANS[pluralIndex(n)], values), undefined, fill(LOANS_SPOKEN[pluralIndex(n)], values));
}

/** «Цели»: one says how much is saved of its target, in its currency, and its name; several, how many. */
export function goalsLine(goals: readonly GoalDto[] | undefined): PartState {
  if (!goals) return {};
  const first = goals[0];
  if (!first) return null;
  if (goals.length > 1) return counted(goals.length);
  const progress = fill(SAVED_OF, { saved: goalMoney(first.saved_cents, first.currency), target: goalMoney(first.target_cents, first.currency) });
  return said(progress, { text: first.name, spoken: first.name });
}

/** The last row of «Разделы»: «Добавить: рассрочку, налог». */
export const addPartsText = (parts: readonly PlanPart[]): string => fill(ADD, { parts: parts.map((p) => ADD_PART[p]).join(", ") });
