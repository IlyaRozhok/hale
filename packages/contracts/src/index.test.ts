import { describe, expect, it } from "vitest";
import {
  exchangeInput,
  exchangeRate,
  expectedIncomeInput,
  expectedIncomePatch,
  insightsMonthDto,
  insightsMonthQuery,
  isoDate,
  limitParts,
  makeMonthlyInput,
  makeOneOffInput,
  observationRef,
  observationTodayDto,
  type RunwayDto,
  type RunwayLineDto,
  scheduledPaymentInput,
  settingsPatch,
  shelvesDto,
  type TodayDto,
  transactionsQuery,
  weekSpendDto,
} from "./index";

describe("contracts", () => {
  it("accepts only real dates", () => {
    expect(isoDate.safeParse("2026-11-20").success).toBe(true);
    expect(isoDate.safeParse("2026-02-30").success).toBe(false);
    expect(isoDate.safeParse("20-11-2026").success).toBe(false);
  });
  it("requires whole-unit money and a sane window", () => {
    const base = { kind: "tax", name: "x", currency: "UAH", due_on: "2026-11-20" };
    expect(scheduledPaymentInput.safeParse({ ...base, amount: 100 }).success).toBe(true);
    expect(scheduledPaymentInput.safeParse({ ...base, amount: 1.5 }).success).toBe(false);
    expect(
      expectedIncomeInput.safeParse({ source: "fop", amount: 1, currency: "USD", window_start_day: 25, window_end_day: 15 }).success,
    ).toBe(false);
  });
  it("takes an income by its old kind alone, as an older app sends it, or by its name with a schedule, an account and flags (Д3а)", () => {
    expect(expectedIncomeInput.safeParse({ source: "usdc", amount: 1, currency: "USD", window_start_day: 8, window_end_day: 12 }).success).toBe(true);
    const job = { name: "Основная работа", amount: 3_800_000, currency: "UAH", window_start_day: 5, window_end_day: 5 };
    expect(expectedIncomeInput.safeParse(job).success).toBe(true);
    expect(
      expectedIncomeInput.safeParse({
        ...job, schedule: "twice", second_day: 20, pays_fop_tax: false, crypto: false, account: { source: "account", id: 3 },
      }).success,
    ).toBe(true);
    expect(expectedIncomeInput.safeParse({ ...job, account: { source: "manual", id: 1 } }).success).toBe(true);
    expect(expectedIncomeInput.safeParse({ ...job, account: { source: "cash" } }).success).toBe(true);
    expect(expectedIncomeInput.safeParse({ ...job, account: null }).success).toBe(true);
    // No schedule, no days.
    expect(expectedIncomeInput.safeParse({ name: "Заказчик А", amount: 1, currency: "USD", schedule: "none" }).success).toBe(true);
    // Neither a name nor an old kind; a schedule that needs its days without them; a name of spaces; an unknown account.
    expect(expectedIncomeInput.safeParse({ amount: 1, currency: "UAH", window_start_day: 5, window_end_day: 5 }).success).toBe(false);
    expect(expectedIncomeInput.safeParse({ name: "x", amount: 1, currency: "UAH" }).success).toBe(false);
    expect(expectedIncomeInput.safeParse({ ...job, name: "  " }).success).toBe(false);
    expect(expectedIncomeInput.safeParse({ ...job, account: { source: "bank", id: 1 } }).success).toBe(false);
    expect(expectedIncomeInput.safeParse({ ...job, account: { source: "cash", id: 1 } }).success).toBe(false);
    expect(expectedIncomeInput.safeParse({ ...job, schedule: "weekly" }).success).toBe(false);
    expect(expectedIncomePatch.safeParse({ name: "Заказчик Б", schedule: "none", account: null, pays_fop_tax: true }).success).toBe(true);
    expect(expectedIncomePatch.safeParse({ slot: 2 }).success).toBe(false);
  });
  it("rejects unknown settings keys", () => {
    expect(settingsPatch.safeParse({ nope: 1 }).success).toBe(false);
  });
  it("narrows «Операции» to one of the person's accounts by its kind, and to nothing else (Д1)", () => {
    for (const account of ["black", "white", "fop", "cash"]) {
      expect(transactionsQuery.safeParse({ account }).success).toBe(true);
    }
    expect(transactionsQuery.safeParse({ account: "jar" }).success).toBe(false);
    expect(transactionsQuery.safeParse({ account: "other" }).success).toBe(false);
    expect(transactionsQuery.safeParse({ account: "" }).success).toBe(false);
    expect(transactionsQuery.safeParse({}).success).toBe(true);
  });
  it("narrows «Операции» to the payments outside the limit and to one place, and takes nothing else for them (Я8)", () => {
    expect(transactionsQuery.parse({ other: "true" }).other).toBe(true);
    expect(transactionsQuery.safeParse({ other: "false" }).success).toBe(false);
    expect(transactionsQuery.safeParse({ other: "1" }).success).toBe(false);
    expect(transactionsQuery.parse({ place: "0123456789abcdef" }).place).toBe("0123456789abcdef");
    for (const place of ["", "0123456789ABCDEF", "0123456789abcde", "0123456789abcdef0", "Apple"]) {
      expect(transactionsQuery.safeParse({ place }).success).toBe(false);
    }
  });
  it("takes an optional month for «Итоги» and nothing else", () => {
    expect(insightsMonthQuery.safeParse({}).success).toBe(true);
    expect(insightsMonthQuery.safeParse({ month: "2026-11" }).success).toBe(true);
    expect(insightsMonthQuery.safeParse({ month: "2026-13" }).success).toBe(false);
    expect(insightsMonthQuery.safeParse({ month: "2026-1" }).success).toBe(false);
    expect(insightsMonthQuery.safeParse({ month: "2026-11", x: "1" }).success).toBe(false);
  });
  it("describes the «Итоги» answer in whole kopecks", () => {
    const ok = {
      month: "2026-11",
      through: "2026-11-16",
      previous: { from: "2026-10-01", to: "2026-10-16" },
      spent: 18_000,
      previousSpent: 9_000,
      categories: [
        { category: "shopping", spent: 30_000, previousSpent: 9_000, count: 1 },
        { category: "refund", spent: -12_000, previousSpent: 0, count: 1 },
      ],
    };
    expect(insightsMonthDto.safeParse(ok).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...ok, spent: 1.5 }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...ok, through: "2026-02-30" }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...ok, categories: [{ category: "cafe", spent: 1, previousSpent: 0, count: -1 }] }).success).toBe(false);
  });

  it("takes the month's places as optional, so an older server's answer still reads (В3)", () => {
    const base = { month: "2026-11", through: "2026-11-16", previous: { from: "2026-10-01", to: "2026-10-16" }, spent: 0, previousSpent: 0, categories: [] };
    const place = { key: "0123456789abcdef", name: "Aroma Kava", spent: 224_000, visits: 14, isNew: false };
    expect(insightsMonthDto.safeParse(base).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, places: [] }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, places: [place] }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, places: [{ ...place, spent: 1.5 }] }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, places: [{ ...place, spent: 0 }] }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, places: [{ ...place, visits: 0 }] }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, places: [{ ...place, key: "IBAN" }] }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, places: Array(6).fill(place) }).success).toBe(false);
  });

  it("takes the payments outside the limit as optional whole kopecks, never below zero (В2а)", () => {
    const base = { month: "2026-11", through: "2026-11-16", previous: { from: "2026-10-01", to: "2026-10-16" }, spent: 0, previousSpent: 0, categories: [] };
    expect(insightsMonthDto.safeParse({ ...base, otherPayments: 1_870_500, previousOtherPayments: 0 }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, otherPayments: 0 }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, otherPayments: -1 }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, otherPayments: 1.5 }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, previousOtherPayments: -1 }).success).toBe(false);
  });

  it("takes the «Не подписка» capability as an optional flag, so an older server's answer still reads (ЯМ6)", () => {
    const base = { month: "2026-11", through: "2026-11-16", previous: { from: "2026-10-01", to: "2026-10-16" }, spent: 0, previousSpent: 0, categories: [] };
    expect(insightsMonthDto.safeParse(base).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, canMarkNotSubscription: true }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, canMarkNotSubscription: "yes" }).success).toBe(false);
  });

  it("takes the month's subscriptions as optional, so an older server's answer still reads (В4)", () => {
    const base = { month: "2026-11", through: "2026-11-16", previous: { from: "2026-10-01", to: "2026-10-16" }, spent: 0, previousSpent: 0, categories: [] };
    const item = { key: "0123456789abcdef", name: "Netflix", amount: 29_900, lastDate: "2026-11-05", raisedBy: 5_000, missed: 0 };
    expect(insightsMonthDto.safeParse(base).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [] } }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 29_900, items: [item, { ...item, raisedBy: 0, missed: 2 }] } }).success).toBe(true);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: -1, items: [] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, amount: 0 }] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, amount: 1.5 }] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, raisedBy: -1 }] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, missed: 0.5 }] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, lastDate: "2026-02-30" }] } }).success).toBe(false);
    expect(insightsMonthDto.safeParse({ ...base, subscriptions: { monthly: 0, items: [{ ...item, key: "IBAN" }] } }).success).toBe(false);
  });
});

describe("exchangeRate (Б22)", () => {
  it("is hryvnias per dollar, to two decimals", () => {
    // $1,400 for ₴65,430: 46.7357… a dollar.
    expect(exchangeRate(6_543_000, 140_000)).toBe(46.74);
    expect(exchangeRate(4_100_000, 100_000)).toBe(41);
    expect(exchangeRate(1, 3)).toBe(0.33);
  });
});

describe("exchangeInput (О1)", () => {
  it("takes cash, or a balance kept by hand with its id, and a positive whole amount", () => {
    expect(exchangeInput.parse({ target: "cash", received: 150_000 })).toEqual({ target: "cash", received: 150_000 });
    expect(exchangeInput.parse({ target: "manual", balanceId: 3, received: 10_000 })).toEqual({ target: "manual", balanceId: 3, received: 10_000 });
    expect(exchangeInput.safeParse({ target: "cash", received: 100_000_000_00 }).success).toBe(true);
  });
  it("«уже учтено» (О1в) is an optional boolean: left out, the request is the one an older app sends", () => {
    expect(exchangeInput.parse({ target: "manual", balanceId: 3, received: 10_000, alreadyCounted: true })).toEqual({
      target: "manual", balanceId: 3, received: 10_000, alreadyCounted: true,
    });
    expect(exchangeInput.parse({ target: "manual", balanceId: 3, received: 10_000, alreadyCounted: false }).alreadyCounted).toBe(false);
    expect("alreadyCounted" in exchangeInput.parse({ target: "manual", balanceId: 3, received: 10_000 })).toBe(false);
    for (const alreadyCounted of ["true", 1, null]) {
      expect(exchangeInput.safeParse({ target: "manual", balanceId: 3, received: 10_000, alreadyCounted }).success, JSON.stringify(alreadyCounted)).toBe(false);
    }
  });
  it("refuses a balance without its id, cash with one, and anything that is not an amount received", () => {
    for (const body of [
      {},
      { target: "manual", received: 1 },
      { target: "cash", balanceId: 3, received: 1 },
      { target: "jar", received: 1 },
      { target: "cash", received: 0 },
      { target: "cash", received: -1 },
      { target: "cash", received: 1.5 },
      { target: "cash", received: "100" },
      { target: "cash", received: 100_000_000_01 },
      { target: "manual", balanceId: 0, received: 1 },
      { target: "manual", balanceId: 1.5, received: 1 },
      { target: "manual", balanceId: 2_147_483_648, received: 1 },
      { target: "cash", received: 1, currency: "USD" },
    ]) {
      expect(exchangeInput.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe("observations (В7)", () => {
  const spike = { kind: "spike", period: "month", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-19" };
  it("describes today's observation in whole kopecks, or none", () => {
    expect(observationTodayDto.safeParse({ observation: spike }).success).toBe(true);
    expect(observationTodayDto.safeParse({ observation: null }).success).toBe(true);
    expect(observationTodayDto.safeParse({ observation: { ...spike, spent: 1.5 } }).success).toBe(false);
    expect(observationTodayDto.safeParse({ observation: { ...spike, period: "day" } }).success).toBe(false);
    expect(observationTodayDto.safeParse({ observation: { ...spike, text: "x" } }).success).toBe(false);
  });
  it("turns a payment monthly or one-off only with its whole form and nothing else (ЯВ22)", () => {
    const base = { name: "Квартира", amount: 100, currency: "UAH" };
    expect(makeOneOffInput.safeParse({ ...base, due_on: "2026-12-28" }).success).toBe(true);
    expect(makeOneOffInput.safeParse(base).success).toBe(false);
    expect(makeOneOffInput.safeParse({ ...base, due_on: "2026-12-28", kind: "tax" }).success).toBe(false);
    expect(makeMonthlyInput.safeParse({ ...base, day_of_month: 31 }).success).toBe(true);
    expect(makeMonthlyInput.safeParse({ ...base, day_of_month: 32 }).success).toBe(false);
    expect(makeMonthlyInput.safeParse({ ...base, amount: 0, day_of_month: 1 }).success).toBe(false);
  });
  it("names a spike by its category and the subscriptions without one", () => {
    expect(observationRef.safeParse({ kind: "spike", category: "cafe" }).success).toBe(true);
    expect(observationRef.safeParse({ kind: "subscriptions", category: null }).success).toBe(true);
    expect(observationRef.safeParse({ kind: "spike", category: null }).success).toBe(false);
    expect(observationRef.safeParse({ kind: "spike", category: " " }).success).toBe(false);
    expect(observationRef.safeParse({ kind: "subscriptions", category: "cafe" }).success).toBe(false);
    expect(observationRef.safeParse({ kind: "other", category: null }).success).toBe(false);
  });
  it("reads the parts of the day's limit, with or without their marks, and nothing that is not them (ЧЛ2)", () => {
    const parts = { own: 1_000_000, taxReserve: 0, obligationsDue: 0, goalDue: 0, borrowed: 0, free: 1_000_000, daysLeft: 10, share: 100_000, rule: "share", dailyLimit: 100_000 };
    expect(limitParts.parse(parts)).toEqual(parts);
    expect(limitParts.parse({ ...parts, rule: "cap", capDefault: true, noIncomeDate: true })).toEqual({ ...parts, rule: "cap", capDefault: true, noIncomeDate: true });
    // The shortage: own and free money below zero, and the share with them.
    expect(limitParts.safeParse({ ...parts, own: -100_000, free: -100_000, share: -10_000, rule: "plan" }).success).toBe(true);
    expect(limitParts.safeParse(null).success).toBe(false);
    expect(limitParts.safeParse({ ...parts, rule: "other" }).success).toBe(false);
    expect(limitParts.safeParse({ ...parts, daysLeft: 0 }).success).toBe(false);
    expect(limitParts.safeParse({ ...parts, dailyLimit: undefined }).success).toBe(false);
    expect(limitParts.safeParse({ ...parts, capDefault: false }).success).toBe(false);
  });
});

describe("the shelves of «Сегодня» (СБ1)", () => {
  const capital = { cards: 5_400_000, fop: 1_800_000, binance: 900_000, cash: 300_000, setAside: 12_000_000, creditUsed: 0, loans: 1_200_000, total: 19_200_000 };
  const shelves = { free: 3_140_000, promised: 5_260_000, setAside: 12_000_000, capital };

  it("are whole kopecks, below zero too, and a newer server may add a field", () => {
    expect(shelvesDto.safeParse(shelves).success).toBe(true);
    expect(shelvesDto.safeParse({ ...shelves, free: -1_500_000, capital: { ...capital, cards: -1_000_000, total: -1 } }).success).toBe(true);
    expect(shelvesDto.safeParse({ ...shelves, later: 1, capital: { ...capital, later: 1 } }).success).toBe(true);
    expect(shelvesDto.safeParse({ ...shelves, promised: 1.5 }).success).toBe(false);
    expect(shelvesDto.safeParse({ ...shelves, capital: { ...capital, total: 1.5 } }).success).toBe(false);
    expect(shelvesDto.safeParse({ free: shelves.free, setAside: shelves.setAside, capital }).success).toBe(false);
  });

  it("are optional in the answer: an older server's answer without them is still a whole `TodayDto`", () => {
    // Checked by the type check: this literal stops compiling the day `shelves` becomes required.
    const older: TodayDto = {
      date: "2026-11-02",
      state: { mode: "normal", daysLeft: 10, free: 0, dailyLimit: 0, leftToday: 0, level: 0, needsIncomeDate: false, bridge: null },
      usdRate: 0,
      rateStale: false,
      accounts: { own: 0, credit: 0, fop: 0, binance: 0, cash: 0 },
      upcoming: [],
      questions: [],
      badCases: [],
      runOutOn: null,
      syncedAt: null,
      syncStale: false,
      limitVisual: "mercury",
      goals: [],
      streak: 0,
    };
    expect(older.shelves).toBeUndefined();
  });
});

describe("the usual-pace line of the runway (СБ3)", () => {
  const points = [{ date: "2026-11-02", balance: 900_000 }, { date: "2026-11-03", balance: 600_000 }];

  it("is optional: an older server's runway without it is still a whole `RunwayDto`", () => {
    // Checked by the type check: this literal stops compiling the day `usual` becomes required.
    const older: RunwayDto = { endOn: "2026-11-03", incomeOn: "2026-11-03", reserve: 600_000, zeroOn: null, points, events: [] };
    expect(older.usual).toBeUndefined();
  });

  it("has the shape of the line by the limit: points, what is left on the income day, the day the money ends", () => {
    const line: RunwayLineDto = { points, reserve: -124_000, zeroOn: "2026-11-02" };
    const run: RunwayDto = { endOn: "2026-11-03", incomeOn: "2026-11-03", reserve: 600_000, zeroOn: null, points, events: [], usual: line };
    // The line by the limit is itself such a line: the same drawing takes either.
    const byLimit: RunwayLineDto = run;
    expect(Object.keys(run.usual!).sort()).toEqual(["points", "reserve", "zeroOn"]);
    expect(byLimit.reserve).toBe(600_000);
  });
});

describe("the days of this week on «Сегодня» (СБ7а)", () => {
  const past = [{ date: "2026-12-28", spent: 120_000 }, { date: "2026-12-29", spent: 0 }, { date: "2026-12-30", spent: 45_000 }];
  const later = [{ date: "2026-12-31" }, { date: "2027-01-01" }, { date: "2027-01-02" }, { date: "2027-01-03" }];
  const week = { days: [...past, ...later], usualDaily: 80_000 };

  it("is seven days in whole kopecks; a later day has no sum, a person without a history no usual day", () => {
    expect(weekSpendDto.parse(week)).toEqual(week);
    expect(weekSpendDto.safeParse({ days: week.days }).success).toBe(true);
    // A day of refunds is below zero, as its header in «Операции» is above it.
    expect(weekSpendDto.safeParse({ ...week, days: [{ date: "2026-12-28", spent: -4_000 }, ...week.days.slice(1)] }).success).toBe(true);
    // A newer server may add a field.
    expect(weekSpendDto.safeParse({ ...week, later: 1, days: week.days.map((d) => ({ ...d, later: 1 })) }).success).toBe(true);
    expect(weekSpendDto.safeParse({ ...week, days: week.days.slice(0, 6) }).success).toBe(false);
    expect(weekSpendDto.safeParse({ ...week, days: [...week.days, { date: "2027-01-04" }] }).success).toBe(false);
    expect(weekSpendDto.safeParse({ ...week, days: [{ date: "2026-12-28", spent: 1.5 }, ...week.days.slice(1)] }).success).toBe(false);
    expect(weekSpendDto.safeParse({ ...week, days: [{ date: "28.12.2026", spent: 1 }, ...week.days.slice(1)] }).success).toBe(false);
    // No sum is an absent field, not a null: neither for a later day nor for the usual day.
    expect(weekSpendDto.safeParse({ ...week, days: [...past, { date: "2026-12-31", spent: null }, ...later.slice(1)] }).success).toBe(false);
    expect(weekSpendDto.safeParse({ ...week, usualDaily: null }).success).toBe(false);
    expect(weekSpendDto.safeParse({ ...week, usualDaily: 0.5 }).success).toBe(false);
  });

  it("is optional in the answer: an older server's answer without it is still a whole `TodayDto`", () => {
    // Checked by the type check: this literal stops compiling the day `week` becomes required.
    const older: TodayDto = {
      date: "2026-11-02",
      state: { mode: "normal", daysLeft: 10, free: 0, dailyLimit: 0, leftToday: 0, level: 0, needsIncomeDate: false, bridge: null },
      usdRate: 0,
      rateStale: false,
      accounts: { own: 0, credit: 0, fop: 0, binance: 0, cash: 0 },
      upcoming: [],
      questions: [],
      badCases: [],
      runOutOn: null,
      syncedAt: null,
      syncStale: false,
      limitVisual: "mercury",
      goals: [],
      streak: 0,
    };
    expect(older.week).toBeUndefined();
    const newer: TodayDto = { ...older, week };
    expect(newer.week?.days).toHaveLength(7);
  });
});
