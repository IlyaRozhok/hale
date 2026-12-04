import { useMemo } from "react";
import { BlurMask, Canvas, Circle, Group, Path, Skia, rect, type SkPath } from "@shopify/react-native-skia";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";
import { tokens } from "@hale/tokens";
import type { LimitState } from "../limitState";
import { ARC, ARC_HEIGHT, ARC_WIDTH, arcEntrance, arcFillShown, arcLevel, arcPoint, arcShare, arcTrimEnd } from "./arc";
import { useMetalClock } from "./useMetalClock";
import { useAppActive, useReduceMotion } from "./useMetalActive";

const { color } = tokens;
/** One slow breath of the spark's glow, in seconds. */
const BREATH = 3.5;

const SPARK_COLOR: Record<LimitState, string> = { ok: color.limit.ok, low: color.limit.low, over: color.limit.over };

type Props = {
  /** Share of the daily limit left, 0..1. */
  level: number;
  /** How the day stands, for the spark's colour; null with no limit — then only the quiet track is drawn. */
  state: LimitState | null;
  /** The screen's entrance key (task ЧЛ8): with a new one above zero the arc grows to its length once. */
  entrance?: number;
};

/**
 * The limit as a thin arc around the amount (task Н1а; it took the place of the strip): a quiet track, open downwards,
 * with a silver part as long as the share of the day's limit that is left and a small spark at its end — green while
 * plenty is left, sand when little. Once nothing is left the arc is empty and the spark stands at its start, red;
 * nothing else is red. Only the spark glows, and it breathes slowly; still in the background and under reduce-motion.
 *
 * Its box is fixed (`ARC_WIDTH` × `ARC_HEIGHT` in `arc.ts`), so the section lays out before anything is drawn.
 *
 * With an entrance key the silver part grows from nothing to its length over a second, the spark at its end, and then
 * stands. A day over the limit grows nothing (`arcEntrance`).
 *
 * The silver part is the track's path trimmed to the filled share. With nothing to fill (a day with nothing left) it
 * is not rendered at all; while it grows from nothing it is hidden and its trim is held at a least share
 * (`arcTrimEnd`), so Skia is never asked for a trim of no length.
 */
export function LimitArc({ level, state, entrance = 0 }: Props) {
  const reduced = useReduceMotion();
  const active = useAppActive();
  const drawnLevel = arcLevel(level, state);
  const { time, shown, grown } = useMetalClock(drawnLevel, active && !reduced && state !== null, reduced, arcEntrance(entrance, state));
  const track = useMemo(
    () => Skia.PathBuilder.Make().addArc(rect(ARC.pad, ARC.pad, ARC.radius * 2, ARC.radius * 2), ARC.startDeg, ARC.sweepDeg).build(),
    [],
  );
  return (
    <Canvas style={{ width: ARC_WIDTH, height: ARC_HEIGHT }} pointerEvents="none">
      <Path path={track} style="stroke" strokeWidth={ARC.stroke} strokeCap="round" color={color.data.track} />
      {state !== null && <Filled track={track} filled={arcFillShown(drawnLevel)} spark={SPARK_COLOR[state]} time={time} level={shown} grown={grown} />}
    </Canvas>
  );
}

function Filled({
  track,
  filled,
  spark,
  time,
  level,
  grown,
}: {
  track: SkPath;
  /** The level the arc is drawn for is above nothing: there is a silver part to draw. */
  filled: boolean;
  spark: string;
  time: SharedValue<number>;
  level: SharedValue<number>;
  grown: SharedValue<number>;
}) {
  const share = useDerivedValue(() => arcShare(level.value, grown.value));
  const end = useDerivedValue(() => arcTrimEnd(share.value));
  const fillOpacity = useDerivedValue(() => (arcFillShown(share.value) ? 1 : 0));
  const tipX = useDerivedValue(() => arcPoint(share.value).x);
  const tipY = useDerivedValue(() => arcPoint(share.value).y);
  const glow = useDerivedValue(() => 0.45 + 0.25 * Math.sin((time.value * 2 * Math.PI) / BREATH));
  return (
    <Group>
      {filled && <Path path={track} style="stroke" strokeWidth={ARC.stroke} strokeCap="round" color={color.limit.strip} start={0} end={end} opacity={fillOpacity} />}
      <Group opacity={glow}>
        <Circle cx={tipX} cy={tipY} r={ARC.halo} color={spark}>
          <BlurMask blur={ARC.blur} style="normal" />
        </Circle>
      </Group>
      <Circle cx={tipX} cy={tipY} r={ARC.spark} color={spark} />
    </Group>
  );
}
