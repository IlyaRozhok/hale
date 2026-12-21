import { describe, expect, it } from "vitest";
import type { InsightsMonthDto } from "@hale/contracts";
import { firstAsked, isMonthStart, openedOn, openingMonth, pickMonth, reopened, shiftMonth } from "./insightsMonth";

const december = (over: Partial<InsightsMonthDto> = {}): InsightsMonthDto => ({
  month: "2026-12",
  through: "2026-12-31",
  previous: { from: "2026-11-01", to: "2026-11-30" },
  spent: 100,
  previousSpent: 0,
  categories: [{ category: "cafe", spent: 100, previousSpent: 0, count: 1 }],
  ...over,
});

describe("which month «Итоги» open on (Н4)", () => {
  it("the first days are the 1st to the 3rd", () => {
    expect(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-31"].map(isMonthStart)).toEqual([true, true, true, false, false]);
  });

  it("steps over a year", () => {
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("the month before in the first days, the running one from the 4th", () => {
    expect(firstAsked("2027-01-02")).toBe("2026-12");
    expect(openingMonth("2027-01-02", december())).toBe("2026-12");
    expect(firstAsked("2027-01-04")).toBe("2027-01");
    expect(openingMonth("2027-01-04", undefined)).toBe("2027-01");
  });

  it("not known while the month before has not answered", () => {
    expect(openingMonth("2027-01-02", undefined)).toBeNull();
  });

  it("a month before with nothing in it gives way to the running one", () => {
    const only = { category: "cafe", spent: 0, previousSpent: 500, count: 0 };
    expect(openingMonth("2027-01-02", december({ spent: 0, categories: [] }))).toBe("2027-01");
    expect(openingMonth("2027-01-02", december({ spent: 0, categories: [only] }))).toBe("2027-01");
    expect(openingMonth("2027-01-02", december({ spent: 0, categories: [], otherPayments: 5_000 }))).toBe("2026-12");
    // Purchases a refund took back are still operations to see.
    expect(openingMonth("2027-01-02", december({ spent: 0, categories: [{ ...only, count: 2 }] }))).toBe("2026-12");
  });
});

describe("«Итоги» on the screen again (Н4)", () => {
  it("the same day: as they were left", () => {
    const o = { day: "2027-01-02", month: "2026-12", picked: null };
    expect(reopened(o, "2027-01-02")).toBe(o);
  });

  it("a new day with nothing chosen: the month is found anew", () => {
    expect(reopened({ day: "2027-01-03", month: "2026-12", picked: null }, "2027-01-04")).toEqual(openedOn("2027-01-04"));
  });

  it("a month picked is told apart: the running one or an earlier one", () => {
    expect(pickMonth("2027-01", "2027-01-02")).toEqual({ day: "2027-01-02", month: "2027-01", picked: "running" });
    expect(pickMonth("2026-12", "2027-01-02")).toEqual({ day: "2027-01-02", month: "2026-12", picked: "earlier" });
  });

  it("an earlier month the person chose stays", () => {
    expect(reopened({ day: "2026-12-30", month: "2026-10", picked: "earlier" }, "2027-01-02")).toEqual({ day: "2027-01-02", month: "2026-10", picked: "earlier" });
  });

  it("the running month the person chose stays while it runs", () => {
    const o = { day: "2027-01-02", month: "2027-01", picked: "running" as const };
    expect(reopened(o, "2027-01-03")).toEqual({ ...o, day: "2027-01-03" });
    expect(reopened(o, "2027-02-02")).toEqual(openedOn("2027-02-02"));
  });
});
