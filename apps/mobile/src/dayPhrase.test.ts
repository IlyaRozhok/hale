import { describe, expect, it } from "vitest";
import type { CategoryDto, ObservationDto, TodayDto } from "@hale/contracts";
import { dayPhrase, observationRef, observationText } from "./dayPhrase";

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
      text: "Займ ₴5,000 ждёт возврата с 9 ноя. Отметьте, если уже вернули.",
      action: { kind: "loans" },
    });
  });

  it("then a loan due today, already inside the limit (Б7)", () => {
    expect(dayPhrase(input({ questions: 2, loansDue: [{ id: 3, amount: 500_000, dueOn: "2026-11-11" }] }))).toEqual({
      text: "Сегодня срок вернуть займ ₴5,000. Он уже учтён в лимите.",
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

  describe("a payment due today (Н1в)", () => {
    const internet = pay({ id: "2", name: "Интернет", amount: 40_000, dueOn: "2026-11-11" });
    const rent = pay({ id: "3", dueOn: "2026-11-11" });

    it("one: named with its amount, and opens «Оплачено» for it", () => {
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-12" }), internet] }))).toEqual({
        text: "Сегодня платёж: Интернет, ₴400",
        action: { kind: "pay", payment: internet },
      });
    });

    it("a partly paid one shows its whole amount, as its row in «Платежи» does", () => {
      expect(dayPhrase(input({ upcoming: [{ ...internet, paid: 15_000 }] }))!.text).toBe("Сегодня платёж: Интернет, ₴400");
    });

    it("several: their count and sum in the right word form, and the phrase opens the «Платежи» tab", () => {
      expect(dayPhrase(input({ upcoming: [internet, rent], paymentsTab: true }))).toEqual({
        text: "Сегодня 2 платежа: ₴17,400",
        action: { kind: "payments" },
      });
      const five = [1, 2, 3, 4, 5].map((n) => pay({ id: String(n), amount: 10_000, dueOn: "2026-11-11" }));
      expect(dayPhrase(input({ upcoming: five, paymentsTab: true }))!.text).toBe("Сегодня 5 платежей: ₴500");
      const many = Array.from({ length: 21 }, (_, n) => pay({ id: String(n), amount: 10_000, dueOn: "2026-11-11" }));
      expect(dayPhrase(input({ upcoming: many, paymentsTab: true }))!.text).toBe("Сегодня 21 платёж: ₴2,100");
    });

    it("several with no «Платежи» tab to open: the first of them is named, and opens «Оплачено»", () => {
      expect(dayPhrase(input({ upcoming: [internet, rent] }))).toEqual({
        text: "Сегодня платёж: Интернет, ₴400",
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
        text: "Сегодня платёж: Интернет, ₴400",
        action: { kind: "pay", payment: internet },
      });
    });

    it("is said on a day with bad news too, and takes the observation's place", () => {
      const o: ObservationDto = { kind: "spike", period: "week", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-05", to: "2026-11-11" };
      expect(dayPhrase(input({ upcoming: [internet], observation: o, quiet: true }))!.action.kind).toBe("pay");
      expect(dayPhrase(input({ upcoming: [internet], observation: o }))!.action.kind).toBe("pay");
    });
  });

  it("an ordinary day says nothing: no words about yesterday (Н1в)", () => {
    expect(dayPhrase(input())).toBeNull();
    expect(dayPhrase(input({ quiet: true }))).toBeNull();
  });

  describe("an observation (В7)", () => {
    const spike = (over: Partial<ObservationDto> = {}): ObservationDto => ({
      kind: "spike", period: "month", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-11", ...over,
    });
    const subs: ObservationDto = { kind: "subscriptions", period: null, category: null, spent: null, usual: null, amount: 51_900, from: "2026-11-11", to: "2026-11-17" };

    it("is said on a day with nothing to do, and opens what it is about", () => {
      const o = spike();
      expect(dayPhrase(input({ observation: o }))).toEqual({
        text: "Кафе и рестораны с начала ноября ₴4,820. Обычно к этому дню около ₴3,100.",
        action: { kind: "observation", observation: o },
      });
    });

    it("comes last: a plan, a payment that waits or is due today, a loan or a question is said instead", () => {
      const o = spike();
      expect(dayPhrase(input({ needsPlan: true, observation: o }))!.action.kind).toBe("bridge");
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-06" })], observation: o }))!.action.kind).toBe("pay");
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-11" })], observation: o }))!.action.kind).toBe("pay");
      expect(dayPhrase(input({ loansDue: [{ id: 3, amount: 500_000, dueOn: "2026-11-11" }], observation: o }))!.action.kind).toBe("loans");
      expect(dayPhrase(input({ questions: 1, observation: o }))!.action.kind).toBe("questions");
      // A payment due tomorrow is the «Платежи» tab's to say (ЧЛ6): it does not take the observation's place.
      expect(dayPhrase(input({ upcoming: [pay({ dueOn: "2026-11-12" })], observation: o }))!.action.kind).toBe("observation");
    });

    it("is not said on a day that already has bad news (Я2): nothing is said", () => {
      for (const o of [spike(), subs]) {
        expect(dayPhrase(input({ observation: o, quiet: true }))).toBeNull();
      }
      // A decision that is waiting is still said on such a day.
      expect(dayPhrase(input({ questions: 1, observation: spike(), quiet: true }))!.action.kind).toBe("questions");
      // Without the flag, as before.
      expect(dayPhrase(input({ observation: spike(), quiet: false }))!.action.kind).toBe("observation");
    });

    it("names the week, the subscriptions and the owner's own category in whole phrases", () => {
      const categories: CategoryDto[] = [{ key: "c_1", name: "Кот", icon: "paw", system: false }];
      expect(observationText(spike({ period: "week", category: "groceries", spent: 214_000, usual: 140_000, from: "2026-11-05" }), undefined, "2026-11-11")).toBe(
        "Продукты за неделю ₴2,140. Обычно около ₴1,400.",
      );
      expect(observationText(spike({ category: "c_1" }), categories, "2026-11-11")).toBe("Кот с начала ноября ₴4,820. Обычно к этому дню около ₴3,100.");
      expect(observationText(subs, undefined, "2026-11-11")).toBe("На этой неделе спишутся подписки: около ₴519.");
      expect(dayPhrase(input({ observation: subs }))!.action).toEqual({ kind: "observation", observation: subs });
    });

    it("never says more, too much or over, and never exclaims", () => {
      for (const o of [spike(), spike({ period: "week" }), subs]) {
        expect(observationText(o, undefined, "2026-11-11")).not.toMatch(/больше|слишком|превыси|!/);
      }
    });

    it("keeps a month's spike to itself in the first three days of the month; a week's is said", () => {
      const early = input({ today: "2026-12-03" });
      const month = spike({ from: "2026-12-01", to: "2026-12-03" });
      // Nothing is said, as on any day without an observation.
      expect(dayPhrase({ ...early, observation: month })).toBeNull();
      expect(observationText(month, undefined, "2026-12-03")).toBeNull();
      expect(observationText(spike({ from: "2026-12-01", to: "2026-12-04" }), undefined, "2026-12-04")).toBe("Кафе и рестораны с начала декабря ₴4,820. Обычно к этому дню около ₴3,100.");
      expect(dayPhrase({ ...early, observation: spike({ period: "week", from: "2026-11-27", to: "2026-12-03" }) })!.text).toBe("Кафе и рестораны за неделю ₴4,820. Обычно около ₴3,100.");
    });

    it("is named to the server by its kind and category", () => {
      expect(observationRef(spike())).toEqual({ kind: "spike", category: "cafe" });
      expect(observationRef(subs)).toEqual({ kind: "subscriptions", category: null });
      expect(observationRef(spike({ category: null }))).toBeNull();
    });

    it("an incomplete observation says nothing", () => {
      expect(observationText(spike({ spent: null }), undefined, "2026-11-11")).toBeNull();
      expect(observationText({ ...subs, amount: null }, undefined, "2026-11-11")).toBeNull();
      expect(dayPhrase(input({ observation: null }))).toBeNull();
    });
  });
});
