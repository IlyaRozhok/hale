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
}: Props) {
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
        <Glass style={styles.stack}>
          {text}
          <Choice label="Да, пришло" onPress={() => onConfirmUsdc(eventId)} />
        </Glass>
      );
    }
    return (
      <Glass style={styles.stack}>
        {text}
        <View style={styles.choices}>
          <Choice label={`Да, ${formatDollars(expected)}`} onPress={() => onConfirmUsdc(eventId)} />
          <Choice label="Пришло другое" onPress={() => onUsdcOther(eventId, expected)} />
        </View>
      </Glass>
    );
  }
  if (question.kind === "usdc_match") {
    const transactionId = Number(question.id.split(":")[2]);
    if (eventId !== null && Number.isInteger(transactionId) && transactionId > 0) {
      return (
        <Glass style={styles.stack}>
          {text}
          <View style={styles.choices}>
            <Choice label="Да, вывод с Binance" onPress={() => onMatchUsdc(eventId, transactionId)} />
            <Choice label="Нет" onPress={() => onDismissUsdc(transactionId)} />
          </View>
        </Glass>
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
        <Glass style={styles.stack}>
          {text}
          <View style={styles.choices}>
            <Choice label="Из моих наличных" onPress={() => onCashFromWallet(transactionId)} />
            {Number.isInteger(usdcEvent) && usdcEvent > 0 && <Choice label="Вывод с Binance" onPress={() => onMatchUsdc(usdcEvent, transactionId)} />}
            <Choice label="Другое" onPress={() => onDismissUsdc(transactionId)} />
          </View>
        </Glass>
      );
    }
  }
  if (question.kind === "payment_paid") {
    // "payment_paid:<payment>:<operation>"
    const transactionId = Number(question.id.split(":")[2]);
    if (eventId !== null && Number.isInteger(transactionId) && transactionId > 0) {
      return (
        <Glass style={styles.stack}>
          <View style={styles.lines}>
            <Text style={styles.text}>{hideAmountsIn(question.text)}</Text>
            {question.detail ? <Text style={styles.hint}>{hideAmountsIn(question.detail)}</Text> : null}
            {failedLine}
          </View>
          <View style={styles.choices}>
            <Choice label="Да" onPress={() => onPayWith(eventId, transactionId)} />
            <Choice label="Нет" onPress={() => onNotPaidBy(eventId, transactionId)} />
          </View>
        </Glass>
      );
    }
  }
  if (question.kind === "cash_card" && eventId !== null) {
    return <CashCardQuestion text={text} failedDraft={cashDraft} onAnswer={(a, draft) => onCashCard(eventId, a, draft)} />;
  }
  if (question.kind === "income_date" && eventId !== null) {
    return (
      <Glass style={styles.stack}>
        {text}
        <View style={styles.choices}>
          {DATE_CHOICES.map((c) => (
            <Choice key={c.days} label={c.label} onPress={() => onSetDate(eventId, shiftDate(today, c.days))} />
          ))}
        </View>
      </Glass>
    );
  }
  if (question.kind === "recipient_label") {
    const counterKey = question.id.split(":")[1];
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
}: {
  text: ReactNode;
  /** The card starts from here when its last answer was not saved; otherwise afresh. */
  failedDraft?: CashCardDraft;
  onAnswer: (a: CashCardAnswer, draft: CashCardDraft) => void;
}) {
  const [draft, setDraft] = useState<CashCardDraft>(failedDraft ?? { part: false, text: "" });
  return (
    <Glass style={styles.stack}>
      {text}
      {draft.part ? (
        <AmountForm
          label="Сколько снято наличными"
          value={draft.text}
          onChangeText={(t) => setDraft({ part: true, text: t })}
          onSave={(amount) => onAnswer({ answer: "part", amount }, draft)}
        />
      ) : (
        <View style={styles.choices}>
          <Choice label="Да" onPress={() => onAnswer({ answer: "yes" }, draft)} />
          <Choice label="Да, часть" onPress={() => setDraft({ part: true, text: draft.text })} />
          <Choice label="Нет" onPress={() => onAnswer({ answer: "no" }, draft)} />
        </View>
      )}
    </Glass>
  );
}

function Choice({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.choice}>
      <Text style={styles.choiceText}>{label}</Text>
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
  whole: { minHeight: touchMin, justifyContent: "center" },
});
