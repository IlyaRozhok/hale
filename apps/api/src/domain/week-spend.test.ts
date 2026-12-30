import { describe, expect, it } from "vitest";
import { weekSpend } from "./week-spend";

const spent = (days: Record<string, number>) => new Map(Object.entries(days));
const dates = (w: { days: { date: string }[] }) => w.days.map((d) => d.date);

describe("weekSpend (СБ7а)", () => {
  it("gives the seven days from Monday, the past ones and today with what was spent, the later ones without a sum", () => {
    // 2026-11-04 is a Wednesday.
    const w = weekSpend({ today: "2026-11-04", spentByDay: spent({ "2026-11-02": 120_000, "2026-11-04": 45_000 }), avgDailySpend: 80_000 });
    expect(w).toEqual({
      days: [
        { date: "2026-11-02", spent: 120_000 },
        { date: "2026-11-03", spent: 0 },
        { date: "2026-11-04", spent: 45_000 },
        { date: "2026-11-05" },
        { date: "2026-11-06" },
        { date: "2026-11-07" },
        { date: "2026-11-08" },
      ],
      usualDaily: 80_000,
    });
    // A later day has no sum at all, not a zero and not a null: the app draws it empty.
    for (const d of w.days.slice(3)) expect(d).not.toHaveProperty("spent");
  });

  it("a week with nothing spent: every day up to today is 0", () => {
    const w = weekSpend({ today: "2026-11-05", spentByDay: spent({}), avgDailySpend: 50_000 });
    expect(w.days.map((d) => d.spent)).toEqual([0, 0, 0, 0, undefined, undefined, undefined]);
  });

  it("on Monday only the first day has a sum", () => {
    const w = weekSpend({ today: "2026-11-02", spentByDay: spent({ "2026-11-02": 10_000 }), avgDailySpend: 50_000 });
    expect(dates(w)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    expect(w.days.filter((d) => d.spent !== undefined)).toEqual([{ date: "2026-11-02", spent: 10_000 }]);
  });

  it("on Sunday all seven days have a sum, and the week is the one that ends that day", () => {
    const w = weekSpend({ today: "2026-11-08", spentByDay: spent({ "2026-11-02": 1, "2026-11-08": 7 }), avgDailySpend: 50_000 });
    expect(dates(w)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    expect(w.days.map((d) => d.spent)).toEqual([1, 0, 0, 0, 0, 0, 7]);
  });

  it("crosses the end of a month", () => {
    // 2026-12-02 is a Wednesday; its week begins on Monday 30 November.
    const w = weekSpend({ today: "2026-12-02", spentByDay: spent({ "2026-11-30": 30_000, "2026-12-01": 20_000 }), avgDailySpend: 0 });
    expect(dates(w)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(w.days.map((d) => d.spent)).toEqual([30_000, 20_000, 0, undefined, undefined, undefined, undefined]);
  });

  it("crosses the end of a year", () => {
    // 2027-01-01 is a Friday; its week begins on Monday 28 December 2026.
    const w = weekSpend({ today: "2027-01-01", spentByDay: spent({ "2026-12-31": 90_000, "2027-01-01": 15_000 }), avgDailySpend: 40_000 });
    expect(dates(w)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(w.days.map((d) => d.spent)).toEqual([0, 0, 0, 90_000, 15_000, undefined, undefined]);
  });

  it("reads nothing outside the week: a day before Monday or after today is not in it", () => {
    const w = weekSpend({ today: "2026-11-03", spentByDay: spent({ "2026-11-01": 999, "2026-11-04": 888, "2026-11-09": 777 }), avgDailySpend: 50_000 });
    expect(w.days.map((d) => d.spent)).toEqual([0, 0, undefined, undefined, undefined, undefined, undefined]);
  });

  it("keeps a day that came out below zero (refunds above the spending) as it is: nothing is clamped", () => {
    const w = weekSpend({ today: "2026-11-02", spentByDay: spent({ "2026-11-02": -4_000 }), avgDailySpend: 50_000 });
    expect(w.days[0]).toEqual({ date: "2026-11-02", spent: -4_000 });
  });

  it("without a spending history there is no usual day at all, not a zero", () => {
    const none = weekSpend({ today: "2026-11-04", spentByDay: spent({ "2026-11-04": 45_000 }), avgDailySpend: 0 });
    expect(none).not.toHaveProperty("usualDaily");
    expect(none.days[2]).toEqual({ date: "2026-11-04", spent: 45_000 });
    expect(weekSpend({ today: "2026-11-04", spentByDay: spent({}), avgDailySpend: -1 })).not.toHaveProperty("usualDaily");
  });
});
