import { describe, expect, it } from "vitest";
import { ARC, ARC_HEIGHT, ARC_MIN_SHARE, ARC_WIDTH, arcEntrance, arcFillShown, arcLevel, arcPoint, arcShare, arcTrimEnd } from "./arc";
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

  it("fits a small phone", () => {
    // 320 pt wide, `space.xl` (24) at each side.
    expect(ARC_WIDTH).toBeLessThanOrEqual(320 - 24 * 2);
    expect(ARC_WIDTH).toBe(2 * (ARC.radius + ARC.pad));
    expect(ARC_HEIGHT).toBe(190);
  });

  it("the glow's circle with its blur is inside the canvas wherever the spark stands", () => {
    // What `LimitArc` draws around the spark: a circle of `ARC.halo`, blurred by `ARC.blur`.
    const reach = ARC.halo + ARC.blur;
    expect(reach).toBe(13);
    expect(ARC.halo).toBeGreaterThan(ARC.spark);
    for (let i = 0; i <= 100; i++) {
      const p = arcPoint(i / 100);
      expect(p.x - reach).toBeGreaterThanOrEqual(0);
      expect(p.x + reach).toBeLessThanOrEqual(ARC_WIDTH);
      expect(p.y - reach).toBeGreaterThanOrEqual(0);
      expect(p.y + reach).toBeLessThanOrEqual(ARC_HEIGHT);
    }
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

describe("the arc of the limit: the trim of the filled part is never of no length", () => {
  it("nothing filled: the part is not drawn, and its trim still ends after its start", () => {
    expect(arcFillShown(0)).toBe(false);
    expect(arcTrimEnd(0)).toBe(ARC_MIN_SHARE);
    expect(arcTrimEnd(0)).toBeGreaterThan(0);
    // The first frame of every entrance.
    expect(arcFillShown(arcShare(0.72, 0))).toBe(false);
    expect(arcTrimEnd(arcShare(0.72, 0))).toBe(ARC_MIN_SHARE);
  });

  it("a share too small to see is treated as none", () => {
    expect(arcFillShown(ARC_MIN_SHARE / 2)).toBe(false);
    expect(arcTrimEnd(ARC_MIN_SHARE / 2)).toBe(ARC_MIN_SHARE);
    expect(arcFillShown(1e-12)).toBe(false);
    expect(arcTrimEnd(1e-12)).toBe(ARC_MIN_SHARE);
    // Under half a point of the arc's length.
    expect(ARC_MIN_SHARE * ARC.radius * ((ARC.sweepDeg * Math.PI) / 180)).toBeLessThan(0.5);
  });

  it("from the least share on it is drawn to where the share is", () => {
    expect(arcFillShown(ARC_MIN_SHARE)).toBe(true);
    expect(arcTrimEnd(ARC_MIN_SHARE)).toBe(ARC_MIN_SHARE);
    expect(arcFillShown(0.72)).toBe(true);
    expect(arcTrimEnd(0.72)).toBe(0.72);
  });

  it("the whole arc: the trim ends at exactly 1, never past it", () => {
    expect(arcFillShown(1)).toBe(true);
    expect(arcTrimEnd(1)).toBe(1);
    expect(arcTrimEnd(1.7)).toBe(1);
    expect(arcTrimEnd(Infinity)).toBe(1);
  });

  it("not a number, or below zero: not drawn, and the trim is still a finite length", () => {
    for (const bad of [NaN, -1, -Infinity]) {
      expect(arcFillShown(bad)).toBe(false);
      expect(arcTrimEnd(bad)).toBe(ARC_MIN_SHARE);
    }
    // The share itself never is: the level is clamped before it gets here.
    expect(arcShare(NaN, NaN)).toBe(0);
    expect(arcTrimEnd(arcShare(NaN, NaN))).toBe(ARC_MIN_SHARE);
  });

  it("every share gives a trim that is finite, above its start and not past its end", () => {
    for (const share of [0, 1e-9, ARC_MIN_SHARE, 0.25, 0.5, 0.999999, 1, 2, NaN, -3, Infinity, -Infinity]) {
      const end = arcTrimEnd(share);
      expect(Number.isFinite(end)).toBe(true);
      expect(end).toBeGreaterThan(0);
      expect(end).toBeLessThanOrEqual(1);
    }
  });

  it("a day drawn empty has no filled part at all: nothing left, no limit", () => {
    expect(arcFillShown(arcLevel(0.4, "over"))).toBe(false);
    expect(arcFillShown(arcLevel(0.4, null))).toBe(false);
    expect(arcFillShown(arcLevel(0, "low"))).toBe(false);
    expect(arcFillShown(arcLevel(0.4, "ok"))).toBe(true);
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
