import type { ObservationDto, ObservationRef, TodayDto } from "@hale/contracts";
import { dayMonth, dayMonthLong, formatMoney, pluralIndex } from "./format";
import { categoryName, type CategoryList } from "./labels";

type Payment = TodayDto["upcoming"][number];

export type PhraseAction =
  | { kind: "bridge" }
  | { kind: "questions" }
  | { kind: "loans" }
  | { kind: "pay"; payment: Payment }
  /** The «Платежи» tab of «Сегодня»: several payments are due today (task Н1в). */
  | { kind: "payments" }
  | { kind: "observation"; observation: ObservationDto };
export interface Phrase {
  text: string;
  action: PhraseAction;
}

export interface PhraseInput {
  today: string;
  /** The money does not reach the income and no plan is confirmed yet. */
  needsPlan: boolean;
  questions: number;
  upcoming: Payment[];
  /** Loans whose return date is today or past; absent from an older server. */
  loansDue?: NonNullable<TodayDto["loansDue"]>;
  /** «Сегодня» has a «Платежи» tab today, so the phrase about several payments has where to lead (task Н1в). */
  paymentsTab?: boolean;
  /** Today's observation from the server (task В7); absent from an older server. */
  observation?: ObservationDto | null;
  /** For the observation's category name. */
  categories?: CategoryList;
  /**
   * Task Я2: the screen already carries bad news (the pace line, or the day over its limit), so the observation,
   * a third piece of it, is not said: one thought a day.
   */
  quiet?: boolean;
}

const date = (iso: string) => {
  const { day, month } = dayMonth(iso);
  return `${day} ${month}`;
};

/** Which observation it is, as the server is told it was shown or dismissed; null for an incomplete spike. */
export function observationRef(o: ObservationDto): ObservationRef | null {
  if (o.kind === "subscriptions") return { kind: "subscriptions", category: null };
  return o.category === null ? null : { kind: "spike", category: o.category };
}

/** A month's spike right after the 1st («с начала декабря» on the 2nd) reads oddly: it waits until the 4th. */
const EARLY_MONTH_DAYS = 3;

/**
 * The observation as a whole phrase (task В7): what was spent and what is usual, never «больше» or «слишком».
 * Null when there is nothing to say well: a month's spike in the first days of the month, or missing figures.
 */
export function observationText(o: ObservationDto, categories: CategoryList, today: string): string | null {
  if (o.kind === "subscriptions") return o.amount === null ? null : `На этой неделе спишутся подписки: около ${formatMoney(o.amount)}.`;
  if (o.category === null || o.spent === null || o.usual === null) return null;
  const name = categoryName(o.category, categories);
  if (o.period === "week") return `${name} за неделю ${formatMoney(o.spent)}. Обычно около ${formatMoney(o.usual)}.`;
  if (Number(today.slice(8, 10)) <= EARLY_MONTH_DAYS) return null;
  // The month in the genitive, «ноября», from the span's first day.
  const month = dayMonthLong(o.from).split(" ")[1];
  return `${name} с начала ${month} ${formatMoney(o.spent)}. Обычно к этому дню около ${formatMoney(o.usual)}.`;
}

/** Whole phrases, so they can be translated as they are (task Н1в). */
const DUE_TODAY = "Сегодня платёж: {name}, {sum}";
/** One per plural form. */
const DUE_TODAY_MANY = ["Сегодня {n} платёж: {sum}", "Сегодня {n} платежа: {sum}", "Сегодня {n} платежей: {sum}"] as const;

/**
 * The one line under the sum (task Н1в): only what asks for something to be done, the most pressing first — the plan
 * that is needed, a payment that waits, a payment due today, a loan to return, the questions. Then an observation
 * (В7) unless the day is `quiet`: it is not a request, and stays here until the owner decides where it goes. Null
 * on a day with nothing to do: then nothing is written under the sum. How yesterday went is not said any more.
 *
 * A payment due today: the unpaid ones of `upcoming` without taxes, as the «Платежи» tab shows them. One is named
 * with its whole amount (as its row in the tab) and opens «Оплачено». Several are counted and summed in one phrase
 * that opens the tab; with no tab to open (`paymentsTab` false) the first of them is named instead. A payment due
 * tomorrow or later is the tab's to say (ЧЛ6).
 */
export function dayPhrase(i: PhraseInput): Phrase | null {
  if (i.needsPlan) return { text: "Нужен план до дохода. Это пара минут: выберите сумму на день.", action: { kind: "bridge" } };

  const byDate = [...i.upcoming].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const late = byDate.find((p) => p.dueOn < i.today);
  if (late) return { text: `${late.name} ждёт с ${date(late.dueOn)}. Отметьте, если уже оплачено.`, action: { kind: "pay", payment: late } };

  const dueToday = byDate.filter((p) => p.dueOn === i.today && p.kind !== "tax");
  if (dueToday.length > 1 && i.paymentsTab) {
    const sum = dueToday.reduce((total, p) => total + p.amount, 0);
    const text = DUE_TODAY_MANY[pluralIndex(dueToday.length)].replace("{n}", String(dueToday.length)).replace("{sum}", formatMoney(sum));
    return { text, action: { kind: "payments" } };
  }
  const due = dueToday[0];
  // The name goes in last: it is the owner's own text and may hold anything.
  if (due) return { text: DUE_TODAY.replace("{sum}", formatMoney(due.amount)).replace("{name}", () => due.name), action: { kind: "pay", payment: due } };

  const loan = [...(i.loansDue ?? [])].sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  if (loan) {
    const text =
      loan.dueOn < i.today
        ? `Займ ${formatMoney(loan.amount)} ждёт возврата с ${date(loan.dueOn)}. Отметьте, если уже вернули.`
        : `Сегодня срок вернуть займ ${formatMoney(loan.amount)}. Он уже учтён в лимите.`;
    return { text, action: { kind: "loans" } };
  }

  if (i.questions > 0) {
    const words = ["вопрос ждёт", "вопроса ждут", "вопросов ждут"][pluralIndex(i.questions)];
    return { text: `${i.questions} ${words} ответа. Это пять секунд, и лимит станет точнее.`, action: { kind: "questions" } };
  }

  const o = i.quiet ? null : i.observation;
  const noticed = o ? observationText(o, i.categories, i.today) : null;
  return o && noticed ? { text: noticed, action: { kind: "observation", observation: o } } : null;
}
