import { describe, expect, it } from "vitest";
import { capitalChart, capitalScale, capitalSeries, type CapitalPoint } from "./capitalChart";

const row = (date: string, total: number, restored?: boolean) => ({ date, total, ...(restored === undefined ? {} : { restored }) });
const point = (date: string, value: number, restored = false): CapitalPoint => ({ date, value, restored });

describe("capitalSeries", () => {
  it("is the span's rows up to its last day, oldest first; a day without a row is simply not there", () => {
    const days = [row("2026-12-05", 50), row("2026-11-01", 10), row("2026-11-10", 20, true), row("2026-12-01", 40, false), row("2026-12-06", 99)];
    expect(capitalSeries(days, "2026-11-05", "2026-12-05")).toEqual([point("2026-11-10", 20, true), point("2026-12-01", 40), point("2026-12-05", 50)]);
  });

  it("without a row for the span's last day there is nothing to draw", () => {
    expect(capitalSeries([row("2026-12-04", 50)], "2026-11-05", "2026-12-05")).toEqual([]);
    expect(capitalSeries([], "2026-11-05", "2026-12-05")).toEqual([]);
  });
});

describe("capitalScale", () => {
  it("three round lines that hold every value: the picture's 200, 208 and 216 thousand", () => {
    const points = [point("2026-11-05", 20_420_000), point("2026-11-08", 20_300_000), point("2026-11-20", 21_350_000), point("2026-12-05", 21_240_000)];
    expect(capitalScale(points)).toEqual({ lo: 20_000_000, hi: 21_600_000, step: 800_000, ticks: [20_000_000, 20_800_000, 21_600_000] });
  });

  it("takes the smallest round step that fits, from whole hryvnias up", () => {
    expect(capitalScale([point("a", 100_000), point("b", 102_000)])).toMatchObject({ lo: 100_000, step: 1_000, hi: 102_000 });
    expect(capitalScale([point("a", 1_000), point("b", 1_150)])).toMatchObject({ lo: 1_000, step: 100, hi: 1_200 });
    expect(capitalScale([point("a", 0), point("b", 950_000)])).toMatchObject({ lo: 0, step: 500_000, hi: 1_000_000 });
    expect(capitalScale([point("a", -350_000), point("b", 120_000)])).toMatchObject({ lo: -400_000, step: 400_000, hi: 400_000 });
  });

  it("one day, or days that do not differ, stand between the lines, not on the lowest one", () => {
    const flat = capitalScale([point("a", 21_240_000), point("b", 21_240_000)]);
    expect(flat).toEqual({ lo: 21_000_000, hi: 21_400_000, step: 200_000, ticks: [21_000_000, 21_200_000, 21_400_000] });
    expect(capitalScale([point("a", 21_240_000)])).toEqual(flat);
    // Around nothing at all the scale is a few hryvnias.
    expect(capitalScale([point("a", 0)])).toMatchObject({ lo: -100, hi: 100, step: 100 });
  });
});

describe("capitalScale, totals that are not numbers", () => {
  it("are left out, so the scale is always found", () => {
    const broken = [point("a", Number.NaN), point("b", Number.POSITIVE_INFINITY), point("c", 21_240_000)];
    expect(capitalScale(broken)).toEqual(capitalScale([point("c", 21_240_000)]));
    expect(capitalScale([point("a", Number.NaN)])).toMatchObject({ lo: -100, hi: 100, step: 100 });
  });
});

describe("capitalChart", () => {
  const scale = { lo: 0, hi: 400, step: 200, ticks: [0, 200, 400] as [number, number, number] };

  it("the days stand by their dates from the first to the last, the values between the lowest and the highest line", () => {
    const points = [point("2026-11-25", 100), point("2026-11-30", 300), point("2026-12-05", 200)];
    const c = capitalChart(points, scale, 200, 120, 10);
    expect(c.xs).toEqual([0, 100, 200]);
    expect(c.ys).toEqual([85, 35, 60]);
    expect(c.grid).toEqual([110, 60, 10]);
  });

  it("days without rows are bridged by a straight line: the points stand by their dates, not evenly", () => {
    const c = capitalChart([point("2026-11-05", 0), point("2026-11-29", 320), point("2026-12-05", 400)], scale, 300, 100, 0);
    expect(c.xs).toEqual([0, 240, 300]);
    expect(c.ys).toEqual([100, 20, 0]);
  });

  it("one day is a dot at the right end, with no line", () => {
    const c = capitalChart([point("2026-12-05", 200)], scale, 200, 120, 10);
    expect(c.xs).toEqual([200]);
    expect(c.ys).toEqual([60]);
    expect(c.runs).toEqual([]);
  });

  it("the line is cut into stretches of the server's own days and of restored ones; a stretch that touches a restored day is an estimate", () => {
    const points = [point("2026-12-01", 0, true), point("2026-12-02", 100, true), point("2026-12-03", 200), point("2026-12-04", 300), point("2026-12-05", 400)];
    const c = capitalChart(points, scale, 400, 100, 0);
    expect(c.runs).toEqual([
      { restored: true, points: [{ x: 0, y: 100 }, { x: 100, y: 75 }, { x: 200, y: 50 }] },
      { restored: false, points: [{ x: 200, y: 50 }, { x: 300, y: 25 }, { x: 400, y: 0 }] },
    ]);
    // With none restored (and from an older server) it is one stretch.
    const own = capitalChart(points.map((p) => ({ ...p, restored: false })), scale, 400, 100, 0);
    expect(own.runs).toHaveLength(1);
    expect(own.runs[0]).toMatchObject({ restored: false });
    expect(own.runs[0]!.points).toHaveLength(5);
  });

  it("nothing to draw without points or before the width is known", () => {
    expect(capitalChart([], scale, 200, 120, 10)).toEqual({ xs: [], ys: [], runs: [], grid: [110, 60, 10] });
    expect(capitalChart([point("2026-12-05", 200)], scale, 0, 120, 10)).toEqual({ xs: [], ys: [], runs: [], grid: [110, 60, 10] });
  });
});
