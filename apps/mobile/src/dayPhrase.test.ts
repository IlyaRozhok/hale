import { describe, expect, it } from "vitest";
import type { TodayDto } from "@hale/contracts";
import { dayPhrase } from "./dayPhrase";

type In = Parameters<typeof dayPhrase>[0];
const pay = (over: Partial<TodayDto["upcoming"][number]> = {}) => ({ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-20", kind: "obligation", currency: "UAH", ...over });
const input = (over: Partial<In> = {}): In => ({ today: "2026-11-11", needsPlan: false, questions: 0, upcoming: [], ...over });

describe("dayPhrase", () => {
  it("first asks for a plan when the money does not reach the income", () => {
    expect(dayPhrase(input({ needsPlan: true, questions: 2, upcoming: [pay({ dueOn: "2026-11-01" })] }))).toEqual({
      text: "Нужен план до дохода. Это пара минут: выберите сумму на день.",
      action: { kind: "bridge" },
    });
  });

  it("then an overdue payment, the oldest one", () => {
    const late = pay({ id: "7", dueOn: "2026-11-06" });
    expect(dayPhrase(input({ questions: 1, upcoming: [late, pay({ id: "8", dueOn: "2026-11-08" })] }))).toEqual({
      text: "Квартплата ждёт с 6 ноя. Отметьте, если уже оплачено.",
      action: { kind: "pay", payment: late },
    });
  });

  it("then a loan whose return date has passed, the oldest one, which opens the loans (Б7)", () => {
    const loansDue = [{ id: 4, amount: 300_000, dueOn: "2026-11-11" }, { id: 3, amount: 500_000, dueOn: "2026-11-09" }];
    expect(dayPhrase(input({ questions: 2, upcoming: [pay({ dueOn: "2026-11-12" })], loansDue }))).toEqual({
      text: "Займ 5\u00A0000\u00A0₴ ждёт возврата с 9 ноя. Отметьте, если уже вернули.",
      action: { kind: "loans" },
    });
  });

  it("then a loan due today, already inside the limit (Б7)", () => {
    expect(dayPhrase(input({ questions: 2, loansDue: [{ id: 3, amount: 500_000, dueOn: "2026-11-11" }] }))).toEqual({
      text: "Сегодня срок вернуть займ 5\u00A0000\u00A0₴. Он уже учтён в лимите.",
      action: { kind: "loans" },
    });
  });

  it("an overdue payment still comes before a loan to return (Б7)", () => {
    const late = pay({ dueOn: "2026-11-06" });
    expect(dayPhrase(input({ upcoming: [late], loansDue: [{ id: 3, amount: 500_000, dueOn: "2026-11-01" }] }))!.action).toEqual({ kind: "pay", payment: late });
  });

  it("then questions, in the right word form", () => {
    expect(dayPhrase(input({ questions: 1 }))!.text).toBe("1 вопрос ждёт ответа. Это пять секунд, и лимит станет точнее.");
    expect(dayPhrase(input({ questions: 3 }))!.text).toBe("3 вопроса ждут ответа. Это пять секунд, и лимит станет точнее.");
    expect(dayPhrase(input({ questions: 5 }))).toEqual({ text: "5 вопросов ждут ответа. Это пять секунд, и лимит станет точнее.", action: { kind: "questions" } });
  });

  describe("while the «Для вас» feed shows the questions (СБ6)", () => {
    it("their number is not repeated: with nothing else to do there is no phrase", () => {
      for (const questions of [1, 3, 5]) expect(dayPhrase(input({ questions, feed: true }))).toBeNull();
    });

    it("everything else is said as before", () => {
      const late = pay({ dueOn: "2026-11-06" });
      const loansDue = [{ id: 3, amount: 500_000, dueOn: "2026-11-11" }];
      expect(dayPhrase(input({ questions: 2, feed: true, needsPlan: true }))!.action).toEqual({ kind: "bridge" });
      expect(dayPhrase(input({ questions: 2, feed: true, upcoming: [late] }))!.action).toEqual({ kind: "pay", payment: late });
      expect(dayPhrase(input({ questions: 2, feed: true, loansDue }))!.action).toEqual({ kind: "loans" });
    });

    it("without the feed the questions are still counted", () => {
      expect(dayPhrase(input({ questions: 2, feed: false }))!.action).toEqual({ kind: "questions" });
    });
  });

  describe("a payment due today (Н1в)", () => {
    const internet = pay({ id: "2", name: "Интернет", amount: 40_000, dueOn: "2026-11-11" });
    const rent = pay({ id: "3", dueOn: "2026-11-11" });

    it("one: named with its amount, and opens «Оплачено» for it", () => {
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-12" }), internet] }))).toEqual({
        text: "Сегодня платёж: Интернет, 400\u00A0₴",
        action: { kind: "pay", payment: internet },
      });
    });

    it("a partly paid one shows its whole amount, as its row in «Платежи» does", () => {
      expect(dayPhrase(input({ upcoming: [{ ...internet, paid: 15_000 }] }))!.text).toBe("Сегодня платёж: Интернет, 400\u00A0₴");
    });

    it("several: their count and sum in the right word form, and the phrase opens the «Платежи» tab", () => {
      expect(dayPhrase(input({ upcoming: [internet, rent], paymentsTab: true }))).toEqual({
        text: "Сегодня 2 платежа: 17\u00A0400\u00A0₴",
        action: { kind: "payments" },
      });
      const five = [1, 2, 3, 4, 5].map((n) => pay({ id: String(n), amount: 10_000, dueOn: "2026-11-11" }));
      expect(dayPhrase(input({ upcoming: five, paymentsTab: true }))!.text).toBe("Сегодня 5 платежей: 500\u00A0₴");
      const many = Array.from({ length: 21 }, (_, n) => pay({ id: String(n), amount: 10_000, dueOn: "2026-11-11" }));
      expect(dayPhrase(input({ upcoming: many, paymentsTab: true }))!.text).toBe("Сегодня 21 платёж: 2\u00A0100\u00A0₴");
    });

    it("several with no «Платежи» tab to open: the first of them is named, and opens «Оплачено»", () => {
      expect(dayPhrase(input({ upcoming: [internet, rent] }))).toEqual({
        text: "Сегодня платёж: Интернет, 400\u00A0₴",
        action: { kind: "pay", payment: internet },
      });
    });

    it("a payment that waits is said first; with none, the one due today comes before a loan and the questions", () => {
      const late = pay({ id: "9", dueOn: "2026-11-06" });
      const loansDue = [{ id: 3, amount: 500_000, dueOn: "2026-11-09" }];
      expect(dayPhrase(input({ upcoming: [internet, late], loansDue, questions: 2 }))!.action).toEqual({ kind: "pay", payment: late });
      expect(dayPhrase(input({ upcoming: [internet], loansDue, questions: 2 }))!.action).toEqual({ kind: "pay", payment: internet });
      // The plan is still the first of all.
      expect(dayPhrase(input({ needsPlan: true, upcoming: [internet] }))!.action).toEqual({ kind: "bridge" });
    });

    it("a paid one is not in `upcoming`, so nothing is said; nor is one due tomorrow or later", () => {
      expect(dayPhrase(input({ upcoming: [] }))).toBeNull();
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-12" })] }))).toBeNull();
      expect(dayPhrase(input({ upcoming: [pay()] }))).toBeNull();
    });

    it("a tax is not said, as the «Платежи» tab does not show it, and is not counted among several", () => {
      const tax = pay({ id: "5", name: "Налог за 3 кв.", kind: "tax", dueOn: "2026-11-11" });
      expect(dayPhrase(input({ upcoming: [tax] }))).toBeNull();
      expect(dayPhrase(input({ upcoming: [tax, internet], paymentsTab: true }))).toEqual({
        text: "Сегодня платёж: Интернет, 400\u00A0₴",
        action: { kind: "pay", payment: internet },
      });
    });
  });

  it("an ordinary day says nothing: no words about yesterday (Н1в)", () => {
    expect(dayPhrase(input())).toBeNull();
  });
});
