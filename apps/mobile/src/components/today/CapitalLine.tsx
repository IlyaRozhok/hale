import { useMemo } from "react";
import { Canvas, Circle, DashPathEffect, Group, Line, LinearGradient, Path, Skia, vec } from "@shopify/react-native-skia";
import { tokens } from "@hale/tokens";
import type { CapitalChart } from "../../capitalChart";

const { color } = tokens;

type Props = {
  chart: CapitalChart;
  width: number;
  height: number;
  /** Room left and right of the first and last point, so today's dot is not cut at an edge. */
  edge: number;
};

/**
 * The capital's line (task К3): solid over the past with a soft fill fading down, a thin upright at today with a
 * sage dot on it, then dashes to the income. Nothing here is sand or red: the chart shows movement, it does not judge.
 */
export function CapitalLine({ chart, width, height, edge }: Props) {
  const { past, future, today } = chart;
  const paths = useMemo(() => {
    const draw = (points: readonly { x: number; y: number }[]) => {
      const b = Skia.PathBuilder.Make();
      points.forEach((p, i) => (i === 0 ? b.moveTo(p.x, p.y) : b.lineTo(p.x, p.y)));
      return b;
    };
    return {
      solid: past.length > 1 ? draw(past).build() : null,
      area: past.length > 1 ? draw(past).lineTo(past[past.length - 1]!.x, height).lineTo(past[0]!.x, height).close().build() : null,
      dashed: future.length > 1 ? draw(future).build() : null,
    };
  }, [past, future, height]);
  if (!today) return null;

  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      <Group transform={[{ translateX: edge }]}>
        {paths.area && (
          <Path path={paths.area}>
            <LinearGradient start={vec(0, 0)} end={vec(0, height)} colors={[color.runway.fill, color.runway.fade]} />
          </Path>
        )}
        {paths.solid && <Path path={paths.solid} style="stroke" strokeWidth={1.5} strokeCap="round" strokeJoin="round" color={color.runway.line} />}
        {paths.dashed && (
          <Path path={paths.dashed} style="stroke" strokeWidth={1.5} strokeCap="round" strokeJoin="round" color={color.data.forecast}>
            <DashPathEffect intervals={[5, 4]} />
          </Path>
        )}
        <Line p1={vec(today.x, 0)} p2={vec(today.x, height)} color={color.runway.zero} strokeWidth={1} />
        <Circle cx={today.x} cy={today.y} r={4} color={color.accent.signal} />
      </Group>
    </Canvas>
  );
}
