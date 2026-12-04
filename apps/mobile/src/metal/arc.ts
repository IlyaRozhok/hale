// The geometry of the limit's arc (task Н1а). Pure, no native imports: runs in node tests and, via the 'worklet'
// directives, on the Reanimated UI thread. The section and its skeleton read the box from here.

import type { LimitState } from "../limitState";
import { clampLevel, growLevel } from "./level";

/**
 * The arc: an open ring, open downwards. Angles are Skia's — degrees clockwise from three o'clock — so it starts at
 * the lower left, goes over the top and ends at the lower right.
 */
export const ARC = {
  radius: 120,
  /** How thick the line is. */
  stroke: 3,
  /** The spark at the end of the filled part, and how far its glow reaches beyond it. */
  spark: 4,
  glow: 9,
  /** Room around the ring in its canvas, so the spark's glow is not clipped. */
  pad: 14,
  startDeg: 160,
  sweepDeg: 220,
} as const;

const RAD = Math.PI / 180;

/** The canvas: the ring with its room at the sides, cut under its two ends. */
export const ARC_WIDTH = 2 * (ARC.radius + ARC.pad);
export const ARC_HEIGHT = Math.ceil(ARC.pad + ARC.radius + ARC.radius * Math.sin((ARC.startDeg + ARC.sweepDeg) * RAD) + ARC.pad);

/** The point of the arc at `share` of its length (0 — the start, 1 — the end), in the canvas. */
export function arcPoint(share: number): { x: number; y: number } {
  "worklet";
  const angle = (ARC.startDeg + ARC.sweepDeg * share) * RAD;
  return { x: ARC.pad + ARC.radius + ARC.radius * Math.cos(angle), y: ARC.pad + ARC.radius + ARC.radius * Math.sin(angle) };
}

/** The share of the arc that is filled: the level, times how far its entrance has grown (`growLevel`). */
export function arcShare(level: number, grownSeconds: number): number {
  "worklet";
  return clampLevel(level) * growLevel(grownSeconds);
}

/**
 * The level the arc is drawn for. With no limit (`state` null) and on a day with nothing left it is empty: such a day
 * says so with the spark at the arc's start, and with nothing else.
 */
export function arcLevel(level: number, state: LimitState | null): number {
  return state === null || state === "over" ? 0 : level;
}

/** The entrance key the arc plays: a day over the limit grows nothing, and neither does a day with no limit. */
export function arcEntrance(entrance: number, state: LimitState | null): number {
  return state === null || state === "over" ? 0 : entrance;
}
