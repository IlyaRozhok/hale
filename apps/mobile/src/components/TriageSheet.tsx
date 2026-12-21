import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { TransactionDto } from "@hale/contracts";
import { useAllTransactions, useCategoryList, useEditTransaction, useFrequentCategories, usePatchCashOperation, useSimilarCount } from "../api/queries";
import type { TransactionsFilter } from "../api/client";
import { categoryIconOf } from "../categoryIcon";
import { alwaysCountText, categoryChoices, categoryName, triageText, triageTitle } from "../labels";
import { hasSimilarAhead, isUncategorized, nextPlace } from "../triage";
import { CategoryChip } from "./CategoryChip";
import { CategoryFormSheet } from "./CategoryFormSheet";
import { ErrorText } from "./ErrorText";
import { Icon } from "./Icon";
import { RetryBlock } from "./LoadRetry";
import { PrimaryButton } from "./PrimaryButton";
import { Sheet } from "./Sheet";
import { AlwaysAsk, facts, FrequentChips, operationTitle } from "./TxEditSheet";

const { color, radius, space, touchMin, type } = tokens;

type Props = {
  /** The operations with no category as they were counted in the row that opened this: the queue, fixed from here on. */
  rows: TransactionDto[];
  /** What they were asked for with, so what is left at the server can be asked for again. */
  filter: TransactionsFilter;
  /** `rows` were being asked for again at the tap: some may be sorted already, so the queue waits for the answer. */
  refreshing: boolean;
  onClose: () => void;
};

/**
 * Sorts the operations with no category one by one (task Н2, variant А). Opened only by the person's tap. A category
 * saves the operation at once and brings the next; «Пропустить» leaves it as it is, for the next time. «Всегда так
 * для …?» is asked only while another one like it is still ahead; after «Да, всегда» the queue leaves out what the
 * server really changed, by its fresh list, never by a guess.
 *
 * The queue is the list the sheet opened with (the fresh one, if it was loading at the tap; the known one, if that
 * fails), and a place in it only moves forward: lists loading again after each
 * change neither reshuffle it nor take the operation on the screen away.
 */
export function TriageSheet({ rows, filter, refreshing, onClose }: Props) {
  const left = useAllTransactions(filter);
  // Null while it waits; once set it never changes.
  const [fixed, setFixed] = useState<TransactionDto[] | null>(refreshing ? null : rows);
  if (fixed === null && left.isFetchedAfterMount) setFixed(left.isError || !left.data ? rows : left.data);
  const queue = fixed ?? rows;
  const list = useCategoryList();
  // The same chips in the same places for the whole sorting, whatever loads meanwhile.
  const known = useFrequentCategories(false);
  const [frequent] = useState(known);
  const edit = useEditTransaction();
  const always = useEditTransaction();
  // A wallet row is changed only in the cash wallet (Б22). The category alone: the server keeps its sum, day and note.
  const cash = usePatchCashOperation();
  // The place on the screen; null while the next one, from `from` on, is being chosen.
  const [at, setAt] = useState<number | null>(0);
  const [from, setFrom] = useState(0);
  // «Да, всегда» changed more than the row on the screen: the next is chosen only from a list loaded since.
  const [unsure, setUnsure] = useState(false);
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  // The category the row on the screen has been saved with, and whether the question about the similar ones is out.
  const [chosen, setChosen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = edit.isPending || always.isPending || cash.isPending;
  // A second tap before the buttons have been drawn disabled.
  const sending = useRef(false);

  const stuck = at === null && unsure && (left.isError || !left.data);
  if (at === null && !stuck) {
    setAt(nextPlace(queue, from, left.data));
    setUnsure(false);
  }

  const row = at === null ? undefined : queue[at];
  const similar = useSimilarCount(row?.id ?? 0, undefined, row !== undefined && asking);

  const next = () => {
    if (at === null) return;
    setFrom(at + 1);
    setAt(null);
    setChosen(null);
    setAsking(false);
    setShowAll(false);
    setFailed(false);
  };
  const skip = () => {
    if (!row || sending.current) return;
    // Already saved, only the question left unanswered: not skipped.
    if (chosen === null) setSkipped((s) => new Set(s).add(row.id));
    next();
  };
  /** One request at a time; a refusal keeps the operation on the screen and says so. */
  const sent = (onSuccess: () => void) => {
    sending.current = true;
    setFailed(false);
    return {
      onSuccess,
      onError: () => setFailed(true),
      onSettled: () => {
        sending.current = false;
      },
    };
  };
  const pick = (category: string) => {
    if (!row || at === null || sending.current || category === chosen) return;
    if (row.manual) {
      cash.mutate({ id: row.id, patch: { category } }, sent(next));
      return;
    }
    const ask = hasSimilarAhead(queue, at, left.data);
    edit.mutate(
      { id: row.id, patch: { category, applyToSimilar: false } },
      sent(() => {
        if (!ask) return next();
        setChosen(category);
        setAsking(true);
        setShowAll(false);
      }),
    );
  };
  const yes = () => {
    if (!row || chosen === null || sending.current) return;
    always.mutate(
      { id: row.id, patch: { category: chosen, applyToSimilar: true } },
      sent(() => {
        setUnsure(true);
        next();
      }),
    );
  };

  if (fixed === null) {
    return (
      <Sheet title="Разбор" onClose={onClose}>
        <ActivityIndicator color={color.fg.muted} />
      </Sheet>
    );
  }

  if (at !== null && !row) {
    // One skipped and then sorted by a later «Да, всегда» is not left over.
    const open = left.data && !left.isError ? left.data.some((t) => skipped.has(t.id)) : skipped.size > 0;
    return (
      <Sheet title="Разбор" onClose={onClose} footer={<PrimaryButton label="Готово" onPress={onClose} />}>
        <View style={styles.end}>
          <Text style={styles.endTitle}>{open ? "Разбор закончен" : "Всё разобрано"}</Text>
          <Text style={styles.endText}>{open ? "Пропущенные операции остались «Без категории». К ним можно вернуться в любой момент." : "Категории уже в «Итогах»."}</Text>
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet
      title={at === null ? "Разбор" : triageTitle(at + 1, queue.length)}
      subtitle="Можно закрыть в любой момент — разобранное сохранено."
      onClose={onClose}
      busy={busy}
    >
      {row === undefined ? (
        <RetryBlock text="Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз." busy={left.isFetching} onRetry={() => void left.refetch()} />
      ) : (
        <>
          <View testID="triage-operation" style={styles.operation}>
            <Text style={styles.name}>{operationTitle(row)}</Text>
            <Text style={styles.facts}>{facts(row)}</Text>
          </View>
          {showAll ? (
            <View style={styles.chips}>
              {categoryChoices(list)
                // «Без категории» sorts nothing; a refund is no cash purchase (as in the cash operation's window).
                .filter((c) => !isUncategorized(c.key) && !(row.manual && c.key === "refund"))
                .map((c) => (
                  <CategoryChip key={c.key} label={c.name} icon={categoryIconOf(c.key, list)} selected={chosen === c.key} disabled={busy} onPress={() => pick(c.key)} />
                ))}
              {list && <CategoryChip label="Новая" icon="plus" disabled={busy} onPress={() => setCreating(true)} />}
            </View>
          ) : (
            <FrequentChips
              // One chosen out of «Все» stays in sight next to the question about it.
              keys={chosen !== null && !frequent.includes(chosen) ? [...frequent, chosen] : frequent}
              list={list}
              selected={chosen}
              disabled={busy}
              onPick={pick}
              onAll={() => setShowAll(true)}
            />
          )}
          {asking && chosen !== null && (
            <AlwaysAsk
              name={row.counterName ?? row.description}
              // What «Да, всегда» does, by the server's count: it reaches those that have a category already too.
              more={similar.data !== undefined ? alwaysCountText(similar.data, categoryName(chosen, list)) : null}
              disabled={busy}
              onYes={yes}
              onOnly={() => {
                if (!sending.current) next();
              }}
            />
          )}
          {failed && <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText>}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Пропустить"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={skip}
            style={[styles.skip, busy && styles.off]}
          >
            <Text style={styles.skipText}>Пропустить</Text>
          </Pressable>
        </>
      )}
      {creating && <CategoryFormSheet onClose={() => setCreating(false)} onCreated={(c) => pick(c.key)} />}
    </Sheet>
  );
}

/** «Разобрать 12 операций»: the way into the sorting, a quiet line with no badge. Nothing to sort: no line. */
export function TriageRow({ count, onPress }: { count: number; onPress: () => void }) {
  if (count === 0) return null;
  return (
    <Pressable testID="triage-row" accessibilityRole="button" accessibilityLabel={triageText(count)} onPress={onPress} style={styles.entry}>
      <Text style={styles.entryText}>{triageText(count)}</Text>
      <Icon name="chevron" color={color.list.chevron} size={16} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  operation: { gap: space.xs, padding: space.lg, borderRadius: radius.lg, backgroundColor: color.card.fill },
  name: { ...type.label, color: color.fg.default },
  facts: { ...type.body, color: color.fg.muted, fontVariant: ["tabular-nums"] },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  skip: { minHeight: touchMin, alignItems: "center", justifyContent: "center" },
  skipText: { ...type.label, color: color.fg.muted },
  off: { opacity: 0.6 },
  end: { alignItems: "center", gap: space.sm, paddingVertical: space.xl * 2 },
  endTitle: { ...type.title, color: color.fg.default, textAlign: "center" },
  endText: { ...type.body, color: color.fg.muted, textAlign: "center" },
  entry: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  entryText: { ...type.body, color: color.accent.default, flexShrink: 1 },
});
