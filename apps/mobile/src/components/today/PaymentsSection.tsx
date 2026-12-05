import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { RunwayDto, TodayDto } from "@hale/contracts";
import { ENTRANCE } from "../../entrance";
import { formatMoney, shortDate } from "../../format";
import { paymentsSection, type PaymentRow } from "../../paymentsSection";
import { Appear } from "../Entrance";
import { Icon } from "../Icon";
import { PanelFigure } from "./PanelFigure";

const { color, space, touchMin, type } = tokens;

/** A whole phrase, so it can be translated as it is. */
const CAPTION = "до дохода";

/**
 * The «Платежи» tab of «Сегодня» (tasks ЧЛ6, Н1б): one figure — the sum of the unpaid payments before the income —
 * and up to three nearest of them as rows. Not a card: it stands on the screen itself, under the tab row.
 *
 * Contract:
 * - `paymentsSection` decides everything that is said: which payments (the runway's, so no taxes), their order, the
 *   sum and the count, the due words. Without a runway, an income date or payments nothing is drawn.
 * - A row is one line: the day it is due («4 дек»), the name, the amount. The due words stand under the name only
 *   where they are sand — today, tomorrow and a payment that waits; «через N дня» is not written (VoiceOver is
 *   still told it). Nothing here is red.
 * - A row is a button that calls `onPay` with the payment's id when `upcoming` lists the payment and `onPay` is
 *   given; otherwise it is plain text.
 * - With more than three payments the last row is «Ещё N · ₴сумма»; with `onOpenPlan` it is a button that calls it.
 * - `entrance` is the screen's entrance key (task ЧЛ8; 0 or absent — no motion): with a new one the rows fade in one
 *   after another, «Ещё N» last. They are buttons, with their names for VoiceOver, from the first frame.
 */
export function PaymentsSection({
  runway,
  upcoming,
  today,
  onPay,
  onOpenPlan,
  entrance = 0,
}: {
  runway: RunwayDto | null | undefined;
  upcoming: TodayDto["upcoming"];
  /** The Kyiv day the data is for, ISO. */
  today: string;
  onPay?: (id: string) => void;
  onOpenPlan?: () => void;
  entrance?: number;
}) {
  const section = paymentsSection(runway, upcoming, today);
  if (!section) return null;
  const appear = (i: number) => ({ play: entrance, ms: ENTRANCE.rowMs, delay: i * ENTRANCE.rowStepMs });
  return (
    <View testID="payments-section" style={styles.section}>
      <PanelFigure amount={section.total} caption={CAPTION} label={`Платежи, ${section.caption}`} header />
      <View>
        {section.rows.map((row, i) => (
          <Appear key={row.id} testID={`payment-appear-${row.id}`} {...appear(i)}>
            <Row row={row} divided={i > 0} onPay={row.payable ? onPay : undefined} />
          </Appear>
        ))}
        {section.more && (
          <Appear testID="payment-appear-more" {...appear(section.rows.length)}>
            {onOpenPlan ? (
              <Pressable accessibilityRole="button" accessibilityLabel={section.more.text} accessibilityHint="Открывает «Впереди»" onPress={onOpenPlan} style={[styles.row, styles.divided]}>
                <Text style={styles.more}>{section.more.text}</Text>
                <Icon name="chevron" color={color.list.chevron} size={14} />
              </Pressable>
            ) : (
              <View style={[styles.row, styles.divided]}>
                <Text style={styles.more}>{section.more.text}</Text>
              </View>
            )}
          </Appear>
        )}
      </View>
    </View>
  );
}

function Row({ row, divided, onPay }: { row: PaymentRow; divided: boolean; onPay?: (id: string) => void }) {
  const amount = formatMoney(row.amount);
  const label = `${row.name}, ${row.due}, ${amount}`;
  const body = (
    <>
      <Text style={styles.date}>{shortDate(row.dueOn)}</Text>
      <View style={styles.text}>
        <Text style={styles.name} numberOfLines={1}>
          {row.name}
        </Text>
        {row.soon && <Text style={styles.soon}>{row.due}</Text>}
      </View>
      {/* The amount never gives way and is never cut: only the name shrinks. */}
      <Text style={styles.amount}>{amount}</Text>
    </>
  );
  const style = [styles.row, divided && styles.divided];
  return onPay ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: отметить оплату`} onPress={() => onPay(row.id)} style={style}>
      {body}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={label} style={style}>
      {body}
    </View>
  );
}

/** Wide enough for «28 окт» at 13 pt, so the names start on one line; at a larger system text size it grows. */
const DATE_WIDTH = 48;

const styles = StyleSheet.create({
  section: { gap: space.xs },
  row: { minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge },
  date: { ...type.label, fontSize: 13, fontWeight: "400", color: color.fg.subtle, fontVariant: ["tabular-nums"], minWidth: DATE_WIDTH },
  text: { flex: 1 },
  name: { ...type.label, fontSize: 15, fontWeight: "400", color: color.fg.default },
  soon: { ...type.caption, color: color.limit.low },
  amount: { ...type.label, fontSize: 15, fontWeight: "400", color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
  more: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"], flex: 1 },
});
