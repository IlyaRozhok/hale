import { useMemo } from "react";
import { Canvas, Circle, Group, Line, LinearGradient, Path, Skia, vec } from "@shopify/react-native-skia";
import { tokens } from "@hale/tokens";
import type { CapitalChart } from "../../capitalChart";

const { color } = tokens;

type Props = {
  chart: CapitalChart;
  width: number;
  height: number;
  /** Room left and right of the first and last day, so their dots are not cut. */
  edge: number;
  /** The touched day, or null. */
  selected: number | null;
};

/**
 * The line of «Обзор» (task К3): quiet horizontal lines of the scale, a silver line over a soft fill fading down,
 * and a sage dot on the last day. A stretch that is an estimate (restored days, К2) is thinner and dimmer than the
 * server's own days. A touched day gets a thin upright and a dot. Nothing here is sand or red: the chart shows
 * movement, it does not judge.
 */
export function CapitalLine({ chart, width, height, edge, selected }: Props) {
  const { xs, ys, runs, grid } = chart;
  const paths = useMemo(() => {
    const draw = (points: readonly { x: number; y: number }[]) => {
      const b = Skia.PathBuilder.Make();
      points.forEach((p, i) => (i === 0 ? b.moveTo(p.x, p.y) : b.lineTo(p.x, p.y)));
      return b;
    };
    const all = xs.map((x, i) => ({ x, y: ys[i]! }));
    return {
      area: all.length > 1 ? draw(all).lineTo(all[all.length - 1]!.x, height).lineTo(all[0]!.x, height).close().build() : null,
      runs: runs.map((run) => ({ restored: run.restored, path: draw(run.points).build() })),
    };
  }, [xs, ys, runs, height]);

  const inner = width - edge * 2;
  const last = xs.length - 1;
  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      <Group transform={[{ translateX: edge }]}>
        {grid.map((y) => (
          <Line key={y} p1={vec(-edge, y)} p2={vec(inner + edge, y)} color={color.data.grid} strokeWidth={1} />
        ))}
        {paths.area && (
          <Path path={paths.area}>
            <LinearGradient start={vec(0, 0)} end={vec(0, height)} colors={[color.runway.fill, color.runway.fade]} />
          </Path>
        )}
        {paths.runs.map((run, i) => (
          <Path
            key={i}
            path={run.path}
            style="stroke"
            strokeWidth={run.restored ? 1 : 2}
            strokeCap="round"
            strokeJoin="round"
            color={run.restored ? color.data.target : color.accent.default}
          />
        ))}
        {selected !== null && xs[selected] !== undefined && <Line p1={vec(xs[selected]!, 0)} p2={vec(xs[selected]!, height)} color={color.runway.zero} strokeWidth={1} />}
        {last >= 0 && (
          <>
            <Circle cx={xs[last]!} cy={ys[last]!} r={9} color={color.accent.signalSoft} />
            <Circle cx={xs[last]!} cy={ys[last]!} r={4} color={color.accent.signal} />
          </>
        )}
        {selected !== null && selected !== last && xs[selected] !== undefined && <Circle cx={xs[selected]!} cy={ys[selected]!} r={4.5} color={color.accent.signal} />}
      </Group>
    </Canvas>
  );
}
