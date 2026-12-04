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
  /** The spark at the end of the filled part. */
  spark: 4,
  /** Its glow: a blurred circle of this radius, blurred by this much. */
  halo: 7,
  blur: 6,
  /** Room around the ring in its canvas: the glow's circle and its blur fit in it at every point of the arc. */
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
 * The shortest filled part that is drawn at all, as a share of the arc (under half a point of its length).
 *
 * The filled part is the track's path trimmed from its start to the filled share. A trim of no length (0 to 0) is
 * never asked of Skia: nobody has seen what the native side does with it, and it would be asked the moment the
 * screen opens. Below this share the filled part is not shown and its trim is held at this share.
 */
export const ARC_MIN_SHARE = 0.001;

/** Whether a filled part of this share is drawn. Anything that is not a share above the least one is not. */
export function arcFillShown(share: number): boolean {
  "worklet";
  return share >= ARC_MIN_SHARE;
}

/**
 * Where the trim of the filled part ends, for Skia: always a finite number from `ARC_MIN_SHARE` to 1, so it is never
 * where the trim starts (0), whatever the share — zero, below zero, above one or not a number.
 */
export function arcTrimEnd(share: number): number {
  "worklet";
  if (!(share >= ARC_MIN_SHARE)) return ARC_MIN_SHARE;
  return share >= 1 ? 1 : share;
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
