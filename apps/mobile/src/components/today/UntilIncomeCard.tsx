import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { PaceDto, RunwayDto } from "@hale/contracts";
import { daysToIncomeLabel, formatMoney, readsBelowZero, shortDate } from "../../format";
import { Icon } from "../Icon";
import { paceLineText } from "../PaceSheet";
import { Runway } from "../Runway";
import { BridgePlanRow } from "./BridgePlanRow";
import { PanelFigure } from "./PanelFigure";

const { color, space, touchMin, type } = tokens;

/** Whole phrases, so they can be translated as they are: the caption beside the figure, and the line said aloud. */
const TO_INCOME = "останется к доходу, {date}";
const SHORT = "не хватит к доходу, {date}";
const TO_INCOME_LABEL = "К доходу {date} останется {sum}.";
const SHORT_LABEL = "К доходу {date} не хватит {sum}.";
/** Task ЯВ20б: the line that stands instead of the head and the chart while no income date is known. */
const NO_DATE = "Добавьте, когда обычно приходит доход, — появится, сколько останется к доходу.";

/**
 * The «До дохода» tab of «Сегодня» (tasks ЯМ1, ЧЛ5, Н1б): one figure with a short caption, then the runway chart.
 * Not a card: it stands on the screen itself, under the tab row (the file keeps its name from ЧЛ1).
 *
 * Contract:
 * - With an income date the first line is `runway.reserve`, what is left by the income at the limit, with the
 *   caption «останется к доходу, 10 дек». Below zero it is the amount that will be missing, in sand, with «не хватит к
 *   доходу, 10 дек» (future tense: it is where holding the limit leads, not the money now); only the
 *   figure is sand and nothing is red. "Below zero" is by the rounded figure: less than half a hryvnia under is «0 ₴». The count of days to the income (`daysLeft`, the server's own number the
 *   limit is spread over; left out when absent or not positive) is not written: VoiceOver is told it with the line.
 * - With no income date (task ЯВ20б, the owner's Б1) there is no figure and no chart: the server spreads the limit
 *   over 30 days and leaves the income's sum out, so a chart would go under zero for no reason. One quiet line takes
 *   their place, «Добавьте, когда обычно приходит доход, — появится, сколько останется к доходу.», in the muted text
 *   colour with a chevron; it calls `onAddIncomeDate`, and the screen opens the income's form. Once the income has a
 *   date the usual figure and chart come back by themselves with the next answer.
 * - `plan` is the confirmed plan of the shortage mode, when the screen has one: «План до дохода» stands right under
 *   the figure, so the way out is next to «не хватит».
 * - `pace` is the pace the screen decided to show (null on a calm day, and when a note already carries the same
 *   news): its sand line is a button under the figure that calls `onOpenPace`. What holding the limit gives is said
 *   by the figure above and by «Темп трат» itself, so it is not repeated here.
 * - The chart is the quiet one: nothing is written on it but the «ноль» of a shortage; a touched day still tells
 *   its note, and `onPay` gets the id of the payment pressed there.
 * - `entrance` is the screen's entrance key (task ЧЛ8), passed on to the chart, whose line draws itself.
 */
export function UntilIncomeCard({
  runway,
  pace,
  daysLeft,
  today,
  plan = null,
  onOpenPace,
  onPay,
  onAddIncomeDate,
  entrance = 0,
}: {
  runway: RunwayDto;
  pace: PaceDto | null;
  /** `state.daysLeft` of `GET /today`: 1 on the income's day. */
  daysLeft?: number;
  /** The Kyiv day the data is for, ISO. */
  today: string;
  plan?: { dailyLimit: number; onOpen: () => void } | null;
  onOpenPace: () => void;
  onPay: (id: string) => void;
  /** The line shown with no income date was pressed: the screen opens the income's form (ЯВ20б). */
  onAddIncomeDate: () => void;
  entrance?: number;
}) {
  const incomeOn = runway.incomeOn ?? null;
  // A shortage is what the figure itself would show with a minus: `formatMoney` rounds to whole hryvnias and writes
  // no minus at «0 ₴», so a reserve a few kopecks below zero is the calm «0 ₴», not a sand «0 ₴» that «не хватит».
  const short = readsBelowZero(runway.reserve);
  const sum = formatMoney(Math.abs(runway.reserve));
  const days = daysLeft !== undefined && Number.isInteger(daysLeft) && daysLeft > 0 ? daysLeft : null;
  const headLabel = days !== null ? daysToIncomeLabel(days) : "До дохода.";
  const paceLine = pace ? paceLineText(pace, today) : null;

  return (
    <View testID="until-income" style={styles.section}>
      {incomeOn !== null && (
        <PanelFigure
          amount={Math.abs(runway.reserve)}
          caption={(short ? SHORT : TO_INCOME).replace("{date}", shortDate(incomeOn))}
          sand={short}
          label={`${headLabel} ${(short ? SHORT_LABEL : TO_INCOME_LABEL).replace("{sum}", sum).replace("{date}", shortDate(incomeOn))}`}
        />
      )}
      {incomeOn === null && (
        <Pressable testID="income-date-line" accessibilityRole="button" accessibilityLabel={NO_DATE} onPress={onAddIncomeDate} style={styles.row}>
          <Text style={styles.noDate}>{NO_DATE}</Text>
          <View testID="income-date-chevron">
            <Icon name="chevron" color={color.list.chevron} size={14} />
          </View>
        </Pressable>
      )}
      {plan && <BridgePlanRow dailyLimit={plan.dailyLimit} onPress={plan.onOpen} />}
      {paceLine !== null && (
        // A hard day: the line opens «Темп трат»; the chart below keeps its own touch.
        <Pressable accessibilityRole="button" accessibilityLabel={paceLine} accessibilityHint="Открывает темп трат" onPress={onOpenPace} style={styles.row}>
          <Text style={styles.paceText}>{paceLine}</Text>
          <Icon name="chevron" color={color.list.chevron} size={14} />
        </Pressable>
      )}
      {incomeOn !== null && <Runway runway={runway} today={today} showHead={false} quiet onPay={onPay} entrance={entrance} />}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  row: { minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: space.md },
  paceText: { ...type.body, color: color.limit.low, flex: 1 },
  noDate: { ...type.body, color: color.fg.muted, flex: 1 },
});
