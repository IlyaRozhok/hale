import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { TransactionDto } from "@hale/contracts";
import { amountTone, cardTransferTitle, formatDollars, formatOriginal, formatRate, formatSignedMoney, formatSignedOriginal } from "../format";
import { exchangeGiven, exchangeReceivedLine, exchangeTitle } from "../exchange";
import { categoryName, type CategoryList, typeLabel } from "../labels";
import { categoryIcon } from "../categoryIcon";
import { Icon } from "./Icon";

const { color, radius, space, touchMin, type } = tokens;

type Props = {
  tx: TransactionDto;
  onPress: () => void;
  first: boolean;
  last: boolean;
  /** Under «Траты»: a row the limit does not count gets a quiet note. An older server says nothing, so nothing is shown. */
  markOutsideLimit?: boolean;
  /** The server's categories (В5) for the name and the badge; without them the built-in ones. */
  categories?: CategoryList;
};

// One accent: money in is green, everything else plain.
const TONES = { expense: color.money.neutral, income: color.accent.signal, neutral: color.money.neutral };
const ICON = 22;

/** A whole phrase, so it can be translated as it is: «1 400 $ · курс 46,74 ₴». */
const EXCHANGE = "{usdc} · курс {rate}";

/** One operation: hryvnias first, the original currency noted. No money is calculated here. */
export function TxRow({ tx, onPress, first, last, markOutsideLimit = false, categories }: Props) {
  const foreign = tx.currency !== "UAH";
  const main = tx.amountUah !== null ? formatSignedMoney(tx.amountUah) : formatSignedOriginal(tx.amount, tx.currency);
  const title = tx.counterName ?? cardTransferTitle(tx.description, tx.amount) ?? tx.description;
  // USDC exchanged for cash (task Б22): the dollars and the rate under the title, «между своими счетами» under the amount.
  const exchange = tx.exchange ? EXCHANGE.replace("{usdc}", formatDollars(tx.exchange.usdc)).replace("{rate}", formatRate(tx.exchange.rate)) : null;
  // ЯВ4: cash entered by hand as «Поступление» in «+» is stored as person_in; the list names it as the menu does. A
  // bank row of that type stays «От человека» (the vocabulary, ЯВ18а).
  const received = tx.manual && tx.type === "person_in";
  const kind =
    exchange ??
    tx.paymentName ??
    (tx.type === "spend" ? categoryName(tx.category, categories) : received ? "Поступление" : typeLabel(tx.type));
  const tone = amountTone(tx.type, tx.amount);
  const icon = categoryIcon(tx, categories);
  const outside = markOutsideLimit && tx.inLimit === false;
  // An exchanged transfer (task О1, the mockup of 5 December 2026): «Обмен · Solana» with the person under it, the
  // amount given without a minus — the money did not leave — and what came under it. An older server sends no field.
  const swapped = tx.exchangeTo ?? null;
  const heading = swapped ? exchangeTitle(swapped) : title;
  const under = swapped ? title : kind;
  const figure = swapped ? exchangeGiven(tx) : main;
  const came = swapped ? exchangeReceivedLine(swapped) : null;
  // Under a given amount written in hryvnias the foreign original is the same amount again, without the minus.
  const original = !foreign
    ? null
    : tx.amountUah === null
      ? "курс неизвестен"
      : formatOriginal(swapped ? Math.abs(tx.amount) : tx.amount, tx.currency);
  // Still processed by the bank (ЯМ2): no caption on the row, only a quieter amount; the card says what it means.
  // VoiceOver hears it, so the row's label is everything it shows and «в обработке» after it. An older server
  // without the field: not held.
  const held = tx.hold === true;
  const label = held
    ? [heading, under, outside ? "не тратит лимит" : null, tx.needsLabel ? "Есть вопрос" : null, figure, original, came, exchange ? "между своими счетами" : null, "в обработке"]
        .filter((part) => part !== null)
        .join(", ")
    : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.row, first && styles.first, last && styles.last]}
    >
      <View testID={`tx-icon-${icon}`} style={styles.icon}>
        <Icon name={icon} color={tone === "income" ? color.accent.signal : color.list.icon} size={18} />
      </View>
      <View testID="tx-line" style={[styles.line, !first && styles.divided]}>
        <View style={styles.left}>
          <Text style={styles.title} numberOfLines={1}>
            {heading}
          </Text>
          <Text style={styles.note}>{under}</Text>
          {outside ? <Text style={styles.outside}>не тратит лимит</Text> : null}
          {tx.needsLabel ? <Text style={styles.ask}>Есть вопрос</Text> : null}
        </View>
        <View style={styles.right}>
          <Text style={[styles.amount, { color: held ? color.fg.muted : TONES[tone] }]}>{figure}</Text>
          {original !== null ? <Text style={styles.note}>{original}</Text> : null}
          {came !== null ? <Text style={styles.came}>{came}</Text> : null}
          {exchange ? <Text style={styles.note}>между своими счетами</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

// A day's operations are one solid card (no glass on a list); the hairline between them starts at the text.
const styles = StyleSheet.create({
  row: {
    minHeight: touchMin,
    flexDirection: "row",
    alignItems: "stretch",
    gap: space.md,
    paddingLeft: space.lg,
    backgroundColor: color.card.fill,
  },
  first: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, paddingTop: space.xs },
  last: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card, paddingBottom: space.xs },
  icon: { width: ICON, alignItems: "center", justifyContent: "center" },
  line: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, paddingRight: space.lg },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge },
  left: { flex: 1 },
  right: { alignItems: "flex-end" },
  title: { ...type.body, color: color.fg.default },
  amount: { ...type.body, fontVariant: ["tabular-nums"] },
  note: { ...type.caption, color: color.list.secondary, fontVariant: ["tabular-nums"] },
  // What came for an exchange: money in, so the one accent, as an income's amount.
  came: { ...type.caption, color: color.accent.signal, fontVariant: ["tabular-nums"] },
  outside: { ...type.caption, color: color.fg.muted },
  ask: { ...type.label, color: color.fg.default },
});
