import { describe, expect, it } from "vitest";
import type { ExpectedIncomeDto, LoanHistoryDto, OwnMoneyItemDto } from "@hale/contracts";
import { addPartsText, goalsLine, hasNamedIncomes, incomesLine, installmentsLine, loansLine, paymentsLine, taxLine, incomeDetail, incomePlaces, incomeOnDay, incomeWhen, installmentGroups, moneyIn, paymentsCount, signedMoneyIn, taxesShown, unpaidTaxCount } from "./planSummary";
import { dateLabel, monthGrid, monthTitle } from "./format";

const pay = (over: object) => ({ id: 1, kind: "obligation", name: "Квартира", amount: 100_000, currency: "UAH", due_on: "2026-11-26", paid_at: null, recurring_id: null, tax_quarter: null, is_estimate: false, ...over }) as never;

describe("calendar helpers", () => {
  it("lays a month out from Monday, with blanks before the first", () => {
    const nov = monthGrid(2026, 11); // 1 November 2026 is a Sunday
    expect(nov.slice(0, 7)).toEqual([null, null, null, null, null, null, "2026-11-01"]);
    expect(nov[nov.length - 1]).toBe("2026-11-30");
    expect(monthGrid(2027, 2).filter(Boolean)).toHaveLength(28);
    expect(monthGrid(2028, 2).filter(Boolean)).toHaveLength(29);
  });

  it("names dates and months", () => {
    expect(dateLabel("2026-11-03")).toBe("3 ноября 2026");
    expect(monthTitle(2026, 11)).toBe("Ноябрь 2026");
  });
});

describe("incomes, named (Д3б)", () => {
  const fop: ExpectedIncomeDto = {
    id: 1, source: "fop", amount: 500_000, currency: "USD", window_start_day: 1, window_end_day: 5, name: "ФОП", schedule: "monthly",
    second_day: null, pays_fop_tax: true, crypto: false, account: { source: "account", id: 4 },
  };
  const usdc: ExpectedIncomeDto = {
    ...fop, id: 2, source: "usdc", amount: 120_000, name: "USDC", window_start_day: 20, window_end_day: 20, pays_fop_tax: false, crypto: true,
    account: { source: "manual", id: 7 },
  };
  const places: OwnMoneyItemDto[] = [
    { kind: "fop", name: "ФОП", own: 0, source: "account", id: 4 },
    { kind: "white", name: "Белая карта", own: 0, source: "account", id: 5 },
    { kind: "cash", name: "Наличные", own: 0, source: "cash" },
    { kind: "binance", name: "Binance", own: 0, source: "manual", id: 7 },
    { kind: "black", name: "Чёрная карта", own: 0 },
  ];

  it("says when an income comes: a window, a day, two days, or no schedule", () => {
    expect(incomeWhen(fop)).toBe("1–5 числа");
    expect(incomeWhen(usdc)).toBe("20-го");
    expect(incomeWhen({ ...fop, schedule: "twice", window_start_day: 5, window_end_day: 5, second_day: 20 })).toBe("5-го и 20-го");
    expect(incomeWhen({ ...fop, schedule: "none" })).toBe("без расписания");
    // An older server has no schedule: its window, as before.
    expect(incomeWhen({ ...fop, schedule: undefined })).toBe("1–5 числа");
  });

  it("offers the places money lies that an income can come to, as «Сегодня» lists them", () => {
    expect(incomePlaces(places).map((p) => [p.name, p.account])).toEqual([
      ["ФОП", { source: "account", id: 4 }],
      ["Белая карта", { source: "account", id: 5 }],
      ["Наличные", { source: "cash" }],
      ["Binance", { source: "manual", id: 7 }],
    ]);
  });

  it("describes a row: amount, when, and where it comes", () => {
    expect(incomeDetail(fop, places)).toBe("5\u00A0000\u00A0$ · 1–5 числа · на счёт ФОП");
    expect(incomeDetail(usdc, places)).toBe("1\u00A0200\u00A0$ · 20-го · на Binance");
    expect(incomeDetail({ ...fop, account: { source: "cash" } }, places)).toBe("5\u00A0000\u00A0$ · 1–5 числа · наличными");
    // No account, an account not in the list, or an older server: no third part.
    expect(incomeDetail({ ...fop, account: null }, places)).toBe("5\u00A0000\u00A0$ · 1–5 числа");
    expect(incomeDetail({ ...fop, account: { source: "account", id: 99 } }, places)).toBe("5\u00A0000\u00A0$ · 1–5 числа");
    expect(incomeDetail({ ...fop, account: undefined }, [])).toBe("5\u00A0000\u00A0$ · 1–5 числа");
  });

  it("knows an older server by incomes without names", () => {
    expect(hasNamedIncomes([fop, usdc])).toBe(true);
    expect(hasNamedIncomes([{ ...fop, name: undefined }])).toBe(false);
    expect(hasNamedIncomes([])).toBe(true);
  });
});

describe("installments", () => {
  const list = [
    pay({ kind: "installment", name: "Телефон", due_on: "2026-12-02", amount: 200_000 }),
    pay({ kind: "installment", name: "Телефон", due_on: "2026-11-02", amount: 200_000 }),
    pay({ kind: "installment", name: "Телефон", due_on: "2026-10-02", amount: 200_000, paid_at: "x" }),
    pay({ kind: "installment", name: "Ноутбук", due_on: "2026-11-20", amount: 500, currency: "USD" }),
    pay({ kind: "installment", name: "Закрытая", paid_at: "x" }),
  ];

  it("groups what is still to pay by name, nearest first", () => {
    expect(installmentGroups(list)).toEqual([
      { name: "Телефон", amount: 200_000, currency: "UAH", left: 2, nextDue: "2026-11-02", total: 400_000 },
      { name: "Ноутбук", amount: 500, currency: "USD", left: 1, nextDue: "2026-11-20", total: 500 },
    ]);
  });
});

describe("whether «Налоги» is shown (Д4)", () => {
  it("is hidden only when the server says there are no taxes and no tax payment is unpaid", () => {
    expect(taxesShown(false, [])).toBe(false);
    expect(taxesShown(false, undefined)).toBe(false);
    expect(taxesShown(false, [pay({ kind: "tax", paid_at: "x" }), pay({})])).toBe(false);
    expect(taxesShown(false, [pay({ kind: "tax" })])).toBe(true);
    expect(taxesShown(true, [])).toBe(true);
    // An older server does not say: taxes are shown, as before.
    expect(taxesShown(undefined, [])).toBe(true);
  });
});

describe("the counts on «План» (variant А)", () => {
  const recurring = (over: object) => ({ id: 1, kind: "obligation", name: "Квартира", amount: 100_000, currency: "UAH", day_of_month: 26, active: true, ...over }) as never;

  it("counts monthly payments and unpaid one-off ones, not the rows a monthly one made", () => {
    const list = [pay({ id: 1, recurring_id: 3 }), pay({ id: 2 }), pay({ id: 3, paid_at: "x" }), pay({ id: 4, kind: "tax" }), pay({ id: 5, kind: "installment" })];
    expect(paymentsCount([recurring({ id: 3 }), recurring({ id: 4, active: false }), recurring({ id: 5, kind: "installment" })], list)).toBe(2);
    expect(paymentsCount([], [])).toBe(0);
  });

  it("counts unpaid tax payments only", () => {
    expect(unpaidTaxCount([pay({ kind: "tax" }), pay({ kind: "tax", paid_at: "x" }), pay({})])).toBe(1);
    expect(unpaidTaxCount([pay({ kind: "tax", paid_at: "x" })])).toBe(0);
  });
});

describe("the income on its day", () => {
  const expected = [
    { id: 1, source: "usdc", amount: 270_000, currency: "USD", window_start_day: 5, window_end_day: 7, name: "Работа" },
    { id: 2, source: "fop", amount: 1_000_000, currency: "UAH", window_start_day: 25, window_end_day: 25 },
  ] as never[];
  const event = (id: number, expected_income_id: number, expected_on: string, status = "expected") => ({ id, expected_income_id, period: expected_on.slice(0, 7), expected_on, status }) as never;

  it("finds the expected income whose event not yet received falls on the day", () => {
    const events = [event(1, 2, "2026-11-07", "received"), event(2, 1, "2026-11-07"), event(3, 2, "2026-11-25")];
    expect(incomeOnDay(expected, events, "2026-11-07")).toMatchObject({ id: 1 });
    expect(incomeOnDay(expected, events, "2026-11-25")).toMatchObject({ id: 2 });
    expect(incomeOnDay(expected, events, "2026-11-08")).toBeUndefined();
    expect(incomeOnDay(expected, [event(4, 9, "2026-11-07")], "2026-11-07")).toBeUndefined();
  });
});

describe("an amount in its own currency (Ф1)", () => {
  it("whole units, the sign after the number", () => {
    expect(moneyIn(6_500_000, "UAH")).toBe("65\u00A0000\u00A0₴");
    expect(moneyIn(270_000, "USD")).toBe("2\u00A0700\u00A0$");
  });

  it("money coming in carries its plus before the number, from the formatter itself", () => {
    expect(signedMoneyIn(6_500_000, "UAH")).toBe("+65\u00A0000\u00A0₴");
    expect(signedMoneyIn(270_000, "USD")).toBe("+2\u00A0700\u00A0$");
  });
});

describe("what the rows of «Разделы» say (Н3)", () => {
  const today = "2026-12-16";
  const income = (over: object = {}) => ({ id: 1, source: "fop", amount: 4_200_000, currency: "UAH", window_start_day: 25, window_end_day: 25, ...over }) as never;
  const event = (id: number, expected_income_id: number, expected_on: string, status = "expected") => ({ id, expected_income_id, period: expected_on.slice(0, 7), expected_on, status }) as never;
  const monthly = (over: object = {}) => ({ id: 3, kind: "obligation", name: "Квартира", amount: 100_000, currency: "UAH", day_of_month: 18, active: true, ...over }) as never;
  const loan = (over: object = {}) => ({ id: 7, amount: 900_000, remaining: 500_000, receivedOn: "2026-12-01", repaidOn: null, repaidDateKnown: true, repaidAmount: 0, serviceCost: 0, title: "Друг", manual: true, ...over });
  const loans = (stillOpen: number, over: object = {}) => ({ stats: { borrowed: 0, repaid: 0, serviceCost: 0, stillOpen }, open: [], old: [], repaid: [], ...over }) as LoanHistoryDto;
  const goal = (over: object = {}) => ({ id: 1, name: "Отпуск", target_cents: 500_000, saved_cents: 120_000, sort: 0, ...over }) as never;

  it("an unanswered request says nothing, and only a loaded empty part is empty", () => {
    expect(incomesLine(undefined, undefined, today)).toEqual({});
    expect(incomesLine([income()], undefined, today)).toEqual({});
    expect(incomesLine([], undefined, today)).toBeNull();
    expect(paymentsLine(undefined, [], today)).toEqual({});
    expect(paymentsLine([], undefined, today)).toEqual({});
    expect(paymentsLine([], [], today)).toBeNull();
    expect(installmentsLine(undefined, today)).toEqual({});
    expect(installmentsLine([], today)).toBeNull();
    expect(taxLine(undefined, today)).toEqual({});
    expect(taxLine([], today)).toBeNull();
    expect(loansLine(undefined, today)).toEqual({});
    expect(loansLine(loans(0), today)).toBeNull();
    expect(goalsLine(undefined)).toEqual({});
    expect(goalsLine([])).toBeNull();
  });

  describe("«Доходы»", () => {
    const two = [income(), income({ id: 2, amount: 270_000, currency: "USD" })];

    it("names the nearest income not received, today included, with its own amount", () => {
      const events = [event(1, 1, "2026-12-10"), event(2, 2, "2026-12-16", "received"), event(3, 1, "2027-01-25"), event(4, 1, "2026-12-25")];
      expect(incomesLine(two, events, today)).toEqual({ value: "42\u00A0000\u00A0₴", subtitle: "следующий 25 дек", spoken: "42\u00A0000\u00A0₴, следующий 25 декабря" });
      expect(incomesLine(two, [...events, event(5, 2, today)], today)).toMatchObject({ value: "2\u00A0700\u00A0$", subtitle: "следующий 16 дек" });
    });

    it("writes a currency that is neither hryvnia nor dollar as itself", () => {
      expect(incomesLine([income({ currency: "EUR", amount: 100_000 })], [event(1, 1, "2026-12-25")], today)?.value).toBe("1\u00A0000\u00A0€");
    });

    it("counts them when no date is ahead: no schedule, only a past one, or an event of no known income", () => {
      expect(incomesLine(two, [], today)).toEqual({ value: "2", spoken: "2", count: true });
      expect(incomesLine(two, [event(1, 1, "2026-12-15")], today)).toEqual({ value: "2", spoken: "2", count: true });
      expect(incomesLine(two, [event(1, 9, "2026-12-25")], today)).toEqual({ value: "2", spoken: "2", count: true });
    });
  });

  describe("«Платежи»", () => {
    it("says «в месяц» only when every one counted is monthly", () => {
      const row = pay({ recurring_id: 3, due_on: "2026-12-18" });
      expect(paymentsLine([monthly(), monthly({ id: 4 })], [row, pay({ recurring_id: 4, due_on: "2026-12-20" })], today)).toEqual({
        value: "2 в месяц", subtitle: "ближайший 18 дек", spoken: "2 в месяц, ближайший 18 декабря",
      });
      expect(paymentsLine([monthly()], [row, pay({ due_on: "2027-01-10" })], today)).toEqual({ value: "2", subtitle: "ближайший 18 дек", spoken: "2, ближайший 18 декабря", count: true });
    });

    it("a payment past its day «ждёт с», never «ближайший»; one due today is still the nearest", () => {
      expect(paymentsLine([monthly()], [pay({ recurring_id: 3, due_on: "2026-12-15" }), pay({ recurring_id: 3, due_on: "2027-01-15" })], today)?.subtitle).toBe("ждёт с 15 дек");
      expect(paymentsLine([monthly()], [pay({ recurring_id: 3, due_on: today })], today)?.subtitle).toBe("ближайший 16 дек");
    });

    it("has no date when nothing is left to pay, and does not take it from a tax or an installment", () => {
      const others = [pay({ recurring_id: 3, due_on: "2026-12-01", paid_at: "x" }), pay({ kind: "tax", due_on: "2026-12-17" }), pay({ kind: "installment", due_on: "2026-12-17" })];
      expect(paymentsLine([monthly()], others, today)).toEqual({ value: "1 в месяц", spoken: "1 в месяц" });
    });
  });

  describe("«Рассрочки»", () => {
    const phone = pay({ kind: "installment", name: "Телефон", amount: 200_000, due_on: "2027-01-05" });

    it("one series: its payment and the next date", () => {
      expect(installmentsLine([phone, pay({ kind: "installment", name: "Телефон", amount: 200_000, due_on: "2027-02-05" })], today)).toEqual({
        value: "2\u00A0000\u00A0₴", subtitle: "следующий 5 янв", spoken: "2\u00A0000\u00A0₴, следующий 5 января",
      });
    });

    it("several: how many and the nearest date, no sum the server does not send", () => {
      expect(installmentsLine([phone, pay({ kind: "installment", name: "Ноутбук", due_on: "2026-12-20" })], today)).toEqual({
        value: "2", subtitle: "ближайший 20 дек", spoken: "2, ближайший 20 декабря", count: true,
      });
    });

    it("past its day it «ждёт с»; all paid is empty", () => {
      expect(installmentsLine([pay({ kind: "installment", due_on: "2026-12-10" })], today)?.subtitle).toBe("ждёт с 10 дек");
      expect(installmentsLine([pay({ kind: "installment", paid_at: "x" })], today)).toBeNull();
    });
  });

  describe("«Налоги»", () => {
    const tax = (over: object = {}) => pay({ kind: "tax", amount: 1_200_000, due_on: "2027-02-19", ...over });

    it("one unpaid: its amount and day; several: how many and the nearest", () => {
      expect(taxLine([tax()], today)).toEqual({ value: "12\u00A0000\u00A0₴", subtitle: "срок 19 фев", spoken: "12\u00A0000\u00A0₴, срок 19 февраля" });
      expect(taxLine([tax(), tax({ due_on: "2027-01-19" })], today)).toMatchObject({ value: "2", subtitle: "ближайший 19 янв", count: true });
      expect(taxLine([tax({ due_on: "2026-11-19" })], today)?.subtitle).toBe("ждёт с 19 ноя");
    });

    it("with only paid ones the row stays, saying nothing: its window is where they are seen", () => {
      expect(taxLine([tax({ paid_at: "x" })], today)).toEqual({});
    });
  });

  describe("«Займы»", () => {
    it("one open: what is left of it and when to return it, if that is set", () => {
      expect(loansLine(loans(500_000, { open: [loan({ dueOn: "2027-01-10" })] }), today)).toEqual({
        value: "5\u00A0000\u00A0₴", subtitle: "вернуть до 10 янв", spoken: "5\u00A0000\u00A0₴, вернуть до 10 января",
      });
      expect(loansLine(loans(500_000, { open: [loan({ dueOn: null })] }), today)).toEqual({ value: "5\u00A0000\u00A0₴", spoken: "5\u00A0000\u00A0₴" });
      // An older server has no return date at all.
      expect(loansLine(loans(500_000, { open: [loan()] }), today)).toEqual({ value: "5\u00A0000\u00A0₴", spoken: "5\u00A0000\u00A0₴" });
    });

    it("a return day more than a year away keeps its year", () => {
      expect(loansLine(loans(500_000, { open: [loan({ dueOn: "2028-01-10" })] }), today)).toMatchObject({ subtitle: "вернуть до 10 янв 2028", spoken: "5\u00A0000\u00A0₴, вернуть до 10 января 2028" });
    });

    it.each([
      [2, "2 займа · 7\u00A0500\u00A0₴", "2 займа, 7\u00A0500\u00A0₴"],
      [5, "5 займов · 7\u00A0500\u00A0₴", "5 займов, 7\u00A0500\u00A0₴"],
      [21, "21 займ · 7\u00A0500\u00A0₴", "21 займ, 7\u00A0500\u00A0₴"],
    ])("%i open: how many and the server's own total", (n, value, spoken) => {
      expect(loansLine(loans(750_000, { open: Array.from({ length: n }, (_, id) => loan({ id })) }), today)).toEqual({ value, spoken });
    });

    it("with loans from before tracking the total does not cover them all: only how many", () => {
      expect(loansLine(loans(500_000, { open: [loan()], old: [loan({ id: 8 })] }), today)).toEqual({ value: "2", spoken: "2", count: true });
      // Only old ones: nothing on the right, as before.
      expect(loansLine(loans(0, { old: [loan({ id: 8 })] }), today)).toEqual({});
    });

    it("with only repaid loans the row stays: their history is in its window", () => {
      expect(loansLine(loans(0, { repaid: [loan({ remaining: 0, repaidOn: "2026-12-05" })] }), today)).toEqual({});
    });
  });

  describe("«Цели»", () => {
    it("one: saved of target in its own currency, and its name; without a currency dollars", () => {
      expect(goalsLine([goal()])).toEqual({ value: "1\u00A0200\u00A0$ из 5\u00A0000\u00A0$", subtitle: "Отпуск", spoken: "1\u00A0200\u00A0$ из 5\u00A0000\u00A0$, Отпуск" });
      expect(goalsLine([goal({ currency: "UAH" })])?.value).toBe("1\u00A0200\u00A0₴ из 5\u00A0000\u00A0₴");
      expect(goalsLine([goal({ currency: "EUR" })])?.value).toBe("1\u00A0200\u00A0€ из 5\u00A0000\u00A0€");
    });

    it("several: how many", () => {
      expect(goalsLine([goal(), goal({ id: 2 })])).toEqual({ value: "2", spoken: "2", count: true });
    });
  });

  it("«Добавить» lists the empty parts in the order of the rows", () => {
    expect(addPartsText(["installments", "tax"])).toBe("Добавить: рассрочку, налог");
    expect(addPartsText(["incomes", "payments", "installments", "tax", "loans", "goals"])).toBe("Добавить: доход, платёж, рассрочку, налог, займ, цель");
  });
});
