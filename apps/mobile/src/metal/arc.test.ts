import { describe, expect, it } from "vitest";
import { ARC, ARC_HEIGHT, ARC_WIDTH, arcEntrance, arcLevel, arcPoint, arcShare } from "./arc";
import { GROW_SECONDS } from "./level";

describe("the arc of the limit (Н1а): its box", () => {
  it("is an open ring of 220°, open downwards and the same on both sides", () => {
    expect(ARC.sweepDeg).toBe(220);
    const start = arcPoint(0);
    const end = arcPoint(1);
    // Both ends are below the centre, at one height, mirrored about the middle.
    expect(start.y).toBeCloseTo(end.y, 6);
    expect(start.y).toBeGreaterThan(ARC.pad + ARC.radius);
    expect(start.x + end.x).toBeCloseTo(ARC_WIDTH, 6);
    expect(start.x).toBeLessThan(end.x);
    // Half of it is the very top.
    expect(arcPoint(0.5).x).toBeCloseTo(ARC_WIDTH / 2, 6);
    expect(arcPoint(0.5).y).toBeCloseTo(ARC.pad, 6);
  });

  it("fits a small phone and keeps the spark's glow inside the canvas", () => {
    // 320 pt wide, `space.xl` (24) at each side.
    expect(ARC_WIDTH).toBeLessThanOrEqual(320 - 24 * 2);
    expect(ARC_WIDTH).toBe(2 * (ARC.radius + ARC.pad));
    expect(ARC_HEIGHT).toBeGreaterThanOrEqual(arcPoint(0).y + ARC.pad);
    expect(ARC_HEIGHT).toBe(190);
    expect(ARC.pad).toBeGreaterThanOrEqual(ARC.spark + ARC.glow);
  });

  it("every point of it is on the ring", () => {
    for (const share of [0, 0.1, 0.33, 0.72, 1]) {
      const p = arcPoint(share);
      expect(Math.hypot(p.x - ARC_WIDTH / 2, p.y - (ARC.pad + ARC.radius))).toBeCloseTo(ARC.radius, 6);
    }
  });
});

describe("the arc of the limit: what is filled", () => {
  it("the filled share is the level once the arc has grown", () => {
    expect(arcShare(0.72, GROW_SECONDS)).toBeCloseTo(0.72, 6);
    expect(arcShare(1, GROW_SECONDS)).toBe(1);
    expect(arcShare(0, GROW_SECONDS)).toBe(0);
  });

  it("grows from nothing and never past the level", () => {
    expect(arcShare(0.72, 0)).toBe(0);
    const half = arcShare(0.72, GROW_SECONDS / 2);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.72);
  });

  it("a level out of range or not a number is clamped", () => {
    expect(arcShare(1.7, GROW_SECONDS)).toBe(1);
    expect(arcShare(-1, GROW_SECONDS)).toBe(0);
    expect(arcShare(NaN, GROW_SECONDS)).toBe(0);
  });

  it("with no limit (no state) nothing is filled, whatever the level", () => {
    expect(arcLevel(0.4, null)).toBe(0);
    expect(arcLevel(0.4, "ok")).toBe(0.4);
    expect(arcLevel(0.15, "low")).toBe(0.15);
  });

  it("a day with nothing left has an empty arc: the spark stands at its start", () => {
    expect(arcLevel(0.4, "over")).toBe(0);
    expect(arcLevel(0, "over")).toBe(0);
  });
});

describe("the arc of the limit: the entrance (ЧЛ8)", () => {
  it("grows with the screen's entrance key on a day with something left", () => {
    expect(arcEntrance(3, "ok")).toBe(3);
    expect(arcEntrance(3, "low")).toBe(3);
    expect(arcEntrance(0, "ok")).toBe(0);
  });

  it("a day over the limit, and one with no limit, grow nothing", () => {
    expect(arcEntrance(3, "over")).toBe(0);
    expect(arcEntrance(3, null)).toBe(0);
  });
});
