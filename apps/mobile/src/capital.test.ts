import { describe, expect, it } from "vitest";
import type { CapitalDayDto, InsightsMonthDto, RunwayDto } from "@hale/contracts";
import { CAPITAL_MAX_DAYS, capitalQuery } from "@hale/contracts";
import { DEFAULT_PERIOD, PERIODS, capitalChange, capitalParts, capitalRange, capitalRows, capitalToday, changeLine, chartLabel, headLabel, spentInMonth } from "./capital";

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
  reserve: 1_600_000,
  zeroOn: null,
  points: [
    { date: "2026-12-05", balance: 3_000_000 },
    { date: "2026-12-10", balance: 1_600_000 },
  ],
  events: [
    { id: "1", date: "2026-12-07", name: "Квартплата", amount: 1_000_000 },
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

describe("the periods of the capital chart", () => {
  it("are four, in the order of the switch, «Месяц» chosen at first", () => {
    expect(PERIODS.map((p) => p.title)).toEqual(["Неделя", "Месяц", "3 месяца", "Год"]);
    expect(PERIODS.map((p) => p.days)).toEqual([7, 30, 90, 365]);
    expect(DEFAULT_PERIOD).toBe("month");
  });

  it("a period ends today and starts its count of days before, by the calendar the server gave", () => {
    expect(capitalRange("2026-12-05", "week")).toEqual({ from: "2026-11-28", to: "2026-12-05" });
    expect(capitalRange("2026-12-05", "month")).toEqual({ from: "2026-11-05", to: "2026-12-05" });
    expect(capitalRange("2026-12-05", "quarter")).toEqual({ from: "2026-09-06", to: "2026-12-05" });
    expect(capitalRange("2026-12-05", "year")).toEqual({ from: "2025-12-05", to: "2026-12-05" });
    // Over a leap day and a change of the clocks nothing shifts: the days are calendar days.
    expect(capitalRange("2028-03-01", "week")).toEqual({ from: "2028-02-23", to: "2028-03-01" });
    expect(capitalRange("2026-03-30", "week")).toEqual({ from: "2026-03-23", to: "2026-03-30" });
  });

  it("every period is one the server answers", () => {
    for (const p of PERIODS) {
      const range = capitalRange("2026-12-05", p.key);
      expect(capitalQuery.safeParse(range).success).toBe(true);
      expect(p.days + 1).toBeLessThanOrEqual(CAPITAL_MAX_DAYS);
    }
  });
});

describe("capitalToday", () => {
  it("is the row of the day «Сегодня» shows, or nothing", () => {
    const days = [day("2026-12-04", 100), day("2026-12-05", 200)];
    expect(capitalToday({ days }, "2026-12-05")?.total).toBe(200);
    expect(capitalToday({ days }, "2026-12-06")).toBeNull();
    expect(capitalToday({ days: [] }, "2026-12-05")).toBeNull();
    expect(capitalToday(null, "2026-12-05")).toBeNull();
    expect(capitalToday(undefined, "2026-12-05")).toBeNull();
  });
});

describe("capitalChange", () => {
  const days = [day("2026-11-05", 20_420_000), day("2026-11-20", 19_000_000), day("2026-12-05", 21_240_000)];

  it("is today's total less the total of the period's first day", () => {
    expect(capitalChange(days, "2026-11-05", "2026-12-05")).toBe(820_000);
    expect(capitalChange(days, "2026-11-20", "2026-12-05")).toBe(2_240_000);
  });

  it("is nothing without a row on the period's first day, or without today's", () => {
    expect(capitalChange(days, "2026-11-06", "2026-12-05")).toBeNull();
    expect(capitalChange(days, "2026-11-05", "2026-12-06")).toBeNull();
    expect(capitalChange([day("2026-12-05", 5)], "2026-11-05", "2026-12-05")).toBeNull();
  });
});

describe("changeLine", () => {
  it("says a rise with a plus and a fall with a real minus, in the period's own words", () => {
    // The phrase is one whole template per period; the amount's place in it is the translator's to choose.
    expect(changeLine(820_000, "month")).toEqual({ amount: "+₴8,200", template: "{sum} за 30 дней", up: true, label: "+₴8,200 за 30 дней" });
    expect(changeLine(-310_000, "week")).toEqual({ amount: "−₴3,100", template: "{sum} за 7 дней", up: false, label: "−₴3,100 за 7 дней" });
    expect(changeLine(100_000, "quarter").label).toBe("+₴1,000 за 90 дней");
    expect(changeLine(100_000, "year").label).toBe("+₴1,000 за год");
  });

  it("the head is said aloud by a whole phrase, with the change or without", () => {
    expect(headLabel(21_240_000, changeLine(820_000, "month"))).toBe("Капитал ₴212,400, +₴8,200 за 30 дней");
    expect(headLabel(21_240_000, null)).toBe("Капитал ₴212,400");
    expect(headLabel(-100_000, null)).toBe("Капитал −₴1,000");
  });

  it("a change that rounds to no hryvnia is «₴0», not a rise", () => {
    expect(changeLine(40, "month")).toMatchObject({ amount: "₴0", up: false });
    expect(changeLine(-40, "month")).toMatchObject({ amount: "₴0", up: false });
  });
});

describe("capitalParts", () => {
  it("lists the server's parts that are not zero, the loans with a minus, and the server's total", () => {
    const parts = capitalParts(
      day("2026-12-05", 500_000, { cards: -1_000_000, fop: 300_000, binance: 0, cash: 200_000, setAside: 2_000_000, loans: 500_000, creditUsed: 1_000_000, total: 1_000_000 }),
    );
    expect(parts.rows).toEqual([
      { key: "cards", label: "Карты", value: "−₴10,000" },
      { key: "fop", label: "ФОП", value: "₴3,000" },
      { key: "cash", label: "Наличные", value: "₴2,000" },
      { key: "setAside", label: "Отложено", value: "₴20,000" },
      { key: "loans", label: "Займы", value: "−₴5,000" },
    ]);
    expect(parts.credit).toBe("в том числе долг по кредитке ₴10,000");
    expect(parts.total).toEqual({ label: "Капитал", value: "₴10,000" });
  });

  it("the total is the server's own, not the sum of the rows; no credit line without used credit", () => {
    const parts = capitalParts(day("2026-12-05", 0, { cards: 100_000, binance: 50_000, total: 777_700 }));
    expect(parts.rows.map((r) => r.key)).toEqual(["cards", "binance"]);
    expect(parts.total.value).toBe("₴7,777");
    expect(parts.credit).toBeNull();
  });

  it("a part of a few kopecks would read «₴0»: it is left out", () => {
    expect(capitalParts(day("2026-12-05", 100_000, { cards: 100_000, cash: 30, loans: 20, creditUsed: 10 }))).toMatchObject({
      rows: [{ key: "cards" }],
      credit: null,
    });
  });
});

describe("spentInMonth", () => {
  it("is a whole phrase for each of the twelve months", () => {
    expect(Array.from({ length: 12 }, (_, i) => spentInMonth(i + 1))).toEqual([
      "Потрачено в январе",
      "Потрачено в феврале",
      "Потрачено в марте",
      "Потрачено в апреле",
      "Потрачено в мае",
      "Потрачено в июне",
      "Потрачено в июле",
      "Потрачено в августе",
      "Потрачено в сентябре",
      "Потрачено в октябре",
      "Потрачено в ноябре",
      "Потрачено в декабре",
    ]);
  });
});

describe("capitalRows", () => {
  const upcoming = [{ id: "1", name: "Квартплата", amount: 1_000_000, dueOn: "2026-12-07", kind: "obligation" as const, currency: "UAH" }];
  const all = () => capitalRows({ free: 1_600_000, runway: runway(), upcoming, today: "2026-12-05", insights: insights(), categories: [] });

  it("three rows from what «Сегодня» already has: the free money, the payments before the income, the month's spending", () => {
    expect(all()).toEqual([
      { key: "until", label: "Свободно до дохода", value: "₴16,000", sand: false, spoken: "Свободно до дохода: ₴16,000" },
      { key: "payments", label: "Платежи до дохода", value: "2 · ₴17,400", sand: false, spoken: "Платежи до дохода: 2, ₴17,400" },
      { key: "month", label: "Потрачено в декабре", value: "₴2,420", sand: false, spoken: "Потрачено в декабре: ₴2,420" },
    ]);
  });

  it("the first row is the free money (`state.free`), not the runway's reserve: the mockup's ₴16,000 = 8 days × ₴2,000 leaves a reserve of ₴0", () => {
    // What the server gives for own money ₴16,000 and 8 days under the `share` rule: free 1,600,000, reserve 0.
    const rows = capitalRows({ free: 1_600_000, runway: runway({ reserve: 0, events: [] }), upcoming: [], today: "2026-12-05", insights: null, categories: [] });
    expect(rows).toEqual([{ key: "until", label: "Свободно до дохода", value: "₴16,000", sand: false, spoken: "Свободно до дохода: ₴16,000" }]);
  });

  it("a day spent a little over its limit is not a shortage: the reserve dips below zero, the free money does not", () => {
    const rows = capitalRows({ free: 1_550_000, runway: runway({ reserve: -50_000 }), upcoming, today: "2026-12-05", insights: null, categories: [] });
    expect(rows[0]).toEqual({ key: "until", label: "Свободно до дохода", value: "₴15,500", sand: false, spoken: "Свободно до дохода: ₴15,500" });
  });

  it("free money below zero is the shortage: what is missing, in sand, with no minus", () => {
    const rows = capitalRows({ free: -1_197_000, runway: runway({ reserve: -1_197_000 }), upcoming, today: "2026-12-05", insights: null, categories: [] });
    expect(rows[0]).toEqual({ key: "until", label: "Не хватает до дохода", value: "₴11,970", sand: true, spoken: "Не хватает до дохода: ₴11,970" });
    // A few kopecks under zero read «₴0»: that is not a shortage.
    expect(capitalRows({ free: -30, runway: runway(), upcoming, today: "2026-12-05", insights: null, categories: [] })[0]).toMatchObject({
      label: "Свободно до дохода",
      value: "₴0",
      sand: false,
    });
  });

  it("with no income date the first row says the money is for 30 days, and there are no payments «до дохода»", () => {
    const open = runway({ incomeOn: null });
    const rows = capitalRows({ free: 1_600_000, runway: open, upcoming, today: "2026-12-05", insights: null, categories: [] });
    expect(rows).toEqual([{ key: "until", label: "Свободно на 30 дней", value: "₴16,000", sand: false, spoken: "Свободно на 30 дней: ₴16,000" }]);
    expect(capitalRows({ free: -500_000, runway: open, upcoming, today: "2026-12-05", insights: null, categories: [] })[0]).toMatchObject({
      label: "Не хватает на 30 дней",
      value: "₴5,000",
      sand: true,
    });
  });

  it("a row with nothing to say is not there: no runway, no payments, no «Итоги», nothing spent", () => {
    expect(capitalRows({ free: 1_600_000, runway: null, upcoming, today: "2026-12-05", insights: undefined, categories: [] })).toEqual([]);
    expect(
      capitalRows({ free: 1_600_000, runway: runway({ events: [] }), upcoming: [], today: "2026-12-05", insights: insights({ spent: 0 }), categories: [] }).map((r) => r.key),
    ).toEqual(["until"]);
  });
});

describe("chartLabel", () => {
  it("says the picture in one sentence or two: the past, then where the dashes end", () => {
    expect(chartLabel({ from: "2026-11-05", start: 20_420_000, now: 21_240_000, endOn: "2026-12-10", end: 19_000_000, income: true })).toBe(
      "Капитал с 5 ноя по сегодня: было ₴204,200, сейчас ₴212,400. К доходу 10 дек — около ₴190,000.",
    );
    expect(chartLabel({ from: null, start: null, now: 21_240_000, endOn: null, end: null, income: false })).toBe("Капитал сегодня: ₴212,400.");
    expect(chartLabel({ from: null, start: null, now: 21_240_000, endOn: "2027-01-04", end: 19_000_000, income: false })).toBe(
      "Капитал сегодня: ₴212,400. К 4 янв — около ₴190,000.",
    );
  });
});
