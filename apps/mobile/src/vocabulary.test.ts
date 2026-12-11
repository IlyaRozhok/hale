// The «Готово» check of the vocabulary tasks (ЯВ18, docs/superpowers/vocabulary.md, accepted on 10 December 2026): no
// word of the vocabulary's left column stays in the app's texts. It reads the source files and skips comments, so an
// English note may still quote an old word. ЯВ18 is split by screens: each part adds its files to FILES.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The files already brought to the vocabulary, from apps/mobile/src. ЯВ18а: «+», cash, operations, loans, questions. */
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
  { word: /Остаток наличных|Остаток станет/, row: "«Остаток» — только для счетов, где его правят руками" },
  { word: /Наличные сейчас|Сколько в кармане|Наличные после этой траты|у вас сейчас/, row: "«Сколько наличных сейчас?», поле «Наличных сейчас»" },
  { word: /в лимите|[Нн]е из лимита|Не в лимите|Дневной лимит не тратит|лимит( дня)? не меняется/, row: "«тратит лимит» / «не тратит лимит»" },
  { word: /"Отмена"/, row: "«Оставить» в окнах удаления" },
  { word: /Другое/, row: "«Ещё» — раскрыть остальные ответы" },
  // Part 3: calm words.
  { word: /просрочен/, row: "«ждёт с 3 дек»" },
  { word: /Не записано/, row: "«Пересчёт наличных»" },
];

/** Where an old word stays for now, and why. */
const KEPT: { file: string; word: string; why: string }[] = [
  // «Другое» is a final answer here, «Откуда наличные?»: the vocabulary keeps it.
  { file: "components/QuestionCard.tsx", word: "Другое", why: "окончательный ответ" },
  { file: "components/TxEditSheet.tsx", word: "Другое", why: "окончательный ответ" },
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
