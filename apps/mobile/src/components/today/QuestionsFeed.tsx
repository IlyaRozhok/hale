import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { TodayDto } from "@hale/contracts";
import { QuestionCard } from "../QuestionCard";
import { RecipientLabelSheet } from "../RecipientLabelSheet";
import { UsdcArrivedSheet } from "../UsdcArrivedSheet";
import { type QuestionAnswers, recipientName } from "./useQuestionAnswers";

const { color, radius, space, type } = tokens;

/** No more cards than this stand on the screen at once; the rest wait their turn, and the bell counts them all. */
const AT_ONCE = 3;

/**
 * «Для вас» on «Сегодня» (task СБ6): the open questions as cards on the screen itself, each answered in one touch.
 *
 * Contract:
 * - `questions` is `openQuestions(data, answered)`, in the server's order; the first three are drawn and the header
 *   counts them all. With none, the line «На сегодня всё» stands in the feed's place, with no header.
 * - `answers` is the screen's `useQuestionAnswers`, shared with the «Вопросы» list: a one-touch answer hides its card
 *   while the call runs, and a card whose answer was not saved comes back and says so (ЯВ10).
 * - A press on a card itself calls `onOpenList()`. «Да, часть» calls `onOpenList(id)`: the list opens with that
 *   card's amount form, since a field on the screen itself would stand under the keyboard.
 * - «Пришло другое» and «Ответить» open their own sheets from here; `onHide(id, true)` takes the card away once
 *   such a sheet has saved its answer.
 * - The cards are the only surfaces on «Сегодня»: solid, no glass.
 */
export function QuestionsFeed({
  questions,
  today,
  answers,
  onHide,
  onOpenList,
}: {
  questions: TodayDto["questions"];
  /** The Kyiv day the data is for, ISO. */
  today: string;
  answers: QuestionAnswers;
  onHide: (id: string, on: boolean) => void;
  onOpenList: (cashPartOf?: string) => void;
}) {
  const [labeling, setLabeling] = useState<{ id: string; counterKey: string; name: string } | null>(null);
  const [arriving, setArriving] = useState<{ id: string; eventId: number; expectedAmount: number } | null>(null);

  if (questions.length === 0) return <Text style={styles.empty}>На сегодня всё</Text>;

  return (
    <View testID="for-you" style={styles.feed}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          Для вас
        </Text>
        <View testID="for-you-count" style={styles.count}>
          <Text style={styles.countText}>{questions.length}</Text>
        </View>
      </View>
      {questions.slice(0, AT_ONCE).map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          today={today}
          failed={answers.failed.has(q.id)}
          cashDraft={answers.drafts[q.id]}
          {...answers.handlers(q)}
          onOpenList={() => onOpenList()}
          onCashPart={() => onOpenList(q.id)}
          onOpenActivity={() => onOpenList()}
          onLabelRecipient={(counterKey) => setLabeling({ id: q.id, counterKey, name: recipientName(q) })}
          onUsdcOther={(eventId, expectedAmount) => setArriving({ id: q.id, eventId, expectedAmount })}
        />
      ))}
      {labeling && (
        <RecipientLabelSheet counterKey={labeling.counterKey} name={labeling.name} onClose={() => setLabeling(null)} onLabeled={() => onHide(labeling.id, true)} />
      )}
      {arriving && (
        <UsdcArrivedSheet eventId={arriving.eventId} expectedAmount={arriving.expectedAmount} onClose={() => setArriving(null)} onSaved={() => onHide(arriving.id, true)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  feed: { gap: space.sm, marginTop: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.xs },
  title: { ...type.body, fontWeight: "600", color: color.fg.strong },
  count: { paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.full, backgroundColor: color.accent.signalSoft },
  countText: { ...type.caption, fontWeight: "600", color: color.accent.signal },
  empty: { ...type.body, color: color.fg.muted, marginTop: space.md },
});
