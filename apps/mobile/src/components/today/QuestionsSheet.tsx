import { useEffect, useState } from "react";
import type { TodayDto } from "@hale/contracts";
import { type CashCardDraft, QuestionCard, eventIdOf } from "../QuestionCard";
import { RecipientLabelSheet } from "../RecipientLabelSheet";
import { Sheet } from "../Sheet";
import { UsdcArrivedSheet } from "../UsdcArrivedSheet";
import { type QuestionAnswers, recipientName } from "./useQuestionAnswers";

/** A «Снял наличными?» card that starts with its amount form open and nothing typed. */
const PART_OPEN: CashCardDraft = { part: true, text: "" };

/** The questions still waiting: a date question with no income event cannot be answered; an older cached answer may still hold one. */
export function openQuestions(data: TodayDto, answered: ReadonlySet<string>): TodayDto["questions"] {
  return data.questions.filter((q) => !answered.has(q.id) && !(q.kind === "income_date" && eventIdOf(q.id) === null));
}

/**
 * The «Вопросы» sheet of «Сегодня»: every open question, each answered on its card.
 *
 * Contract:
 * - The screen says with `open` whether the list is shown. The calls that answer live in the screen
 *   (`useQuestionAnswers`), shared with the «Для вас» feed: `answers` is that hook's result.
 * - `questions` is `openQuestions(data, answered)`: the screen owns the set of answers hidden while their call runs,
 *   because the bell and the feed count the same list. `onHide(id, true)` hides a question answered in one of the
 *   sheets inside the list.
 * - `cashPart` is the id of a «Снял наличными?» question whose amount form is open from the start: its «Да, часть»
 *   was pressed on the screen's card. Null when the list was opened any other way.
 * - `onClose` closes the list; `onLastAnswered` is called when the last card was answered and must close the list
 *   only if it is still the one open (a late answer must not close another sheet).
 * - `onOpenActivity` is called after the list closed itself, for a card that sends to the operations.
 * - The recipient and arrival sheets live inside the list and are dropped whenever it is not open.
 */
export function QuestionsSheet({
  open,
  questions,
  today,
  answers,
  cashPart = null,
  onHide,
  onClose,
  onLastAnswered,
  onOpenActivity,
}: {
  open: boolean;
  questions: TodayDto["questions"];
  /** The Kyiv day the data is for, ISO. */
  today: string;
  answers: QuestionAnswers;
  cashPart?: string | null;
  onHide: (id: string, on: boolean) => void;
  onClose: () => void;
  onLastAnswered: () => void;
  onOpenActivity: () => void;
}) {
  const [labeling, setLabeling] = useState<{ id: string; counterKey: string; name: string } | null>(null);
  const [arriving, setArriving] = useState<{ id: string; eventId: number; expectedAmount: number } | null>(null);
  // The recipient and arrival sheets live inside the list: when it closes, however it closes, they are dropped too,
  // so the list never reopens on top of an old, already answered question.
  useEffect(() => {
    if (!open) {
      setLabeling(null);
      setArriving(null);
    }
  }, [open]);

  if (!open) return null;

  return (
    <Sheet title="Вопросы" onClose={onClose}>
      {questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          today={today}
          failed={answers.failed.has(q.id)}
          cashDraft={answers.drafts[q.id] ?? (q.id === cashPart ? PART_OPEN : undefined)}
          {...answers.handlers(q)}
          onOpenActivity={() => {
            onClose();
            onOpenActivity();
          }}
          onLabelRecipient={(counterKey) => setLabeling({ id: q.id, counterKey, name: recipientName(q) })}
          onUsdcOther={(eventId, expectedAmount) => setArriving({ id: q.id, eventId, expectedAmount })}
        />
      ))}
      {/* Inside the list's modal: iOS presents it on top, and closing it returns to the list. */}
      {labeling && (
        <RecipientLabelSheet
          counterKey={labeling.counterKey}
          name={labeling.name}
          onClose={() => setLabeling(null)}
          onLabeled={() => {
            // Called once the label is saved: the last card closes the list too, as a one-tap answer does (Я9).
            if (questions.length <= 1) onLastAnswered();
            onHide(labeling.id, true);
          }}
        />
      )}
      {arriving && (
        <UsdcArrivedSheet
          eventId={arriving.eventId}
          expectedAmount={arriving.expectedAmount}
          onClose={() => setArriving(null)}
          onSaved={() => {
            // The same ending as a one-tap answer: the last card closes the list too.
            if (questions.length <= 1) onLastAnswered();
            onHide(arriving.id, true);
          }}
        />
      )}
    </Sheet>
  );
}
