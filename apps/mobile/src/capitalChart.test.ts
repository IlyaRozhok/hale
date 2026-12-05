import { describe, expect, it } from "vitest";
import type { RunwayDto } from "@hale/contracts";
import { TODAY_AT, capitalChart, capitalSeries } from "./capitalChart";

const row = (date: string, total: number) => ({ date, total });

const runway = (over: Partial<RunwayDto> = {}): RunwayDto => ({
  endOn: "2026-12-09",
  incomeOn: "2026-12-09",
  reserve: 600,
  zeroOn: null,
  points: [
    { date: "2026-12-05", balance: 1000 },
    { date: "2026-12-06", balance: 900 },
    { date: "2026-12-07", balance: 800 },
    { date: "2026-12-08", balance: 700 },
    { date: "2026-12-09", balance: 600 },
  ],
  events: [],
  ...over,
});

describe("capitalSeries", () => {
  it("the past is the period's rows up to today, oldest first; a day without a row is simply not there", () => {
    const days = [row("2026-12-05", 50), row("2026-11-01", 10), row("2026-11-10", 20), row("2026-12-01", 40), row("2026-12-06", 99)];
    const s = capitalSeries(days, "2026-11-05", "2026-12-05", null);
    expect(s.past).toEqual([
      { date: "2026-11-10", value: 20 },
      { date: "2026-12-01", value: 40 },
      { date: "2026-12-05", value: 50 },
    ]);
    expect(s.future).toEqual([]);
  });

  it("without today's row there is nothing to draw", () => {
    expect(capitalSeries([row("2026-12-04", 50)], "2026-11-05", "2026-12-05", runway())).toEqual({ past: [], future: [] });
  });

  it("the dashes are today's capital moved by the server's runway: each day by what the runway moved since today", () => {
    const s = capitalSeries([row("2026-12-05", 50_000)], "2026-11-05", "2026-12-05", runway());
    expect(s.future).toEqual([
      { date: "2026-12-05", value: 50_000 },
      { date: "2026-12-06", value: 49_900 },
      { date: "2026-12-07", value: 49_800 },
      { date: "2026-12-08", value: 49_700 },
      { date: "2026-12-09", value: 49_600 },
    ]);
  });

  it("a payment is a step down on its day, as on the runway's own chart; none on the last day", () => {
    const events = [
      { id: "1", date: "2026-12-06", name: "Аренда", amount: 100 },
      { id: "2", date: "2026-12-06", name: "Свет", amount: 50 },
      { id: "3", date: "2026-12-09", name: "Интернет", amount: 30 },
    ];
    const points = [
      { date: "2026-12-05", balance: 1000 },
      { date: "2026-12-06", balance: 900 },
      { date: "2026-12-07", balance: 650 },
      { date: "2026-12-09", balance: 450 },
    ];
    const s = capitalSeries([row("2026-12-05", 5000)], "2026-11-05", "2026-12-05", runway({ points, events }));
    expect(s.future).toEqual([
      { date: "2026-12-05", value: 5000 },
      { date: "2026-12-06", value: 4900 },
      { date: "2026-12-06", value: 4750 },
      { date: "2026-12-07", value: 4650 },
      { date: "2026-12-09", value: 4450 },
    ]);
  });

  it("no dashes without a runway, with a runway of one day, or with one that does not start today", () => {
    const days = [row("2026-12-05", 5000)];
    expect(capitalSeries(days, "2026-11-05", "2026-12-05", undefined).future).toEqual([]);
    expect(capitalSeries(days, "2026-11-05", "2026-12-05", runway({ points: [{ date: "2026-12-05", balance: 1 }] })).future).toEqual([]);
    expect(capitalSeries(days, "2026-11-05", "2026-12-05", runway({ points: runway().points.slice(1) })).future).toEqual([]);
    // A runway left from yesterday (the cache): only its days from today on are used.
    const stale = [{ date: "2026-12-04", balance: 1100 }, ...runway().points];
    expect(capitalSeries(days, "2026-11-05", "2026-12-05", runway({ points: stale })).future[1]).toEqual({ date: "2026-12-06", value: 4900 });
  });
});

describe("capitalChart", () => {
  const past = [
    { date: "2026-11-25", value: 100 },
    { date: "2026-11-30", value: 300 },
    { date: "2026-12-05", value: 200 },
  ];
  const future = [
    { date: "2026-12-05", value: 200 },
    { date: "2026-12-07", value: 150 },
    { date: "2026-12-07", value: 50 },
    { date: "2026-12-09", value: 0 },
  ];

  it("the past takes the left part by its dates, today stands at the split, the dashes take the rest", () => {
    const c = capitalChart({ past, future }, 200, 120, 10);
    const split = 200 * TODAY_AT;
    expect(c.past.map((p) => p.x)).toEqual([0, split / 2, split]);
    expect(c.future.map((p) => p.x)).toEqual([split, split + (200 - split) / 2, split + (200 - split) / 2, 200]);
    expect(c.today).toEqual({ x: split, y: c.past[2]!.y });
  });

  it("the highest value is at the top pad and the lowest at the bottom pad, over both parts", () => {
    const c = capitalChart({ past, future }, 200, 120, 10);
    expect(c.past[1]!.y).toBe(10);
    expect(c.future[3]!.y).toBe(110);
    // 200 of 0..300: a third down from the top.
    expect(c.today!.y).toBeCloseTo(10 + 100 / 3);
  });

  it("days without rows are bridged by a straight line: the points stand by their dates", () => {
    const gap = [
      { date: "2026-11-05", value: 0 },
      { date: "2026-11-29", value: 80 },
      { date: "2026-12-05", value: 100 },
    ];
    const c = capitalChart({ past: gap, future: [] }, 300, 100, 0);
    expect(c.past).toEqual([
      { x: 0, y: 100 },
      { x: 240, y: 20 },
      { x: 300, y: 0 },
    ]);
  });

  it("with no dashes the past takes the whole width", () => {
    const c = capitalChart({ past, future: [] }, 200, 120, 10);
    expect(c.past.map((p) => p.x)).toEqual([0, 100, 200]);
    expect(c.future).toEqual([]);
    expect(c.today!.x).toBe(200);
  });

  it("with today alone there is no solid line: the dot at the left and the dashes over the whole width", () => {
    const c = capitalChart({ past: [past[2]!], future }, 200, 120, 10);
    expect(c.past).toEqual([]);
    expect(c.today).toEqual({ x: 0, y: 10 });
    expect(c.future.map((p) => p.x)).toEqual([0, 100, 100, 200]);
  });

  it("today alone with no dashes is a dot in the middle of the height; a flat line is drawn in the middle too", () => {
    expect(capitalChart({ past: [past[2]!], future: [] }, 200, 120, 10)).toEqual({ past: [], future: [], today: { x: 0, y: 60 } });
    const flat = capitalChart({ past: [{ date: "2026-12-01", value: 5 }, { date: "2026-12-05", value: 5 }], future: [] }, 200, 120, 10);
    expect(flat.past.map((p) => p.y)).toEqual([60, 60]);
  });

  it("nothing to draw without today's point or before the width is known", () => {
    expect(capitalChart({ past: [], future: [] }, 200, 120, 10)).toEqual({ past: [], future: [], today: null });
    expect(capitalChart({ past, future }, 0, 120, 10)).toEqual({ past: [], future: [], today: null });
  });
});
