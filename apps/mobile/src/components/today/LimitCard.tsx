import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { DailyStateDto } from "@hale/contracts";
import { LimitArc } from "../../metal";
import { ARC, ARC_HEIGHT, ARC_WIDTH } from "../../metal/arc";
import { limitState } from "../../limitState";
import { AMOUNT_SPACE, formatMoney, moneyParts, streakLabel } from "../../format";
import { useCountUp } from "../../useEntrance";
import { LAYOUT } from "../layout";

const { color, space, type } = tokens;

/** An overspent day: there is a limit and more than it is spent. */
export const isOverLimit = (state: DailyStateDto): boolean => state.dailyLimit > 0 && state.leftToday < 0;

const HEADING = "Сегодня можно";
const noLimitNoteOf = (state: DailyStateDto): string => (state.mode === "bridge" ? "Лимит появится, когда вы подтвердите план." : "До следующего дохода свободных денег нет.");

/**
 * The day's limit in one sentence, as the section is read aloud: what is left and of how much, tomorrow's limit once
 * nothing is left, the new limit on the day the shortage mode came on, or why there is no limit. The capital screen
 * writes the same sentence as a row (`LimitRow`).
 */
export function limitLabel(state: DailyStateDto): string {
  const hasLimit = state.dailyLimit > 0;
  const over = isOverLimit(state);
  const shownLeft = over ? -state.leftToday : Math.max(0, state.leftToday);
  const nextLimit = state.shortageStart?.nextLimit;
  const nextLimitNote = nextLimit !== undefined ? `Новый лимит ${formatMoney(nextLimit)} действует с завтра` : null;
  if (hasLimit && nextLimitNote) return `${HEADING} ${formatMoney(over ? 0 : shownLeft)}. ${nextLimitNote}`;
  if (hasLimit && state.leftToday <= 0) return `${HEADING} ${formatMoney(0)}, завтра снова ${formatMoney(state.dailyLimit)}`;
  if (hasLimit) return `${HEADING} ${formatMoney(shownLeft)}, из ${formatMoney(state.dailyLimit)} на день`;
  return `${HEADING} ${formatMoney(shownLeft)}. ${noLimitNoteOf(state)}`;
}

/** What a touch on the limit does, for VoiceOver (task ЯМ7): the way to the calendar names the streak when there is one. */
export const limitHint = (opensParts: boolean, streak: number): string =>
  opensParts ? PARTS_HINT : streak > 0 ? `Открывает календарь. ${streakLabel(streak)}` : "Открывает календарь";

/** A whole phrase, so it can be translated as it is. */
const SPENT = "Потрачено {sum}";

/** What was spent on a day with no limit, as the section and the row say it under their note; null with a limit or nothing spent. */
export function spentWithoutLimit(state: DailyStateDto): string | null {
  const spent = state.dailyLimit > 0 ? 0 : Math.max(0, state.dailyLimit - state.leftToday);
  return spent > 0 ? SPENT.replace("{sum}", formatMoney(spent)) : null;
}

/**
 * The limit section of «Сегодня» (task Н1а, the sum in the arc): «Сегодня можно» and the amount left stand centred
 * inside a thin arc, which shows the share of the day's limit that is left. It is not a card: it stands on the screen
 * itself, with no glass and no fill (the file keeps its name from ЧЛ1).
 *
 * Contract: everything is derived from `state`; the section holds no state of its own. The whole arc with what is in
 * it is one button, for the hand and for VoiceOver, named with the amount. It calls `onOpenParts` («Как посчитано»,
 * task ЧЛ4) when the screen gives it and there is a limit — the screen gives it only when there is something to
 * explain the figure with — and `onOpenCalendar` otherwise, so the calendar stays reachable with an older server.
 * With «Как посчитано» the calendar opens from that sheet's last row.
 * Its states:
 * - a limit and money left — nothing under the amount: the arc says how much of the day is left;
 * - nothing left or overspent — «0 ₴», an empty arc and only «завтра снова ₴L» (tasks Я2, ЯМ1);
 * - the day the shortage mode came on (`state.shortageStart`) — «Новый лимит ₴Y действует с завтра» under the amount;
 * - no limit — the arc's track alone, and under the arc a note why, with «Потрачено ₴X» when something was spent.
 * `streak` only extends the accessibility hint of the way to the calendar.
 * `entrance` is the screen's entrance key (task ЧЛ8; 0 or absent — no motion): with a new one the figure counts up to
 * its amount and the arc grows to its length. The amount itself is laid out and read aloud from the first frame —
 * the counting figure is drawn over it — so nothing moves around it and VoiceOver never hears a figure on the way.
 * «0 ₴» has nothing to count, and a day over the limit grows nothing.
 */
export function LimitCard({
  state,
  streak,
  onOpenCalendar,
  onOpenParts,
  entrance = 0,
}: {
  state: DailyStateDto;
  streak: number;
  onOpenCalendar: () => void;
  onOpenParts?: () => void;
  entrance?: number;
}) {
  const level = state.leftToday > 0 ? Math.min(1, Math.max(0, state.level)) : 0;
  const hasLimit = state.dailyLimit > 0;
  const over = isOverLimit(state);
  const spentNote = spentWithoutLimit(state);
  const shownLeft = over ? -state.leftToday : Math.max(0, state.leftToday);
  // Owner's choice: an overspent day looks like any day; only the arc's spark turns red.
  const heading = HEADING;
  // The day the shortage mode came on, while it still runs on the limit it began with: what is already spent
  // is not set against the new one. Once the day's limit is the new one the server names none for tomorrow.
  const nextLimit = state.shortageStart?.nextLimit;
  const nextLimitNote = nextLimit !== undefined ? `Новый лимит ${formatMoney(nextLimit)} действует с завтра` : null;
  const noLimitNote = noLimitNoteOf(state);
  // Tasks Я2, ЯМ1: once nothing is left the line says only tomorrow's limit (the owner's mockup). Task Н1а: while
  // something is left there is no line at all; what was spent is in «Как посчитано» and in the calendar.
  const under = !hasLimit ? null : nextLimitNote ?? (state.leftToday <= 0 ? `завтра снова ${formatMoney(state.dailyLimit)}` : null);

  // Never below zero here, so it always starts with the sign: the sign is drawn half the size and quiet.
  const left = over ? 0 : shownLeft;
  const openParts = hasLimit ? onOpenParts : undefined;
  // Task ЯМ7: what the touch does; on the way to the calendar, then the streak when there is one.
  const hint = limitHint(openParts !== undefined, streak);

  return (
    <View testID="limit-section" style={styles.section}>
      {/* One button: the handler changes with the data, the button stays, so the count inside is never started again. */}
      <Pressable testID="limit-dial" accessibilityRole="button" accessibilityLabel={limitLabel(state)} accessibilityHint={hint} onPress={openParts ?? onOpenCalendar} style={styles.dial}>
        <View testID="limit-arc" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.arc}>
          {/* With no limit the day has no state: the track alone, no spark. */}
          <LimitArc level={level} state={hasLimit ? limitState(state) : null} entrance={entrance} />
        </View>
        <View style={styles.inside}>
          <Text style={styles.eyebrow}>{heading}</Text>
          <Amount left={left} entrance={entrance} />
          {under !== null && <Text style={[styles.subtle, styles.under]}>{under}</Text>}
        </View>
        {!hasLimit && (
          <View style={styles.notes}>
            <Text style={styles.note}>{noLimitNote}</Text>
            {spentNote !== null && <Text style={styles.subtle}>{spentNote}</Text>}
          </View>
        )}
      </Pressable>
    </View>
  );
}

/**
 * The figure of the section. While it counts (task ЧЛ8), the amount keeps its place with clear ink and the count is
 * drawn over it, hidden from VoiceOver.
 *
 * Its own component (task ЧЛ8а): the count sets state on every frame for 0.9 s, and only these texts are drawn again
 * then — not the section with its arc.
 *
 * One line, never wider than the arc has room for: a long amount is drawn smaller (task Н1а).
 */
function Amount({ left, entrance }: { left: number; entrance: number }) {
  const counted = useCountUp(left, entrance);
  const figure = moneyParts(left);
  const counting = counted === null ? null : moneyParts(counted);
  return (
    <View style={styles.figure}>
      <Text style={[styles.amount, counting !== null && styles.clear]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={FIGURE_MIN_SCALE}>
        {figure.number}
        <Text style={[styles.sign, counting !== null && styles.clear]}>
          {AMOUNT_SPACE}
          {figure.sign}
        </Text>
      </Text>
      {counting !== null && (
        <Text
          testID="limit-count"
          style={[styles.amount, styles.count]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={FIGURE_MIN_SCALE}
        >
          {counting.number}
          <Text style={styles.sign}>
            {AMOUNT_SPACE}
            {counting.sign}
          </Text>
        </Text>
      )}
    </View>
  );
}

/** A whole phrase, so it can be translated as it is. */
const PARTS_HINT = "Открывает расчёт лимита";

/** One section to the next; the screen already puts `space.md` between its rows. */
const SECTION_GAP = 26;
const ROW_GAP = space.md;
/**
 * Inside the arc. The heading starts this far under the arc's top, so the figure stands a little above the ring's
 * centre, as on the mockup; `TodaySkeleton` repeats these.
 */
const ARC_TO_HEADING = 42;
/** The widest the figure and the line under it may be: the arc's chord at their height, with air at both sides. */
const FIGURE_WIDTH = 208;
const UNDER_WIDTH = 200;
const FIGURE_MIN_SCALE = 0.5;

const styles = StyleSheet.create({
  section: { marginTop: SECTION_GAP - ROW_GAP, marginBottom: SECTION_GAP - ROW_GAP, alignItems: "center" },
  // As large as the arc's canvas; taller only when the texts need it (a large system font, the notes with no limit).
  dial: { width: ARC_WIDTH, minHeight: ARC_HEIGHT, alignItems: "center" },
  arc: { position: "absolute", top: 0, left: 0 },
  inside: { minHeight: ARC_HEIGHT, paddingTop: ARC.pad + ARC_TO_HEADING, alignItems: "center" },
  eyebrow: { ...type.body, color: color.fg.muted, minHeight: LAYOUT.eyebrow + 4, textAlign: "center" },
  figure: { marginTop: space.xs, maxWidth: FIGURE_WIDTH },
  amount: { ...type.hero, color: color.fg.default, fontVariant: ["tabular-nums"], textAlign: "center", maxWidth: FIGURE_WIDTH },
  // After the figure, on its baseline (task Ф1). The space before it is in its own half size: that is the gap.
  sign: { fontSize: type.hero.fontSize / 2, color: color.fg.subtle },
  clear: { color: "transparent" },
  count: { position: "absolute", left: 0, right: 0, top: 0 },
  under: { marginTop: 2, maxWidth: UNDER_WIDTH, textAlign: "center" },
  notes: { marginTop: space.sm, gap: 2, alignItems: "center" },
  note: { ...type.body, color: color.fg.muted, textAlign: "center" },
  subtle: { ...type.caption, color: color.fg.subtle },
});
