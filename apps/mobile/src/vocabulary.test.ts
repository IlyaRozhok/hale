// The «Готово» check of the vocabulary tasks (ЯВ18, docs/superpowers/vocabulary.md, accepted on 10 December 2026): no
// word of the vocabulary's left column stays in the app's texts. It reads the source files and skips comments, so an
// English note may still quote an old word. ЯВ18 is split by screens: each part adds its files to FILES.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The files already brought to the vocabulary, from apps/mobile/src. ЯВ18а: «+», cash, operations, loans, questions.
 * ЯВ18б: the money until the income, own money and accounts, settings, the delete windows, «Итоги» and «Операции».
 */
const FILES = [
  "components/AddSheet.tsx",
  "components/CashOperationSheet.tsx",
  "components/CashStartForm.tsx",
  "components/CashSheet.tsx",
  "components/PaymentPaidSheet.tsx",
  "components/TxRow.tsx",
  "components/TxEditSheet.tsx",
  "components/QuestionCard.tsx",
  "components/RepayLoanSheet.tsx",
  "components/LoansSheet.tsx",
  "components/RecipientLabelSheet.tsx",
  "components/today/QuestionsSheet.tsx",
  "labels.ts",
  "exchange.ts",
  // ЯВ18б.
  "capital.ts",
  "limitSheet.ts",
  "components/today/UntilIncomeCard.tsx",
  "components/Runway.tsx",
  "components/BridgePlan.tsx",
  "components/today/BridgePlanRow.tsx",
  "components/today/LimitSheet.tsx",
  "components/today/BridgeSheet.tsx",
  "components/PaceSheet.tsx",
  "screens/Today.tsx",
  "components/today/LimitCard.tsx",
  "dayPhrase.ts",
  "format.ts",
  "components/LimitCalendar.tsx",
  "screens/Plan.tsx",
  "components/AsideSheet.tsx",
  "components/AccountSheet.tsx",
  "components/GoalsSection.tsx",
  "ownMoney.ts",
  "components/PaymentsSheet.tsx",
  "screens/Settings.tsx",
  "components/today/Freshness.tsx",
  "components/CategoryFormSheet.tsx",
  "components/RulesSheet.tsx",
  "screens/Insights.tsx",
  "screens/Activity.tsx",
];

/** Old words, as the vocabulary's left column has them, each with the row it comes from. */
const OLD: { word: RegExp; row: string }[] = [
  // Part 2: «вы» instead of «я сделал».
  { word: /Получил/, row: "«Поступление», «Сколько получено, ₴»" },
  { word: /Оплатил/, row: "«Отметить оплату»" },
  { word: /[Пп]еревёл/, row: "«Перевод между своими счетами», «На свой счёт»" },
  { word: /[Оо]бменял/, row: "«Обмен USDC»" },
  { word: /Отдал/, row: "«Сколько USDC отдано, $»" },
  { word: /Погасил/, row: "«Отметить возврат», «Возврат займа»" },
  { word: /Пересчитал/, row: "«Сохранить»" },
  { word: /Сколько снял/, row: "«Сколько снято наличными»" },
  { word: /Снял/, row: "«Снято наличными»" },
  { word: /снимал(?!ись)/, row: "«Наличные не снимались», «Не снимались»" },
  { word: /Дал в долг/, row: "«Дано в долг»" },
  // Part 1: one thing, one word.
  { word: /[Мм]ежду своими(?! счетами)/, row: "«между своими счетами»" },
  { word: /"свои"|>свои</, row: "метка обмена «между своими счетами»" },
  { word: /Это мой счёт/, row: "«Мой счёт»" },
  { word: /Осталось разобрать/, row: "заголовок «Вопросы»" },
  { word: /Ждёт ответа/, row: "метка «Есть вопрос»" },
  { word: /[Пп]о записям/, row: "«Наличных записано»" },
  { word: /[Оо]стат(ок|ка) наличных|[Оо]статка после|Остаток станет/, row: "«Остаток» — только для счетов, где его правят руками" },
  { word: /Наличные сейчас|Сколько в кармане|Наличные после этой траты|у вас сейчас/, row: "«Сколько наличных сейчас?», поле «Наличных сейчас»" },
  { word: /в лимите|[Нн]е из лимита|Не в лимите|Дневной лимит не тратит|лимит( дня)? не меняется|Считается в|лимит дня как трата/, row: "«тратит лимит» / «не тратит лимит»" },
  // The money until the income: (1) the free money now keeps «Не хватает до дохода» (kept below, only for that
  // number), (2) what is left by the income at the limit, (3) what the plan until the income misses.
  { word: /[Нн]е хватает/, row: "(2) «не хватит к доходу», (3) «Не хватит на план»; «Не хватает» — только у свободных денег (1)" },
  { word: /[Зз]апас/, row: "(2) «останется к доходу»: слово «запас» уходит" },
  { word: /(?<!(останется|не хватит) )к доходу,|хватит до дохода и останется/, row: "(2) «останется к доходу, 10 дек»" },
  { word: /до нуля/, row: "(2) «Если держаться лимита, хватит до 12 дек.»" },
  { word: /[Сс]вободных денег (до дохода |уже )?нет/, row: "«До дохода дневного лимита нет.», «Лимит — сумма из плана до дохода.»" },
  { word: /только на сегодня|денег хватит/, row: "«В таком темпе хватит до конца дня.»" },
  { word: /[Пп]лан моста/, row: "«План до дохода»" },
  // Own money, the bank, the check, payments.
  { word: /потрачен весь/, row: "«кредитный лимит 30 000 ₴ занят целиком»" },
  { word: /[Сс]инхрониз/, row: "«Банк ещё не обновлялся»" },
  { word: /не сходится/, row: "«расхождение»" },
  { word: /Платежи вне лимита/, row: "«Платежи, налоги и платежи по долгам»" },
  { word: /"Отмена"/, row: "«Оставить» в окнах удаления" },
  { word: /Другое/, row: "«Ещё» — раскрыть остальные ответы" },
  // Part 3: calm words.
  { word: /просрочен/, row: "«ждёт с 3 дек»" },
  { word: /Не записано/, row: "«Пересчёт наличных»" },
];

/** Where an old word stays for now, and why. */
const KEPT: { file: string; word: string; why: string }[] = [
  // «Другое» is a final answer here, «Откуда наличные?»: the vocabulary keeps it. Only these lines, not the whole file.
  { file: "components/QuestionCard.tsx", word: '<Choice label="Другое" onPress={() => onDismissUsdc(transactionId)} />', why: "окончательный ответ" },
  { file: "components/TxEditSheet.tsx", word: '{ value: "other", label: "Другое" }', why: "окончательный ответ" },
  // A place of a goal (ЯВ16), not a way to see more answers.
  { file: "components/GoalsSection.tsx", word: "Другое место", why: "название места цели" },
  // «Не хватает» in the present tense stays with the free money now, number (1), and nowhere else of the money until
  // the income.
  { file: "capital.ts", word: "Не хватает до дохода", why: "свободные деньги (1)" },
  { file: "capital.ts", word: "Не хватает на 30 дней", why: "свободные деньги (1)" },
  { file: "limitSheet.ts", word: "не хватает до дохода", why: "свободные деньги (1)" },
  // What a payment still misses when less was paid: not the money until the income.
  { file: "components/PaymentPaidSheet.tsx", word: "не хватает ${formatMoney(missing)}", why: "недоплата платежа" },
  // «В лимите» about a day, not an operation: the calendar, the streak, and a loan already counted in the limit.
  { file: "components/LimitCalendar.tsx", word: 'within: "в лимите"', why: "день в лимите" },
  { file: "format.ts", word: "} в лимите", why: "«Серия: 5 дней в лимите»" },
  { file: "dayPhrase.ts", word: "Он уже учтён в лимите.", why: "займ учтён в расчёте лимита" },
  // «Выйти из Hale?» deletes nothing: «Отмена» stays there.
  { file: "screens/Settings.tsx", word: '{ text: "Отмена", style: "cancel" }', why: "«Выйти из Hale?»" },
  // «Платежи, налоги и платежи по долгам» does not fit the one-line title of an «Итоги» row: waits for the lead's word
  // on the row's layout. «Операции» keeps the same words meanwhile, so the summary names what the row named.
  { file: "screens/Insights.tsx", word: "Платежи вне лимита", why: "не помещается в строку, ждёт решения" },
  { file: "screens/Activity.tsx", word: "Платежи вне лимита", why: "пара к строке «Итогов»" },
  // The label the server writes for a count that found less: it changes together with the server label, task ЯВ19.
  { file: "components/CashSheet.tsx", word: "Не записано", why: "ЯВ19" },
];

/** The source without comments: block comments (JSX ones too) and line comments. */
const code = (file: string): string =>
  readFileSync(join(__dirname, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("texts by the vocabulary (ЯВ18)", () => {
  it.each(FILES)("%s has no word of the left column", (file) => {
    const source = code(file);
    const found = OLD.filter(({ word }) => {
      const kept = KEPT.filter((k) => k.file === file && word.test(k.word));
      const lines = source.split("\n").filter((line) => word.test(line) && !kept.some((k) => line.includes(k.word)));
      return lines.length > 0;
    }).map(({ word, row }) => `${word} → ${row}`);
    expect(found).toEqual([]);
  });

  it("keeps the exceptions honest: each kept word is still there", () => {
    for (const k of KEPT) expect(code(k.file)).toContain(k.word);
  });
});
