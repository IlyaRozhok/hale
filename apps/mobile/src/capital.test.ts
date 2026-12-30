import { afterEach, describe, expect, it } from "vitest";
import { setAmountsHidden, shiftDate } from "./format";
import type { CapitalDayDto, CapitalDto, InsightsMonthDto, RunwayDto } from "@hale/contracts";
import { CAPITAL_MAX_DAYS, capitalQuery } from "@hale/contracts";
import {
  CHART_PERIODS,
  DEFAULT_PERIOD,
  PERIODS,
  accumulatedDays,
  chartPeriods,
  chartRequest,
  capitalChange,
  capitalParts,
  capitalRange,
  capitalRows,
  changeLine,
  chartLabel,
  compactMoney,
  headLabel,
  headTitle,
  partsNote,
  knownDays,
  pointNote,
} from "./capital";

const day = (date: string, total: number, over: Partial<CapitalDayDto> = {}): CapitalDayDto => ({
  date,
  cards: total,
  fop: 0,
  binance: 0,
  cash: 0,
  setAside: 0,
  creditUsed: 0,
  loans: 0,
  total,
  items: [],
  writtenAt: `${date}T10:00:00.000Z`,
  ...over,
});

const runway = (over: Partial<RunwayDto> = {}): RunwayDto => ({
  endOn: "2026-12-10",
  incomeOn: "2026-12-10",
  reserve: 0,
  zeroOn: null,
  points: [
    { date: "2026-12-05", balance: 3_000_000 },
    { date: "2026-12-10", balance: 1_600_000 },
  ],
  events: [
    { id: "1", date: "2026-12-06", name: "Квартплата", amount: 1_000_000 },
    { id: "2", date: "2026-12-08", name: "Интернет", amount: 740_000 },
  ],
  ...over,
});

const insights = (over: Partial<InsightsMonthDto> = {}): InsightsMonthDto => ({
  month: "2026-12",
  through: "2026-12-05",
  previous: { from: "2026-11-01", to: "2026-11-05" },
  spent: 242_000,
  previousSpent: 0,
  categories: [{ category: "groceries", spent: 242_000, previousSpent: 0, count: 3 }],
  ...over,
});

describe("the periods of the chart", () => {
  it("are two, in the order of the switch, «Месяц» chosen at first", () => {
    expect(PERIODS.map((p) => p.title)).toEqual(["Неделя", "Месяц"]);
    expect(PERIODS.map((p) => p.days)).toEqual([7, 30]);
    expect(DEFAULT_PERIOD).toBe("month");
  });

  it("a period ends on its last day and starts its count of days before, by the calendar", () => {
    expect(capitalRange("2026-12-05", "week")).toEqual({ from: "2026-11-28", to: "2026-12-05" });
    expect(capitalRange("2026-12-05", "month")).toEqual({ from: "2026-11-05", to: "2026-12-05" });
    // Over a leap day and a change of the clocks nothing shifts: the days are calendar days.
    expect(capitalRange("2028-03-01", "week")).toEqual({ from: "2028-02-23", to: "2028-03-01" });
    expect(capitalRange("2026-03-30", "week")).toEqual({ from: "2026-03-23", to: "2026-03-30" });
  });

  it("every period is one the server answers", () => {
    for (const p of PERIODS) {
      expect(capitalQuery.safeParse(capitalRange("2026-12-05", p.key)).success).toBe(true);
      expect(p.days + 1).toBeLessThanOrEqual(CAPITAL_MAX_DAYS);
    }
  });
});

describe("the periods of the chart of «Итоги» (СБ5)", () => {
  /** A row on each of the two days, and one between them. */
  const rows = (first: string, last: string) => [day(first, 1), day(shiftDate(last, -1), 2), day(last, 3)];
  const titles = (days: CapitalDayDto[]) => chartPeriods(days).map((p) => p.title);

  it("are four, the two of «Сегодня» first and unchanged, then «3 мес» and «Год»", () => {
    expect(CHART_PERIODS.map((p) => p.title)).toEqual(["Неделя", "Месяц", "3 мес", "Год"]);
    expect(CHART_PERIODS.map((p) => p.key)).toEqual(["week", "month", "quarter", "year"]);
    expect(CHART_PERIODS.map((p) => p.days)).toEqual([7, 30, 90, 365]);
    expect(CHART_PERIODS.slice(0, 2).map((p) => [p.key, p.title, p.days])).toEqual(PERIODS.map((p) => [p.key, p.title, p.days]));
  });

  it("the longer ones start their count of days before the last day too", () => {
    expect(capitalRange("2026-12-05", "quarter")).toEqual({ from: "2026-09-06", to: "2026-12-05" });
    expect(capitalRange("2026-12-05", "year")).toEqual({ from: "2025-12-05", to: "2026-12-05" });
    expect(capitalRange("2028-12-05", "year")).toEqual({ from: "2027-12-06", to: "2028-12-05" });
  });

  it("one request holds them all: the longest period, and the server answers it", () => {
    expect(chartRequest("2026-12-05")).toEqual(capitalRange("2026-12-05", "year"));
    for (const p of CHART_PERIODS) {
      expect(capitalQuery.safeParse(capitalRange("2028-12-05", p.key)).success).toBe(true);
      expect(p.days + 1).toBeLessThanOrEqual(CAPITAL_MAX_DAYS);
    }
  });

  it("the days accumulated are counted from the first row to the last, by the rows and not by the calendar", () => {
    expect(accumulatedDays([])).toBe(0);
    expect(accumulatedDays([day("2026-12-06", 1)])).toBe(0);
    expect(accumulatedDays(rows("2026-12-06", "2027-01-05"))).toBe(30);
    // Days the server did not run on are not rows, and do not shorten what lies between the first and the last.
    expect(accumulatedDays([day("2026-12-06", 1), day("2027-03-07", 2)])).toBe(91);
    // In any order.
    expect(accumulatedDays([day("2027-01-06", 2), day("2026-12-06", 1)])).toBe(31);
  });

  it("«Неделя» and «Месяц» are always there; «3 мес» with more than 30 days, «Год» with more than 90", () => {
    expect(titles([])).toEqual(["Неделя", "Месяц"]);
    expect(titles([day("2026-12-06", 1)])).toEqual(["Неделя", "Месяц"]);
    expect(titles(rows("2026-12-06", "2027-01-05"))).toEqual(["Неделя", "Месяц"]);
    expect(titles(rows("2026-12-06", "2027-01-06"))).toEqual(["Неделя", "Месяц", "3 мес"]);
    expect(titles(rows("2026-12-06", "2027-03-06"))).toEqual(["Неделя", "Месяц", "3 мес"]);
    expect(titles(rows("2026-12-06", "2027-03-07"))).toEqual(["Неделя", "Месяц", "3 мес", "Год"]);
  });

  it("with a row every day, a period is offered exactly when it has a day the shorter one before it does not", () => {
    for (const last of ["2027-01-05", "2027-01-06", "2027-03-06", "2027-03-07"]) {
      const days: CapitalDayDto[] = [];
      for (let date = "2026-12-06"; date <= last; date = shiftDate(date, 1)) days.push(day(date, 1));
      const shown = chartPeriods(days).map((p) => p.key);
      const inside = (key: "month" | "quarter" | "year") => days.filter((d) => d.date >= capitalRange(last, key).from).length;
      expect(shown.includes("quarter")).toBe(inside("quarter") > inside("month"));
      expect(shown.includes("year")).toBe(inside("year") > inside("quarter"));
    }
  });
});

describe("knownDays", () => {
  const at = (date: string, total: number, writtenAt: string, over: Partial<CapitalDayDto> = {}) => day(date, total, { writtenAt, ...over });
  const answer = (updatedAt: number, ...days: CapitalDayDto[]) => ({ dto: { days } as CapitalDto, updatedAt });

  it("is one row a day from every answer at hand, oldest first, none after the day shown", () => {
    const month = answer(1, day("2026-12-03", 100), day("2026-12-04", 200));
    const week = answer(2, day("2026-12-04", 200), day("2026-12-05", 300), day("2026-12-06", 999));
    expect(knownDays([month, week], "2026-12-05").map((d) => [d.date, d.total])).toEqual([
      ["2026-12-03", 100],
      ["2026-12-04", 200],
      ["2026-12-05", 300],
    ]);
    // The last of them is the figure of the screen; on an earlier day than the one shown it is said with its date.
    expect(knownDays([month], "2026-12-05").at(-1)?.date).toBe("2026-12-04");
  });

  it("of two rows of one day the one the server wrote later wins, whichever answer is given first", () => {
    const stale = answer(5, at("2026-12-05", 21_240_000, "2026-12-05T08:00:00.000Z"));
    const fresh = answer(1, at("2026-12-05", 20_000_000, "2026-12-05T12:30:00.000Z"));
    expect(knownDays([stale, fresh], "2026-12-05").at(-1)?.total).toBe(20_000_000);
    expect(knownDays([fresh, stale], "2026-12-05").at(-1)?.total).toBe(20_000_000);
  });

  it("rows written at the same moment, or with no readable moment: the answer received later wins; then the first given", () => {
    const same = "2026-12-05T08:00:00.000Z";
    const early = answer(10, at("2026-12-05", 1, same));
    const late = answer(20, at("2026-12-05", 2, same));
    expect(knownDays([early, late], "2026-12-05").at(-1)?.total).toBe(2);
    expect(knownDays([late, early], "2026-12-05").at(-1)?.total).toBe(2);
    const unread = answer(30, at("2026-12-05", 3, "когда-то"));
    expect(knownDays([late, unread], "2026-12-05").at(-1)?.total).toBe(3);
    // A readable moment beats an unreadable one only by the answers' own times.
    expect(knownDays([answer(20, at("2026-12-05", 4, same)), answer(20, at("2026-12-05", 5, same))], "2026-12-05").at(-1)?.total).toBe(4);
  });

  it("is empty when nothing was ever received: no answers, an older server's null, answers with no rows", () => {
    expect(knownDays([], "2026-12-05")).toEqual([]);
    expect(knownDays([{ dto: null, updatedAt: 1 }, { dto: undefined, updatedAt: 0 }, answer(1)], "2026-12-05")).toEqual([]);
    expect(knownDays([answer(1, day("2026-12-06", 1))], "2026-12-05")).toEqual([]);
  });
});

describe("capitalChange", () => {
  const days = [day("2026-11-05", 20_420_000), day("2026-11-20", 19_000_000), day("2026-12-05", 21_240_000)];

  it("is the last day's total less the total of the period's first day", () => {
    expect(capitalChange(days, "2026-11-05", "2026-12-05")).toEqual({ delta: 820_000, estimate: false });
    expect(capitalChange(days, "2026-11-20", "2026-12-05")).toEqual({ delta: 2_240_000, estimate: false });
  });

  it("is nothing without a row on either of the two days: no change is counted from some other day", () => {
    expect(capitalChange(days, "2026-11-06", "2026-12-05")).toBeNull();
    expect(capitalChange(days, "2026-11-05", "2026-12-06")).toBeNull();
    expect(capitalChange([day("2026-12-05", 5)], "2026-11-05", "2026-12-05")).toBeNull();
  });

  it("is an estimate when either of the two days was restored (К2)", () => {
    const restored = [day("2026-11-05", 20_420_000, { restored: true }), day("2026-12-05", 21_240_000)];
    expect(capitalChange(restored, "2026-11-05", "2026-12-05")).toEqual({ delta: 820_000, estimate: true });
    const both = [day("2026-11-05", 1, { restored: true }), day("2026-12-05", 2, { restored: true })];
    expect(capitalChange(both, "2026-11-05", "2026-12-05")?.estimate).toBe(true);
    // An older server sends no mark: its days are its own.
    expect(capitalChange([day("2026-11-05", 1, { restored: false }), day("2026-12-05", 2)], "2026-11-05", "2026-12-05")?.estimate).toBe(false);
  });
});

describe("changeLine", () => {
  it("is one whole phrase per period, with the amount's place marked; a rise has a plus, a fall a real minus", () => {
    expect(changeLine({ delta: 820_000, estimate: false }, "month")).toEqual({ amount: "+8\u00A0200\u00A0₴", template: "{sum} за месяц", up: true, label: "+8\u00A0200\u00A0₴ за месяц" });
    expect(changeLine({ delta: -310_000, estimate: false }, "week")).toEqual({ amount: "−3\u00A0100\u00A0₴", template: "{sum} за неделю", up: false, label: "−3\u00A0100\u00A0₴ за неделю" });
  });

  it("an estimate says so in the same phrase", () => {
    expect(changeLine({ delta: 820_000, estimate: true }, "month")).toMatchObject({ template: "{sum} за месяц · оценка", label: "+8\u00A0200\u00A0₴ за месяц · оценка", up: true });
    expect(changeLine({ delta: -310_000, estimate: true }, "week").label).toBe("−3\u00A0100\u00A0₴ за неделю · оценка");
  });

  it("a change that rounds to no hryvnia is «0 ₴», not a rise", () => {
    expect(changeLine({ delta: 40, estimate: false }, "month")).toMatchObject({ amount: "0\u00A0₴", up: false });
    expect(changeLine({ delta: -40, estimate: false }, "month")).toMatchObject({ amount: "0\u00A0₴", up: false });
  });
});

describe("the head", () => {
  it("is «Мои деньги»; a figure that is not of the day shown is named with its own date, and a restored one as an estimate", () => {
    expect(headTitle(null, false)).toBe("Мои деньги");
    expect(headTitle("2026-11-02", false)).toBe("Мои деньги на 2 ноя");
    expect(headTitle("2026-11-01", true)).toBe("Мои деньги на 1 ноя · оценка");
    expect(headTitle(null, true)).toBe("Мои деньги · оценка");
  });

  it("is said aloud by a whole phrase: the total, its date when it is an earlier one, the change when there is one", () => {
    const change = changeLine({ delta: 820_000, estimate: false }, "month");
    expect(headLabel(21_240_000, change, null, false)).toBe("Мои деньги 212\u00A0400\u00A0₴, +8\u00A0200\u00A0₴ за месяц");
    expect(headLabel(21_240_000, null, null, false)).toBe("Мои деньги 212\u00A0400\u00A0₴");
    expect(headLabel(-100_000, null, null, false)).toBe("Мои деньги −1\u00A0000\u00A0₴");
    expect(headLabel(21_240_000, null, "2026-11-02", false)).toBe("Мои деньги на 2 ноя: 212\u00A0400\u00A0₴");
    expect(headLabel(21_240_000, change, "2026-11-02", false)).toBe("Мои деньги на 2 ноя: 212\u00A0400\u00A0₴, +8\u00A0200\u00A0₴ за месяц");
  });

  it("a restored figure is said as an estimate", () => {
    const change = changeLine({ delta: 820_000, estimate: true }, "month");
    expect(headLabel(21_000_000, null, "2026-11-01", true)).toBe("Мои деньги на 1 ноя, оценка: 210\u00A0000\u00A0₴");
    expect(headLabel(21_000_000, change, "2026-11-01", true)).toBe("Мои деньги на 1 ноя, оценка: 210\u00A0000\u00A0₴, +8\u00A0200\u00A0₴ за месяц · оценка");
    expect(headLabel(21_000_000, null, null, true)).toBe("Мои деньги, оценка: 210\u00A0000\u00A0₴");
    expect(headLabel(21_000_000, change, null, true)).toBe("Мои деньги, оценка: 210\u00A0000\u00A0₴, +8\u00A0200\u00A0₴ за месяц · оценка");
  });

  it("«Из чего состоит» says the same under its title", () => {
    expect(partsNote(null, false)).toBeNull();
    expect(partsNote("2026-11-02", false)).toBe("на 2 ноя");
    expect(partsNote("2026-11-01", true)).toBe("на 1 ноя · оценка");
    expect(partsNote(null, true)).toBe("оценка");
  });
});

describe("capitalParts", () => {
  it("lists the server's parts that are not zero, the loans with a minus, and the server's total named as after the debts", () => {
    const parts = capitalParts(
      day("2026-12-05", 500_000, { cards: -1_000_000, fop: 300_000, binance: 0, cash: 200_000, setAside: 2_000_000, loans: 500_000, creditUsed: 1_000_000, total: 1_000_000 }),
    );
    // Each row is said aloud by a whole phrase; the cards' with the credit inside them.
    expect(parts.rows).toEqual([
      { key: "cards", label: "Карты", value: "−10\u00A0000\u00A0₴", spoken: "Карты: −10\u00A0000\u00A0₴, в том числе долг по кредитке 10\u00A0000\u00A0₴" },
      { key: "fop", label: "ФОП", value: "3\u00A0000\u00A0₴", spoken: "ФОП: 3\u00A0000\u00A0₴" },
      { key: "cash", label: "Наличные", value: "2\u00A0000\u00A0₴", spoken: "Наличные: 2\u00A0000\u00A0₴" },
      { key: "setAside", label: "Отложено", value: "20\u00A0000\u00A0₴", spoken: "Отложено: 20\u00A0000\u00A0₴" },
      { key: "loans", label: "Займы", value: "−5\u00A0000\u00A0₴", spoken: "Займы: −5\u00A0000\u00A0₴" },
    ]);
    expect(parts.credit).toBe("в том числе долг по кредитке 10\u00A0000\u00A0₴");
    expect(parts.total).toEqual({ label: "Итого с учётом долгов", value: "10\u00A0000\u00A0₴", spoken: "Итого с учётом долгов: 10\u00A0000\u00A0₴" });
  });

  it("the total is the server's own, not the sum of the rows; no credit line without used credit", () => {
    const parts = capitalParts(day("2026-12-05", 0, { cards: 100_000, binance: 50_000, total: 777_700 }));
    expect(parts.rows.map((r) => r.key)).toEqual(["cards", "binance"]);
    expect(parts.total.value).toBe("7\u00A0777\u00A0₴");
    expect(parts.credit).toBeNull();
  });

  it("a part of a few kopecks would read «0 ₴»: it is left out", () => {
    expect(capitalParts(day("2026-12-05", 100_000, { cards: 100_000, cash: 30, loans: 20, creditUsed: 10 }))).toMatchObject({
      rows: [{ key: "cards" }],
      credit: null,
    });
  });
});

describe("capitalRows", () => {
  const upcoming = [
    { id: "1", name: "Квартплата", amount: 1_000_000, dueOn: "2026-12-06", kind: "obligation" as const, currency: "UAH" },
    { id: "2", name: "Интернет", amount: 740_000, dueOn: "2026-12-08", kind: "obligation" as const, currency: "UAH" },
  ];
  const input = (over: Partial<Parameters<typeof capitalRows>[0]> = {}) => ({ free: 1_600_000, runway: runway(), upcoming, today: "2026-12-05", insights: insights(), categories: [], ...over });

  it("an ordinary day, the picture's numbers: three rows, the first two with a quiet second line", () => {
    expect(capitalRows(input())).toEqual([
      { key: "until", label: "Свободно до дохода", note: "До 10 дек · платежи учтены", value: "16\u00A0000\u00A0₴", sand: false, spoken: "Свободно до дохода: 16\u00A0000\u00A0₴. До 10 дек · платежи учтены" },
      { key: "payments", label: "Платежи до дохода", note: "Ближайший — завтра", value: "17\u00A0400\u00A0₴", sand: false, spoken: "Платежи до дохода: 17\u00A0400\u00A0₴. Ближайший — завтра" },
      { key: "month", label: "Потрачено в этом месяце", note: null, value: "2\u00A0420\u00A0₴", sand: false, spoken: "Потрачено в этом месяце: 2\u00A0420\u00A0₴" },
    ]);
  });

  it("the nearest payment is named by its real day: today, tomorrow, a date, or since when it waits", () => {
    const nearest = (dueOn: string) =>
      capitalRows(input({ upcoming: [{ ...upcoming[0]!, dueOn }, upcoming[1]!], runway: runway({ events: [{ ...runway().events[0]!, date: dueOn < "2026-12-05" ? "2026-12-05" : dueOn }, runway().events[1]!] }) }))[1]!.note;
    expect(nearest("2026-12-05")).toBe("Ближайший — сегодня");
    expect(nearest("2026-12-06")).toBe("Ближайший — завтра");
    expect(nearest("2026-12-07")).toBe("Ближайший — 7 дек");
    // The runway puts a payment that waits on today; its real day is `upcoming`'s.
    expect(nearest("2026-12-01")).toBe("Ждёт с 1 дек");
  });

  it("the first row is the free money (`state.free`), not the runway's reserve; a day a little over its limit is not a shortage", () => {
    expect(capitalRows(input({ free: 1_550_000, runway: runway({ reserve: -50_000 }) }))[0]).toMatchObject({ label: "Свободно до дохода", value: "15\u00A0500\u00A0₴", sand: false });
  });

  it("free money below zero is the shortage: what is missing, in sand, with no minus, the second line as it was", () => {
    expect(capitalRows(input({ free: -1_197_000 }))[0]).toEqual({
      key: "until",
      label: "Не хватает до дохода",
      note: "До 10 дек · платежи учтены",
      value: "11\u00A0970\u00A0₴",
      sand: true,
      spoken: "Не хватает до дохода: 11\u00A0970\u00A0₴. До 10 дек · платежи учтены",
    });
    // A few kopecks under zero read «0 ₴»: that is not a shortage.
    expect(capitalRows(input({ free: -30 }))[0]).toMatchObject({ label: "Свободно до дохода", value: "0\u00A0₴", sand: false });
  });

  it("with no income date the first row says the money is for 30 days, and there are no payments «до дохода»", () => {
    const open = runway({ incomeOn: null });
    expect(capitalRows(input({ runway: open, insights: null }))).toEqual([
      { key: "until", label: "Свободно на 30 дней", note: "Платежи учтены", value: "16\u00A0000\u00A0₴", sand: false, spoken: "Свободно на 30 дней: 16\u00A0000\u00A0₴. Платежи учтены" },
    ]);
    expect(capitalRows(input({ free: -500_000, runway: open, insights: null }))[0]).toMatchObject({ label: "Не хватает на 30 дней", value: "5\u00A0000\u00A0₴", sand: true });
  });

  it("the first row is always there — its sheet is the way to the limit and the calendar; the others only with something to say", () => {
    // No runway (an older server): the income's day is not known here, so the second line names none.
    expect(capitalRows(input({ runway: null, insights: undefined }))).toEqual([
      { key: "until", label: "Свободно до дохода", note: "Платежи учтены", value: "16\u00A0000\u00A0₴", sand: false, spoken: "Свободно до дохода: 16\u00A0000\u00A0₴. Платежи учтены" },
    ]);
    expect(capitalRows(input({ runway: null, noIncomeDate: true, insights: undefined }))[0]).toMatchObject({ label: "Свободно на 30 дней" });
    expect(capitalRows(input({ runway: runway({ events: [] }), upcoming: [], insights: insights({ spent: 0 }) })).map((r) => r.key)).toEqual(["until"]);
  });
});

describe("compactMoney", () => {
  afterEach(() => setAmountsHidden(false));

  it("writes the scale's captions as dots too while amounts are hidden (Н5)", () => {
    setAmountsHidden(true);
    expect(compactMoney(21_600_000, 800_000)).toBe("•••\u00A0₴");
    expect(compactMoney(150_000_000, 10_000_000)).toBe("•••\u00A0₴");
    expect(compactMoney(0, 800_000)).toBe("•••\u00A0₴");
    expect(compactMoney(123_456, 100)).toBe("•••\u00A0₴");
  });

  it("whole thousands of hryvnias are «N тыс.»: a whole phrase, the number in its place", () => {
    expect(compactMoney(21_600_000, 800_000)).toBe("216\u00A0тыс.");
    expect(compactMoney(20_000_000, 800_000)).toBe("200\u00A0тыс.");
    expect(compactMoney(-400_000, 200_000)).toBe("−4\u00A0тыс.");
    expect(compactMoney(99_900_000, 100_000)).toBe("999\u00A0тыс.");
  });

  it("from a million up it is «N млн», with as many decimals as the scale's step needs and no trailing zeros", () => {
    expect(compactMoney(200_000_000, 100_000_000)).toBe("2\u00A0млн");
    expect(compactMoney(120_000_000, 10_000_000)).toBe("1,2\u00A0млн");
    expect(compactMoney(100_000_000, 10_000_000)).toBe("1\u00A0млн");
    expect(compactMoney(125_000_000, 5_000_000)).toBe("1,25\u00A0млн");
    expect(compactMoney(123_400_000, 100_000)).toBe("1,234\u00A0млн");
    expect(compactMoney(-120_000_000, 20_000_000)).toBe("−1,2\u00A0млн");
    expect(compactMoney(1_234_000_000, 2_000_000)).toBe("12,34\u00A0млн");
  });

  it("a finer scale below a million, and zero, are plain money", () => {
    expect(compactMoney(21_240_000, 20_000)).toBe("212\u00A0400\u00A0₴");
    expect(compactMoney(0, 800_000)).toBe("0\u00A0₴");
    expect(compactMoney(50_000, 50_000)).toBe("500\u00A0₴");
  });

  it("a caption is never longer than ten characters, so it fits its column whole: large and negative values too", () => {
    const cases: [number, number][] = [
      [-99_999_900, 100], [99_999_900, 100], [-99_900_000, 100_000], [-120_000_000, 20_000_000], [-123_400_000, 100_000],
      [-1_234_000_000, 2_000_000], [-9_876_400_000, 400_000], [-99_990_000_000, 1_000_000_000], [-45_000, 100],
    ];
    for (const [value, step] of cases) expect([compactMoney(value, step), compactMoney(value, step).length <= 10]).toEqual([compactMoney(value, step), true]);
    // Where the step would need more decimals than fit, the caption is rounded rather than cut.
    expect(compactMoney(-9_876_400_000, 400_000)).toBe("−98,76\u00A0млн");
  });
});

describe("pointNote", () => {
  it("is the touched day's date, and the word «оценка» for a restored one", () => {
    expect(pointNote("2026-11-28", false)).toBe("28 ноя");
    expect(pointNote("2026-11-28", true)).toBe("28 ноя · оценка");
  });
});

describe("chartLabel", () => {
  it("says the picture in one sentence, by its real dates; with one day, that day alone", () => {
    expect(chartLabel({ from: "2026-11-05", start: 20_420_000, to: "2026-12-05", now: 21_240_000, estimate: false })).toBe("Мои деньги с 5 ноя по 5 дек: было 204\u00A0200\u00A0₴, стало 212\u00A0400\u00A0₴.");
    expect(chartLabel({ from: null, start: null, to: "2026-12-05", now: 21_240_000, estimate: false })).toBe("Мои деньги на 5 дек: 212\u00A0400\u00A0₴.");
  });

  it("says that a part of the line is an estimate", () => {
    expect(chartLabel({ from: "2026-11-05", start: 20_420_000, to: "2026-12-05", now: 21_240_000, estimate: true })).toBe(
      "Мои деньги с 5 ноя по 5 дек: было 204\u00A0200\u00A0₴, стало 212\u00A0400\u00A0₴. Часть дней — оценка.",
    );
  });
});
