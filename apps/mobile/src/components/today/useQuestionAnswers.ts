import { useState } from "react";
import type { CashCardAnswer, TodayDto } from "@hale/contracts";
import {
  useAnswerCashCard,
  useConfirmIncome,
  useDepositFromWallet,
  useDismissPaymentMatch,
  useDismissUsdcMatch,
  useMatchUsdc,
  usePayWith,
  useSetIncomeDate,
} from "../../api/queries";
import type { CashCardDraft } from "../QuestionCard";

type Question = TodayDto["questions"][number];

/** The one-tap answers of a question's card, each bound to its call. */
export type QuestionAnswerHandlers = {
  onConfirmUsdc: (eventId: number) => void;
  onMatchUsdc: (eventId: number, transactionId: number) => void;
  onDismissUsdc: (transactionId: number) => void;
  onCashFromWallet: (transactionId: number) => void;
  onCashCard: (transactionId: number, answer: CashCardAnswer, draft: CashCardDraft) => void;
  onPayWith: (paymentId: number, transactionId: number) => void;
  onNotPaidBy: (paymentId: number, transactionId: number) => void;
  onSetDate: (eventId: number, date: string) => void;
};

export type QuestionAnswers = {
  /** The questions whose last answer was not saved: their cards say so (ЯВ10). */
  failed: ReadonlySet<string>;
  /** What was entered on a «Снял наличными?» card whose answer was not saved. */
  drafts: Readonly<Record<string, CashCardDraft>>;
  handlers: (question: Question) => QuestionAnswerHandlers;
};

/** The person a recipient question is about: the server's `subject`, or from the text of an older answer. */
export function recipientName(question: Question): string {
  return question.subject ?? question.text.replace(/^Кто это:\s*/, "").replace(/\?$/, "");
}

/**
 * The calls that answer the questions of «Сегодня», for the «Для вас» feed and the «Вопросы» sheet alike (task СБ6).
 *
 * Contract:
 * - The screen calls this once and hands the result to both places, so the calls live as long as the screen does (an
 *   answer still running when the list was closed ends as before) and a card that comes back after a failed answer
 *   says so in both.
 * - `questions` is `openQuestions(data, answered)`. `onHide(id, true)` hides a question when its answer starts,
 *   `onHide(id, false)` brings it back when the call failed. A card that comes back says the answer was not saved and
 *   shows what was entered on it (ЯВ10); a saved answer forgets both.
 * - `onLastAnswered` is called when the answer to the last open question was saved.
 */
export function useQuestionAnswers({
  questions,
  onHide,
  onLastAnswered,
}: {
  questions: TodayDto["questions"];
  onHide: (id: string, on: boolean) => void;
  onLastAnswered: () => void;
}): QuestionAnswers {
  const confirmIncome = useConfirmIncome();
  const setIncomeDate = useSetIncomeDate();
  const matchUsdc = useMatchUsdc();
  const dismissUsdc = useDismissUsdcMatch();
  const fromWallet = useDepositFromWallet();
  const cashCard = useAnswerCashCard();
  const payWith = usePayWith();
  const notPaidBy = useDismissPaymentMatch();
  // Kept here, not in the cards: a card is unmounted while its answer runs and must come back as it was left.
  // Only an answer that was not saved leaves a draft here; a card that was never answered starts afresh.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [drafts, setDrafts] = useState<Readonly<Record<string, CashCardDraft>>>({});

  const answer = (id: string, run: () => Promise<unknown>, draft?: CashCardDraft) => {
    const last = questions.length <= 1;
    onHide(id, true);
    run().then(
      () => {
        setFailed((prev) => without(prev, id));
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        if (last) onLastAnswered();
      },
      () => {
        setFailed((prev) => new Set(prev).add(id));
        if (draft) setDrafts((prev) => ({ ...prev, [id]: draft }));
        onHide(id, false);
      },
    );
  };

  const handlers = (q: Question): QuestionAnswerHandlers => ({
    onConfirmUsdc: (eventId) => answer(q.id, () => confirmIncome.mutateAsync({ eventId })),
    onMatchUsdc: (eventId, transactionId) => answer(q.id, () => matchUsdc.mutateAsync({ eventId, transactionId })),
    onDismissUsdc: (transactionId) => answer(q.id, () => dismissUsdc.mutateAsync(transactionId)),
    onCashFromWallet: (transactionId) => answer(q.id, () => fromWallet.mutateAsync(transactionId)),
    onCashCard: (transactionId, reply, draft) => answer(q.id, () => cashCard.mutateAsync({ id: transactionId, answer: reply }), draft),
    onPayWith: (paymentId, transactionId) => answer(q.id, () => payWith.mutateAsync({ paymentId, transactionIds: [transactionId] })),
    onNotPaidBy: (paymentId, transactionId) => answer(q.id, () => notPaidBy.mutateAsync({ paymentId, transactionId })),
    onSetDate: (eventId, date) => answer(q.id, () => setIncomeDate.mutateAsync({ eventId, date })),
  });

  return { failed, drafts, handlers };
}

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}
