import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CalendarDayDto } from "@hale/contracts";
import { useCalendar } from "../api/queries";
import { dayMonthLong, formatMoney, lastWeeks, monthGrid, monthSpanTitle, monthTitle, shortDate, streakLabel } from "../format";
import { RetryBlock } from "./LoadRetry";
import { Sheet } from "./Sheet";

const { color, radius, space, touchMin, type } = tokens;

/** Half the gap between days. */
const INSET = 2;
/** The dot under a day's number. */
const DOT = 5;

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

// Task А24, variant А: any day over the limit is one quiet grey mark, however far over; the calendar has no red.
const WORDS: Record<CalendarDayDto["status"], string> = {
  within: "в лимите",
  over: "больше лимита",
  far_over: "больше лимита",
  no_limit: "лимита не было",
  today: "сегодня",
};

const DOTS: Partial<Record<CalendarDayDto["status"], string>> = {
  within: color.calendar.within,
  over: color.fg.subtle,
  far_over: color.fg.subtle,
};

const LEGEND = [
  { fill: color.calendar.within, text: WORDS.within },
  { fill: color.fg.subtle, text: WORDS.over },
];

/** The full date without the year, «2 ноября», for VoiceOver. */
const dayName = (d: CalendarDayDto) => dayMonthLong(d.date);

/**
 * What was spent on the day, after the day's name: «2 ноя» on the screen, the full date for VoiceOver.
 * The day the shortage mode came on is not rated: what was spent before the new limit is not set against it.
 */
const figures = (d: CalendarDayDto, name: string) =>
  d.shortageStart
    ? `${name}: потрачено ${formatMoney(d.spent)}. В этот день изменился лимит, день без оценки.`
    : `${name}: потрачено ${formatMoney(d.spent)}${d.limit !== null && d.limit > 0 ? ` из ${formatMoney(d.limit)}` : ", лимита не было"}`;

/** How many whole weeks the calendar opens on (task Н4). */
const WEEKS = 5;

/** "2026-11" and a number of months later. */
function shiftMonth(month: string, by: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

type Props = {
  today: string;
  streak: number;
  onClose: () => void;
  /** Leads to the operations of the picked day. */
  onOpenDay: (date: string) => void;
};

/**
 * Days, each with a dot for how it went against the limit, and the current streak.
 * It opens on the last five weeks, today in the last row, so the start of a month is not a month of empty days (task Н4);
 * «‹» goes back by whole months, and «›» from the month before the current one comes back to the five weeks.
 */
export function LimitCalendar({ today, streak, onClose, onOpenDay }: Props) {
  const thisMonth = today.slice(0, 7);
  /** The whole month looked at, or null for the last five weeks. */
  const [month, setMonth] = useState<string | null>(null);
  const [picked, setPicked] = useState<CalendarDayDto | null>(null);
  const weeks = lastWeeks(today, WEEKS);
  const start = weeks[0] ?? today;
  const end = weeks[weeks.length - 1] ?? today;
  // The server gives one month at a time: the five weeks need every month from the one they start in to the current one.
  // That is two months, or three on the first days of a month (1 January: 30 November – 3 January).
  // Days after today need nothing, so a month that starts after today is not asked for.
  const firstMonth = month ?? start.slice(0, 7);
  const lastMonth = month ?? thisMonth;
  const middleMonth = shiftMonth(firstMonth, 1);
  const two = firstMonth !== lastMonth;
  const three = two && middleMonth < lastMonth;
  // Three calls always, so the hooks keep their order; the ones not needed are off.
  const first = useCalendar(firstMonth);
  const middle = useCalendar(three ? middleMonth : firstMonth, three);
  const last = useCalendar(lastMonth, two);
  const calendars = [
    { query: first, month: firstMonth },
    ...(three ? [{ query: middle, month: middleMonth }] : []),
    ...(two ? [{ query: last, month: lastMonth }] : []),
  ];
  const byDate = new Map(calendars.flatMap(({ query, month: m }) => (query.data && query.data.month === m ? query.data.days : [])).map((d) => [d.date, d]));
  const grid = month ? monthGrid(Number(month.slice(0, 4)), Number(month.slice(5, 7))) : weeks;
  const title = month ? monthTitle(Number(month.slice(0, 4)), Number(month.slice(5, 7))) : monthSpanTitle(start.slice(0, 7), end.slice(0, 7));
  const streakNow = (two ? last : first).data?.streak ?? streak;
  const failed = calendars.some(({ query }) => query.isError && !query.data);
  const back = () => {
    setPicked(null);
    setMonth(shiftMonth(month ?? thisMonth, -1));
  };
  /** From the month before the current one «›» comes back to the five weeks, not to a month. */
  const toWeeks = month !== null && shiftMonth(month, 1) >= thisMonth;
  const forward = () => {
    if (!month) return;
    setPicked(null);
    setMonth(toWeeks ? null : shiftMonth(month, 1));
  };

  return (
    <Sheet title="Календарь лимитов" subtitle={streakNow > 0 ? streakLabel(streakNow) : undefined} onClose={onClose}>
      <View style={styles.head}>
        <Arrow label="Предыдущий месяц" text="‹" onPress={back} />
        <Text style={[styles.title, styles.span]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {title}
        </Text>
        <Arrow label={toWeeks ? "Последние пять недель" : "Следующий месяц"} text="›" disabled={!month} onPress={forward} />
      </View>
      {failed ? (
        <RetryBlock main text="Не получилось загрузить месяц." onRetry={() => calendars.forEach(({ query }) => void query.refetch())} />
      ) : (
        <>
          <View style={styles.row}>
            {WEEKDAYS.map((d) => (
              <Text key={d} style={styles.weekday}>{d}</Text>
            ))}
          </View>
          <View style={styles.row}>
            {grid.map((date, i) => {
              const day = date ? byDate.get(date) : undefined;
              if (!date || !day) {
                return (
                  <View key={date ?? `blank-${i}`} style={styles.slot}>
                    {date ? <Text style={styles.future}>{Number(date.slice(8))}</Text> : null}
                    {date ? <View style={styles.dot} /> : null}
                  </View>
                );
              }
              return <Day key={date} day={day} picked={picked?.date === date} onPress={() => setPicked(day)} />;
            })}
          </View>
        </>
      )}
      {picked && (
        <View>
          <Text style={styles.detail} accessibilityLabel={figures(picked, dayName(picked))}>
            {figures(picked, shortDate(picked.date))}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Операции дня" onPress={() => onOpenDay(picked.date)} style={styles.link}>
            <Text style={styles.linkText}>Операции дня</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.legend}>
        {LEGEND.map((l) => (
          <View key={l.text} style={styles.legendItem}>
            <View testID="calendar-legend-dot" style={[styles.legendDot, { backgroundColor: l.fill }]} />
            <Text style={styles.legendText}>{l.text}</Text>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function Day({ day, picked, onPress }: { day: CalendarDayDto; picked: boolean; onPress: () => void }) {
  const dot = DOTS[day.status];
  // Grey like a day without a limit (a quiet number, no dot), but named for what it was.
  const label = `${dayName(day)}: ${day.shortageStart && day.status !== "today" ? "изменился лимит" : WORDS[day.status]}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.slot}>
      <View testID={`calendar-day-${day.date}`} style={[styles.day, day.status === "today" && styles.ringToday, picked && styles.ringPicked]}>
        <Text style={[styles.number, (day.status === "no_limit" || day.shortageStart) && day.status !== "today" && styles.numberQuiet]}>{Number(day.date.slice(8))}</Text>
        {/* The dot's place is kept on days without one, so the numbers of a row stand on one line. */}
        {dot ? <View testID={`calendar-dot-${day.date}`} style={[styles.dot, { backgroundColor: dot }]} /> : <View style={styles.dot} />}
      </View>
    </Pressable>
  );
}

function Arrow({ label, text, disabled = false, onPress }: { label: string; text: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.arrow}>
      <Text style={[styles.title, disabled && styles.off]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...type.label, color: color.fg.default },
  span: { flex: 1, textAlign: "center" },
  off: { opacity: 0.3 },
  arrow: { minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.28%", textAlign: "center", ...type.caption, color: color.fg.subtle, paddingBottom: space.xs },
  slot: { width: "14.28%", minHeight: touchMin, alignItems: "center", justifyContent: "center" },
  day: { alignSelf: "stretch", flex: 1, margin: INSET, alignItems: "center", justifyContent: "center", borderRadius: radius.md },
  ringToday: { borderWidth: 1, borderColor: color.fg.subtle },
  ringPicked: { borderWidth: 1, borderColor: color.fg.default },
  number: { ...type.body, color: color.fg.default, fontVariant: ["tabular-nums"] },
  numberQuiet: { color: color.fg.subtle },
  future: { ...type.body, color: color.fg.subtle, opacity: 0.4, fontVariant: ["tabular-nums"] },
  detail: { ...type.body, color: color.fg.default },
  link: { alignSelf: "flex-start", minHeight: touchMin, justifyContent: "center" },
  linkText: { ...type.label, color: color.accent.default },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: space.xs },
  dot: { width: DOT, height: DOT, borderRadius: radius.full },
  legendDot: { width: 10, height: 10, borderRadius: radius.full },
  legendText: { ...type.caption, color: color.fg.muted },
});
