import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CashCardAnswer, TodayDto } from "@hale/contracts";
import { formatDollars, hideAmountsIn, shiftDate } from "../format";
import { AmountForm } from "./AmountForm";
import { ErrorText } from "./ErrorText";
import { Glass } from "./Glass";

const { color, radius, space, touchMin, type } = tokens;

type Question = TodayDto["questions"][number];

/** What was entered on a «Снял наличными?» card: whether «Да, часть» was chosen and the amount typed. */
export type CashCardDraft = { part: boolean; text: string };

const DATE_CHOICES = [
  { label: "Через 3 дня", days: 3 },
  { label: "Через неделю", days: 7 },
  { label: "Через 2 недели", days: 14 },
];

/** The numeric part of ids like "usdc_arrived:12"; null when the id carries none. */
export function eventIdOf(id: string): number | null {
  const n = Number(id.split(":")[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

type Props = {
  question: Question;
  today: string;
  /** «Да, 2 700 $»: the expected amount arrived. */
  onConfirmUsdc: (eventId: number) => void;
  /** «Пришло другое»: ask how much came; `expectedAmount` in cents is what to fill in. */
  onUsdcOther: (eventId: number, expectedAmount: number) => void;
  onMatchUsdc: (eventId: number, transactionId: number) => void;
  onDismissUsdc: (transactionId: number) => void;
  onCashFromWallet: (transactionId: number) => void;
  /** `draft` is what was entered on the card, for the list to give back if the answer is not saved. */
  onCashCard: (transactionId: number, answer: CashCardAnswer, draft: CashCardDraft) => void;
  /** «Это оплата?» answered yes: the operation pays the payment, as in the «Оплачено» sheet. */
  onPayWith: (paymentId: number, transactionId: number) => void;
  onNotPaidBy: (paymentId: number, transactionId: number) => void;
  onSetDate: (eventId: number, date: string) => void;
  onOpenActivity: () => void;
  onLabelRecipient: (counterKey: string) => void;
  /** The last answer was not saved: the card is back and says so (ЯВ10). */
  failed?: boolean;
  /** What was entered when the last answer was not saved: the card comes back with it. */
  cashDraft?: CashCardDraft;
  /**
   * The card stands on «Сегодня» itself, in the «Для вас» feed (task СБ6), and a press on it opens the list of
   * questions. Such a card is a solid surface; its first answer is the main one and the rest are quiet; a recipient's
   * question has the one button «Ответить»; a question with no answer of its own opens the list like any press.
   * Without it the card is the one of the «Вопросы» list, as before.
   */
  onOpenList?: () => void;
  /** «Да, часть» on a card of the feed: the amount is asked in the list, not on the screen. */
  onCashPart?: () => void;
};

export function QuestionCard({
  question,
  today,
  onConfirmUsdc,
  onUsdcOther,
  onMatchUsdc,
  onDismissUsdc,
  onCashFromWallet,
  onCashCard,
  onPayWith,
  onNotPaidBy,
  onSetDate,
  onOpenActivity,
  onLabelRecipient,
  failed = false,
  cashDraft,
  onOpenList,
  onCashPart,
}: Props) {
  // On the screen every answer after the first is quiet.
  const quiet = onOpenList !== undefined;
  const eventId = eventIdOf(question.id);
  const failedLine = failed ? <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText> : null;
  // The question, and under it the line when the last answer was not saved.
  const text = (
    <View style={styles.lines}>
      <Text style={styles.text}>{hideAmountsIn(question.text)}</Text>
      {failedLine}
    </View>
  );

  if (question.kind === "usdc_arrived" && eventId !== null) {
    const expected = question.expectedAmount;
    // An older server sends no amount: then the one answer of before.
    if (expected === undefined || !(expected > 0)) {
      return (
        <Frame onOpenList={onOpenList}>
          {text}
          <Choice label="Да, пришло" onPress={() => onConfirmUsdc(eventId)} />
        </Frame>
      );
    }
    return (
      <Frame onOpenList={onOpenList}>
        {text}
        <View style={styles.choices}>
          <Choice label={`Да, ${formatDollars(expected)}`} onPress={() => onConfirmUsdc(eventId)} />
          <Choice quiet={quiet} label="Пришло другое" onPress={() => onUsdcOther(eventId, expected)} />
        </View>
      </Frame>
    );
  }
  if (question.kind === "usdc_match") {
    const transactionId = Number(question.id.split(":")[2]);
    if (eventId !== null && Number.isInteger(transactionId) && transactionId > 0) {
      return (
        <Frame onOpenList={onOpenList}>
          {text}
          <View style={styles.choices}>
            <Choice label="Да, вывод с Binance" onPress={() => onMatchUsdc(eventId, transactionId)} />
            <Choice quiet={quiet} label="Нет" onPress={() => onDismissUsdc(transactionId)} />
          </View>
        </Frame>
      );
    }
  }
  if (question.kind === "cash_source") {
    // "cash_source:<deposit>:<USDC event, 0 when there is none to match>"
    const [, txPart, eventPart] = question.id.split(":");
    const transactionId = Number(txPart);
    const usdcEvent = Number(eventPart);
    if (Number.isInteger(transactionId) && transactionId > 0) {
      return (
        <Frame onOpenList={onOpenList}>
          {text}
          <View style={styles.choices}>
            <Choice label="Из моих наличных" onPress={() => onCashFromWallet(transactionId)} />
            {Number.isInteger(usdcEvent) && usdcEvent > 0 && <Choice quiet={quiet} label="Вывод с Binance" onPress={() => onMatchUsdc(usdcEvent, transactionId)} />}
            <Choice quiet={quiet} label="Другое" onPress={() => onDismissUsdc(transactionId)} />
          </View>
        </Frame>
      );
    }
  }
  if (question.kind === "payment_paid") {
    // "payment_paid:<payment>:<operation>"
    const transactionId = Number(question.id.split(":")[2]);
    if (eventId !== null && Number.isInteger(transactionId) && transactionId > 0) {
      return (
        <Frame onOpenList={onOpenList}>
          <View style={styles.lines}>
            <Text style={styles.text}>{hideAmountsIn(question.text)}</Text>
            {question.detail ? <Text style={styles.hint}>{hideAmountsIn(question.detail)}</Text> : null}
            {failedLine}
          </View>
          <View style={styles.choices}>
            <Choice label="Да" onPress={() => onPayWith(eventId, transactionId)} />
            <Choice quiet={quiet} label="Нет" onPress={() => onNotPaidBy(eventId, transactionId)} />
          </View>
        </Frame>
      );
    }
  }
  if (question.kind === "cash_card" && eventId !== null) {
    return <CashCardQuestion text={text} failedDraft={cashDraft} onAnswer={(a, draft) => onCashCard(eventId, a, draft)} onOpenList={onOpenList} onPart={onCashPart} />;
  }
  if (question.kind === "income_date" && eventId !== null) {
    return (
      <Frame onOpenList={onOpenList}>
        {text}
        <View style={styles.choices}>
          {DATE_CHOICES.map((c, i) => (
            <Choice key={c.days} quiet={quiet && i > 0} label={c.label} onPress={() => onSetDate(eventId, shiftDate(today, c.days))} />
          ))}
        </View>
      </Frame>
    );
  }
  if (question.kind === "recipient_label") {
    const counterKey = question.id.split(":")[1];
    if (counterKey && onOpenList) {
      return (
        <Frame onOpenList={onOpenList}>
          {text}
          <View style={styles.choices}>
            <Choice label="Ответить" onPress={() => onLabelRecipient(counterKey)} />
          </View>
        </Frame>
      );
    }
    if (counterKey) {
      return (
        <Pressable accessibilityRole="button" onPress={() => onLabelRecipient(counterKey)} style={styles.whole}>
          <Glass style={styles.stack}>
            {text}
            <Text style={styles.hint}>Что это за перевод? Нажмите, чтобы ответить</Text>
          </Glass>
        </Pressable>
      );
    }
  }
  if (onOpenList) return <Frame onOpenList={onOpenList}>{text}</Frame>;
  return (
    <Pressable accessibilityRole="button" onPress={onOpenActivity} style={styles.whole}>
      <Glass>{text}</Glass>
    </Pressable>
  );
}

/** "Снял наличными?" about a transfer to the owner's card at another bank: yes, part of it (how much), no. */
function CashCardQuestion({
  text,
  failedDraft,
  onAnswer,
  onOpenList,
  onPart,
}: {
  text: ReactNode;
  /** The card starts from here when its last answer was not saved; otherwise afresh. */
  failedDraft?: CashCardDraft;
  onAnswer: (a: CashCardAnswer, draft: CashCardDraft) => void;
  /** The card stands on the screen (see `Props.onOpenList`). */
  onOpenList?: () => void;
  /** On the screen «Да, часть» asks for the amount elsewhere: the card itself never turns into the form. */
  onPart?: () => void;
}) {
  const [draft, setDraft] = useState<CashCardDraft>(failedDraft ?? { part: false, text: "" });
  const quiet = onOpenList !== undefined;
  return (
    <Frame onOpenList={onOpenList}>
      {text}
      {draft.part && !onPart ? (
        <AmountForm
          label="Сколько снято наличными"
          value={draft.text}
          onChangeText={(t) => setDraft({ part: true, text: t })}
          onSave={(amount) => onAnswer({ answer: "part", amount }, draft)}
        />
      ) : (
        <View style={styles.choices}>
          <Choice label="Да" onPress={() => onAnswer({ answer: "yes" }, draft)} />
          <Choice quiet={quiet} label="Да, часть" onPress={onPart ?? (() => setDraft({ part: true, text: draft.text }))} />
          <Choice quiet={quiet} label="Нет" onPress={() => onAnswer({ answer: "no" }, draft)} />
        </View>
      )}
    </Frame>
  );
}

/** The card's surface: the list's panel, or on the screen a solid card whose press opens the list. */
function Frame({ onOpenList, children }: { onOpenList?: () => void; children: ReactNode }) {
  if (!onOpenList) return <Glass style={styles.stack}>{children}</Glass>;
  return (
    // Not one element for VoiceOver: the answers inside are buttons of their own, and the bell opens the same list.
    <Pressable testID="for-you-card" accessible={false} onPress={onOpenList}>
      <View testID="for-you-surface" style={[styles.solid, styles.stack]}>
        {children}
      </View>
    </Pressable>
  );
}

/** An answer. `quiet`: not the main one of its card on the screen. */
function Choice({ label, onPress, quiet = false }: { label: string; onPress: () => void; quiet?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.choice, quiet && styles.choiceQuiet]}>
      <Text style={[styles.choiceText, quiet && styles.choiceQuietText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  text: { ...type.body, color: color.fg.default },
  hint: { ...type.body, color: color.fg.muted },
  lines: { gap: space.xs },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: touchMin,
    paddingHorizontal: space.lg,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
    backgroundColor: color.accent.default,
  },
  choiceText: { ...type.label, color: color.accent.fgOnAccent },
  choiceQuiet: { backgroundColor: color.surface.overlay },
  choiceQuietText: { color: color.fg.default },
  // The one place on «Сегодня» with a surface under it (task СБ6): solid, no glass.
  solid: { borderRadius: radius.card, padding: space.lg, backgroundColor: color.card.fill },
  whole: { minHeight: touchMin, justifyContent: "center" },
});
