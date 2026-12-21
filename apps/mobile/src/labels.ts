// Russian names for server codes. No native imports: runs in node tests.
import type { AccountFilterKind, CategoryDto, RecipientLabelName, TransactionDto, TxTypeDto } from "@hale/contracts";
import { formatMoney, pluralIndex } from "./format";

const TYPES: Record<TxTypeDto, string> = {
  income: "Доход",
  spend: "Трата",
  obligation: "Обязательный платёж",
  tax: "Налог",
  debt_payment: "Платёж по долгу",
  loan_in: "Займ",
  own_transfer: "Перевод между своими счетами",
  person_transfer: "Перевод человеку",
  person_in: "От человека",
  cash_in: "Внесение наличных",
  cash_out: "Снятие наличных",
  goal_contribution: "Взнос в цель",
  loan_out: "Дано в долг",
};

export const TYPE_CHOICES = Object.keys(TYPES) as TxTypeDto[];

// A type this app has no name for (from a newer server) reads as no type, as in typeChips.
export const typeLabel = (type: TxTypeDto | null): string => (type && TYPES[type]) || "Не определён";

/** Why an operation of this kind is outside the day's limit: whole phrases, one per kind (ЯМ3). */
const OUTSIDE_LIMIT: Partial<Record<TxTypeDto, string>> = {
  obligation: "Не тратит лимит — обязательный платёж",
  tax: "Не тратит лимит — налог",
  debt_payment: "Не тратит лимит — платёж по долгу",
  cash_out: "Не тратит лимит — деньги перешли в наличные",
  goal_contribution: "Не тратит лимит — взнос в цель",
  loan_out: "Не тратит лимит — вы дали в долг",
};

/** The icons a limit fact goes with; names from the app's icon set. */
export type LimitFactIcon = "check" | "transfer" | "circle";

/**
 * The operation card's line about the day's limit (ЯМ3), from the server's `inLimit`: no rule is repeated here. An
 * own transfer and money going out of the limit by its kind say why; where there is no plain reason (money coming in,
 * a jar, no rate, a purchase the limit leaves out) nothing is said rather than a guess. An older server: nothing.
 */
export function limitFact(
  tx: Pick<TransactionDto, "type" | "amountUah" | "accountKind" | "inLimit">,
): { text: string; icon: LimitFactIcon } | null {
  if (tx.inLimit === true) return { text: "Тратит лимит дня", icon: "check" };
  if (tx.inLimit !== false || tx.type === null) return null;
  if (tx.type === "own_transfer") return { text: "Не тратит лимит — между своими счетами", icon: "transfer" };
  if (tx.accountKind === "jar" || tx.amountUah === null) return null;
  const text = OUTSIDE_LIMIT[tx.type];
  return text === undefined ? null : { text, icon: "circle" };
}

/** The types offered at once for money going out; the others wait behind "Ещё". */
export const FREQUENT_TYPES_OUT: readonly TxTypeDto[] = ["spend", "obligation", "own_transfer", "person_transfer"];
/** The same for money coming in. */
export const FREQUENT_TYPES_IN: readonly TxTypeDto[] = ["income", "person_in", "own_transfer"];

/**
 * The type chips of an operation: the frequent ones for its direction, then its own type when that is a
 * rare one, so the chosen type is always in sight; `rest` is what "Ещё" opens, in the usual order.
 */
export function typeChips(amount: number, current: TxTypeDto | null): { shown: TxTypeDto[]; rest: TxTypeDto[] } {
  const frequent = amount < 0 ? FREQUENT_TYPES_OUT : FREQUENT_TYPES_IN;
  // A type this app has no name for (from a newer server) is left out, as if the row had none.
  const own = current !== null && TYPE_CHOICES.includes(current) && !frequent.includes(current);
  const shown = own ? [...frequent, current] : [...frequent];
  return { shown, rest: TYPE_CHOICES.filter((t) => !shown.includes(t)) };
}

const ACCOUNTS = new Map([
  ["black", "Чёрная карта"],
  ["white", "Белая карта"],
  ["fop", "Счёт ФОП"],
  ["jar", "Банка"],
  ["cash", "Наличные"],
]);

/** The account an operation went through, by the server's kind; null for a kind with no name here. */
export const accountLabel = (kind: string): string | null => ACCOUNTS.get(kind) ?? null;

const BALANCE_FIELDS = new Map([
  ["UAH", "Остаток, ₴"],
  ["USD", "Остаток, $"],
  ["EUR", "Остаток, €"],
]);

/** The balance field of an account kept by hand, by its currency (Д2б); a rarer currency goes by its code. */
export const balanceFieldLabel = (currency: string): string => BALANCE_FIELDS.get(currency) ?? `Остаток, ${currency}`;

/** The currencies offered for a new account (Д2б): the server takes more, the window shows these three. */
export const NEW_ACCOUNT_CURRENCIES = [
  { code: "UAH", label: "₴" },
  { code: "USD", label: "$" },
  { code: "EUR", label: "€" },
] as const;

const ACCOUNT_FILTER_KINDS: readonly AccountFilterKind[] = ["black", "white", "fop", "cash"];

/**
 * Task Д1: the accounts «Операции» can be narrowed to, of the kinds the server names: cards, then the fop account, then
 * cash. A kind the filter does not know (a jar, or one from a newer server) is left out.
 */
export function accountChoices(kinds: readonly string[] | undefined): { kind: AccountFilterKind; name: string }[] {
  return ACCOUNT_FILTER_KINDS.filter((k) => kinds?.includes(k)).map((kind) => ({ kind, name: accountLabel(kind)! }));
}

const CATEGORIES: Record<string, string> = {
  groceries: "Продукты",
  cafe: "Кафе и рестораны",
  transport: "Транспорт",
  subscriptions: "Подписки",
  leisure: "Досуг",
  health: "Здоровье",
  utilities: "Коммунальные",
  telecom: "Связь",
  shopping: "Покупки",
  uncategorized: "Без категории",
  tax: "Налоги",
  debt: "Долги",
  loan: "Займы",
  cash: "Наличные",
  transfer: "Переводы",
  own: "Свои счета",
  income: "Доходы",
  refund: "Возвраты",
};

/** What the owner can pick for a purchase. */
export const SPEND_CATEGORIES = [
  "groceries", "cafe", "transport", "subscriptions", "leisure", "health", "utilities", "telecom", "shopping", "refund", "uncategorized",
] as const;

export const categoryLabel = (category: string | null): string =>
  category === null ? CATEGORIES.uncategorized! : (CATEGORIES[category] ?? category);

/** The server's categories (В5): undefined while loading or after an error, null from an older server. */
export type CategoryList = readonly CategoryDto[] | null | undefined;

/** What the owner can pick, in order: the server's list, or the built-in one when there is none. */
export function categoryChoices(list: CategoryList): { key: string; name: string }[] {
  if (list) return list.map((c) => ({ key: c.key, name: c.name }));
  return SPEND_CATEGORIES.map((key) => ({ key, name: categoryLabel(key) }));
}

/** A category's name: the server's when it knows the key, otherwise today's built-in one (type-level keys too). */
export const categoryName = (category: string | null, list: CategoryList): string =>
  (category !== null && list?.find((c) => c.key === category)?.name) || categoryLabel(category);

/** Whole phrases, so they can be translated as they are. */
const ALWAYS_MORE = ["Ещё {n} операция станет «{name}»", "Ещё {n} операции станут «{name}»", "Ещё {n} операций станут «{name}»"] as const;

/**
 * Under «Всегда так для …?»: how many other operations «Да, всегда» would change. `similar` is the server's count,
 * the edited operation included; null when there are no others.
 */
export function alwaysCountText(similar: number, name: string): string | null {
  const n = similar - 1;
  if (n <= 0) return null;
  return ALWAYS_MORE[pluralIndex(n)].replace("{n}", String(n)).replace("{name}", name);
}

/** The row that opens the sorting of operations with no category (Н2). Whole phrases, so they can be translated. */
const TRIAGE = ["Разобрать {n} операцию", "Разобрать {n} операции", "Разобрать {n} операций"] as const;
export const triageText = (n: number): string => TRIAGE[pluralIndex(n)].replace("{n}", String(n));

/** Which operation of how many is being sorted: "Разбор · 3 из 12". */
export const triageTitle = (place: number, of: number): string => "Разбор · {n} из {of}".replace("{n}", String(place)).replace("{of}", String(of));

/** The confirmation of a category's deletion: its operations go to «Без категории» (named as the server names it). */
export function deleteCategoryText(count: number | null, uncategorized: string): string {
  if (count === 0) return "В этой категории нет операций.";
  if (count === null) return "Операции этой категории станут «{name}».".replace("{name}", uncategorized);
  return "Операции этой категории ({n}) станут «{name}».".replace("{n}", String(count)).replace("{name}", uncategorized);
}

/**
 * «Нужное» (false) or «Для себя» (true), task В6: neutral words, never «лишнее». ЯМ6 (variant А): «Для себя» in place
 * of «Желаемое», which next to a sum could read as a judgement. The server keeps its field `want`.
 */
export const wantLabel = (want: boolean): string => (want ? "Для себя" : "Нужное");

/** Under «Эта покупка»: the side its category puts purchases on. Whole phrases, so they can be translated. */
export const usualWantText = (category: string, want: boolean): string =>
  (want ? "Для «{name}» обычно — для себя" : "Для «{name}» обычно — нужное").replace("{name}", category);

export const LABEL_CHOICES:{ label: RecipientLabelName; text: string; effect: string }[] = [
  { label: "close_regular", text: "Близкий человек, регулярно", effect: "Тратит лимит дня. Платёж из плана лимит не тратит" },
  { label: "one_off", text: "Разовая помощь или подарок", effect: "Тратит лимит дня" },
  { label: "service", text: "Оплата услуги или покупка", effect: "Тратит лимит дня" },
  { label: "debt_repayment", text: "Возвращаю долг", effect: "Не тратит лимит, денег становится меньше" },
  { label: "lend", text: "Даю в долг", effect: "Не тратит лимит, денег становится меньше" },
  { label: "own_account", text: "Мой счёт", effect: "Не расход: деньги остаются у вас" },
  { label: "skip", text: "Не спрашивать", effect: "Тратит лимит дня, вопроса больше не будет" },
];

type LabelChoice = (typeof LABEL_CHOICES)[number];

/** The answers offered at once; the others wait behind "Ещё". */
export const FREQUENT_ANSWERS: readonly RecipientLabelName[] = ["close_regular", "service", "own_account"];

/**
 * The answers to "Что это за перевод?": the frequent ones, then the answer given before when that is a
 * rare one, so the chosen answer is always in sight; `rest` is what "Ещё" opens, in the usual order.
 */
export function answerChoices(current: RecipientLabelName | null): { shown: LabelChoice[]; rest: LabelChoice[] } {
  const shown = LABEL_CHOICES.filter((c) => FREQUENT_ANSWERS.includes(c.label));
  const own = LABEL_CHOICES.find((c) => c.label === current);
  if (own && !shown.includes(own)) shown.push(own);
  return { shown, rest: LABEL_CHOICES.filter((c) => !shown.includes(c)) };
}

/**
 * Who the question is about and what went to them, in one line: "Олена К. · 3 перевода, 4 500 ₴".
 * The name alone while the totals are not known; nothing when there is neither.
 */
export function recipientLine(name: string | undefined, sent: { count: number; total: number } | undefined): string | undefined {
  if (!sent) return name;
  const totals = `${sent.count} ${["перевод", "перевода", "переводов"][pluralIndex(sent.count)]}, ${formatMoney(sent.total)}`;
  return name ? `${name} · ${totals}` : totals;
}

/** What an earlier answer now reads as; "obligation" is no longer offered but may have been given. */
const EARLIER_ANSWERS: Partial<Record<RecipientLabelName, string>> = {
  shared_budget: "Близкий человек, регулярно",
  help: "Разовая помощь или подарок",
  obligation: "Обязательный платёж",
};

export const answerText = (label: RecipientLabelName | null): string =>
  label === null ? "не указано" : (EARLIER_ANSWERS[label] ?? LABEL_CHOICES.find((c) => c.label === label)!.text);
