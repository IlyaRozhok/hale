import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CashAnswerDto, CashDepositAnswerName, TransactionDto, TransactionPatch } from "@hale/contracts";
import { useCategoryList, useChangeDepositAnswer, useEditTransaction, useFrequentCategories, useSetCardCash, useSimilarCount } from "../api/queries";
import { categoryIconOf } from "../categoryIcon";
import { cardTransferTitle, formatMoney, formatSignedMoney, formatSignedOriginal, kyivDateTime } from "../format";
import { AmountForm } from "./AmountForm";
import { accountLabel, alwaysCountText, answerText, categoryChoices, categoryName, type CategoryList, limitFact, typeChips, typeLabel, usualWantText } from "../labels";
import { isUncategorized } from "../triage";
import { canExchange, exchangeCardLine } from "../exchange";
import { CategoryFormSheet, WantSwitch } from "./CategoryFormSheet";
import { ExchangeSheet } from "./ExchangeSheet";
import { ErrorText } from "./ErrorText";
import { ActionRow } from "./ActionRow";
import { Chip } from "./Chip";
import { CategoryChip } from "./CategoryChip";
import { Icon, type IconName } from "./Icon";
import { Sheet } from "./Sheet";

const { color, radius, space, touchMin, type } = tokens;

type Props = {
  tx: TransactionDto;
  onClose: () => void;
  /** Present when the row is a transfer to someone. */
  onAnswer?: () => void;
  /** The row as it is after each change saved here, for whoever keeps the one the sheet was opened with. */
  onSaved?: (row: TransactionDto) => void;
};

/** Which operation this is: the figure its list row shows, when it happened by the Kyiv clock and on which account. */
export function facts(tx: TransactionDto): string {
  const amount = tx.amountUah !== null ? formatSignedMoney(tx.amountUah) : formatSignedOriginal(tx.amount, tx.currency);
  return [amount, kyivDateTime(tx.occurredAt), accountLabel(tx.accountKind)].filter((part) => part !== null).join(" · ");
}

/** The operation's name in a heading: a masked card number reads as words (Я3). */
export const operationTitle = (tx: TransactionDto): string => tx.counterName ?? cardTransferTitle(tx.description, tx.amount) ?? tx.description;

/** How much of a spend came from the credit limit: a reference line, not a warning. Null when none. */
function creditText(tx: TransactionDto): string | null {
  if (tx.creditPart == null) return null;
  // Compared in whole hryvnias, as formatMoney shows them: never "0 ₴ — …", never "161 ₴ — …" under −161 ₴.
  const part = Math.round(tx.creditPart / 100);
  if (part <= 0) return null;
  return part >= Math.round(Math.abs(tx.amount) / 100) ? "Оплачено из кредитного лимита" : `${formatMoney(tx.creditPart)} — из кредитного лимита`;
}

type Change = Pick<TransactionPatch, "type" | "category">;

/**
 * The operation on top with its facts first (ЯМ3): whether the bank still processes it and whether the day's limit
 * counts it. Then its category — the chosen one alone, the whole list behind «Изменить» — and its type, folded into
 * one row «Ещё: тип операции»; each is changed with one tap for this operation alone. One with no category yet has the
 * five frequent ones at once instead, the whole list behind «Все» (Н2). After a change a quiet card
 * asks «Всегда так для …?» (task В5): «Да, всегда» sends the same change for the similar ones, exactly what the
 * «Применить к похожим» switch did; no answer leaves only this operation changed. The rare types wait behind "Ещё".
 * A purchase in a category with a side has «Эта покупка» (task В6): «нужное» or «для себя» for it alone, saved at
 * once in a request of its own, with no question about the similar ones.
 */
export function TxEditSheet({ tx, onClose, onAnswer, onSaved }: Props) {
  const edit = useEditTransaction();
  const always = useEditTransaction();
  const side = useEditTransaction();
  // Held here, not in their blocks: a new type can take a block away, and what it was saving must not go with it.
  const cash = useSetCardCash();
  const source = useChangeDepositAnswer();
  const list = useCategoryList();
  // The sheet opens with a snapshot of the row; what was saved shows here at once.
  const [row, setRow] = useState(tx);
  const saved = (next: TransactionDto) => {
    setRow(next);
    onSaved?.(next);
  };
  const [asked, setAsked] = useState<Change | null>(null);
  const [allTypes, setAllTypes] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  // Chosen once, when the card opens: nothing that loads later moves a chip under the finger (Н2).
  const known = useFrequentCategories(false);
  const [frequent] = useState(known);
  // The whole category list, opened by «Изменить», or by «Все» for a row with no category yet.
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const [failed, setFailed] = useState(false);
  const count = useSimilarCount(tx.id, asked?.type, asked !== null);
  const busy = edit.isPending || always.isPending || side.isPending || cash.isPending || source.isPending;

  // A rule needs a type: an operation without one is only ever changed alone.
  const ask = (change: Change, type: TransactionDto["type"]) => setAsked(type ? change : null);

  const save = (change: Change) => {
    setFailed(false);
    setAsked(null);
    edit.mutate(
      // This operation alone, as the switch turned off did.
      { id: tx.id, patch: { ...change, applyToSimilar: false } },
      {
        onSuccess: (result) => {
          saved(result.transaction);
          setChoosing(false);
          ask(change, result.transaction.type);
        },
        onError: () => setFailed(true),
      },
    );
  };
  // The category it already has: nothing to save, but the owner may want it for the similar ones.
  const pickCategory = (key: string) => {
    if (row.category !== key) return save({ category: key });
    setChoosing(false);
    ask({ category: key }, row.type);
  };
  // The server undoes the answer to «Откуда наличные» with any new type (Б21), so that is asked first (ЯВ7): a
  // system question, as before a delete, but nothing here is painted as a danger. «Оставить» saves nothing.
  const pickType = (type: NonNullable<TransactionDto["type"]>) => {
    if (row.type === type) return ask({ type }, row.type);
    if (row.cashAnswer == null) return save({ type });
    Alert.alert("Сменить тип?", "Ответ «Откуда наличные» будет снят.", [
      { text: "Оставить", style: "cancel" },
      { text: "Сменить", onPress: () => save({ type }) },
    ]);
  };

  // The side of its category, from the server's list; none for a system one or from an older server.
  const categoryWant = list?.find((c) => c.key === row.category)?.want;
  // A wallet row is changed only in the cash wallet, and the server refuses it here. A category change keeps the own
  // choice on the server: the row it sends back says which side the purchase is on now.
  const sided = row.type === "spend" && row.accountKind !== "cash" && typeof categoryWant === "boolean" && typeof row.want === "boolean";
  const pickWant = (want: boolean) => {
    if (!sided || want === row.want) return;
    setFailed(false);
    side.mutate(
      // The category's own side gives the purchase back to it.
      { id: tx.id, patch: { want: want === categoryWant ? null : want } },
      { onSuccess: (result) => saved(result.transaction), onError: () => setFailed(true) },
    );
  };

  const yes = () => {
    if (!asked) return;
    setFailed(false);
    always.mutate({ id: tx.id, patch: { ...asked, applyToSimilar: true } }, { onSuccess: onClose, onError: () => setFailed(true) });
  };

  const named = tx.counterName ?? tx.description;
  // The note and the rule question keep the bank's name, not the heading's words (Я3).
  const title = operationTitle(tx);
  const types = typeChips(row.amount, row.type);
  const credit = creditText(tx);
  const askedName = asked === null ? "" : asked.type !== undefined ? typeLabel(asked.type) : categoryName(asked.category ?? null, list);
  const more = asked !== null && count.data !== undefined ? alwaysCountText(count.data, askedName) : null;
  // The saved row: a new type can move it in or out of the limit, and the server's answer says which.
  const limit = limitFact(row);
  // What came for an exchange is held nowhere: the account was deleted since, or the cash came before the wallet started.
  const uncounted =
    row.exchangeTo == null || row.exchangeTo.counted
      ? null
      : row.exchangeTo.target === "cash"
        ? "Наличные не выросли: перевод был до начала их учёта."
        : "Этот счёт удалён: пришедшее нигде не учтено.";

  return (
    <Sheet title={title} subtitle={facts(tx)} onClose={onClose}>
      {/* The list only quiets a held amount (ЯМ2); here it is said what that means. An older server sends neither
          field: no fact lines. */}
      {tx.hold === true && <Fact icon="circle" text="В обработке у банка — сумма может немного измениться" />}
      {limit !== null && <Fact icon={limit.icon} text={limit.text} />}
      {tx.description !== "" && tx.description !== named && <Text style={styles.note}>{tx.description}</Text>}
      {credit !== null && <Text style={styles.note}>{credit}</Text>}
      {/* Like the chips, it waits for a change being saved: leaving the sheet then would miss the row it makes. */}
      {onAnswer && <ActionRow label={`Что это за перевод: ${answerText(row.recipientLabel)}`} disabled={busy} onPress={onAnswer} />}
      {/* «Обмен» (task О1): this one transfer was an exchange. The same row says what it is now and leads to changing
          or undoing it. Not offered by an older server or for a row the server would refuse (canExchange). */}
      {canExchange(row) && (
        <ActionRow label={row.exchangeTo ? exchangeCardLine(row.exchangeTo) : "Отметить как обмен"} disabled={busy} onPress={() => setExchanging(true)} />
      )}
      {uncounted !== null && <Text style={styles.note}>{uncounted}</Text>}
      {row.cashOut !== null && <CardCash row={row} cashOut={row.cashOut} set={cash} busy={busy} onSaved={saved} />}
      {row.cashAnswer != null && <CashSource id={row.id} answer={row.cashAnswer} change={source} busy={busy} onChanged={onClose} />}
      <View style={styles.header}>
        <Text style={styles.heading}>Категория</Text>
        {choosing && <Link label="Свернуть" onPress={() => setChoosing(false)} />}
      </View>
      {choosing ? (
        <View style={styles.chips}>
          {categoryChoices(list).map((c) => (
            <CategoryChip
              key={c.key}
              label={c.name}
              icon={categoryIconOf(c.key, list)}
              selected={row.category === c.key}
              disabled={busy}
              onPress={() => pickCategory(c.key)}
            />
          ))}
          {/* Only a server that keeps categories can add one. */}
          {list && <CategoryChip label="Новая" icon="plus" disabled={busy} onPress={() => setCreating(true)} />}
        </View>
      ) : isUncategorized(row.category) ? (
        <FrequentChips keys={frequent} list={list} disabled={busy} onPick={pickCategory} onAll={() => setChoosing(true)} />
      ) : (
        <View style={styles.chosen}>
          <CategoryChip label={categoryName(row.category, list)} icon={categoryIconOf(row.category, list)} selected onPress={() => setChoosing(true)} />
          <Link label="Изменить" onPress={() => setChoosing(true)} />
        </View>
      )}
      {asked !== null && (
        <AlwaysAsk name={named} more={more} disabled={busy} onYes={yes} onOnly={() => setAsked(null)} />
      )}
      {sided && (
        <View style={styles.stack}>
          <Text style={styles.heading}>Эта покупка</Text>
          <WantSwitch value={row.want === true} disabled={busy} onChange={pickWant} />
          <Text style={styles.note}>{usualWantText(categoryName(row.category, list), categoryWant === true)}</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ещё: тип операции"
        accessibilityValue={{ text: typeLabel(row.type) }}
        accessibilityState={{ expanded: showTypes }}
        onPress={() => setShowTypes((v) => !v)}
        style={styles.more}
      >
        <Text style={styles.text}>Ещё: тип операции</Text>
        <View style={styles.moreValue}>
          <Text style={styles.moreText}>{typeLabel(row.type)}</Text>
          <Icon name={showTypes ? "up" : "down"} color={color.fg.muted} size={16} />
        </View>
      </Pressable>
      {showTypes && (
        <View style={styles.chips}>
          {(allTypes ? [...types.shown, ...types.rest] : types.shown).map((t) => (
            <Chip key={t} label={typeLabel(t)} selected={row.type === t} disabled={busy} onPress={() => pickType(t)} />
          ))}
          {!allTypes && <Chip label="Ещё" onPress={() => setAllTypes(true)} />}
        </View>
      )}
      {failed && <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText>}
      {creating && <CategoryFormSheet onClose={() => setCreating(false)} onCreated={(c) => save({ category: c.key })} />}
      {exchanging && (
        <ExchangeSheet
          tx={row}
          onClose={() => setExchanging(false)}
          onSaved={(next) => {
            // The card stays open on the row as it is now; a question about the similar ones no longer applies to it.
            setAsked(null);
            saved(next);
            setExchanging(false);
          }}
        />
      )}
    </Sheet>
  );
}

/**
 * The frequent categories, one tap each, and «Все» for the whole list (Н2). One deleted since the window opened is
 * not offered.
 */
export function FrequentChips({
  keys,
  list,
  selected = null,
  disabled,
  onPick,
  onAll,
}: {
  keys: readonly string[];
  list: CategoryList;
  selected?: string | null;
  disabled: boolean;
  onPick: (key: string) => void;
  onAll: () => void;
}) {
  const live = new Set(categoryChoices(list).map((c) => c.key));
  return (
    <View style={styles.chips}>
      {keys
        .filter((key) => live.has(key))
        .map((key) => (
          <CategoryChip key={key} label={categoryName(key, list)} icon={categoryIconOf(key, list)} selected={selected === key} disabled={disabled} onPress={() => onPick(key)} />
        ))}
      {/* Outlined, as in the mockup: it opens the list, it is no category. */}
      <Pressable accessibilityRole="button" accessibilityLabel="Все" disabled={disabled} onPress={onAll} style={[styles.all, disabled && styles.off]}>
        <Text style={styles.allText}>Все</Text>
      </Pressable>
    </View>
  );
}

/** «Всегда так для …?» after a change (В5), with how many operations it reaches. */
export function AlwaysAsk({
  name,
  more,
  disabled,
  onYes,
  onOnly,
}: {
  name: string;
  more: string | null;
  disabled: boolean;
  onYes: () => void;
  onOnly: () => void;
}) {
  return (
    <View style={styles.ask}>
      <Text style={styles.text}>{"Всегда так для «{name}»?".replace("{name}", name)}</Text>
      {more !== null && <Text style={styles.note}>{more}</Text>}
      <View style={styles.answers}>
        <Answer label="Да, всегда" strong disabled={disabled} onPress={onYes} />
        <Answer label="Только эта" disabled={disabled} onPress={onOnly} />
      </View>
    </View>
  );
}

/** One fact about the operation, a small icon before it (ЯМ3). */
function Fact({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.fact}>
      <View testID={`fact-icon-${icon}`} style={styles.factIcon}>
        <Icon name={icon} color={color.fg.muted} size={16} />
      </View>
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

function Answer({ label, strong = false, disabled, onPress }: { label: string; strong?: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={styles.answer}>
      <Text style={strong ? styles.answerStrong : styles.answerText}>{label}</Text>
    </Pressable>
  );
}

/** A transfer to the owner's card at another bank: how much of it was taken out as cash. */
function CardCash({
  row,
  cashOut,
  set,
  busy,
  onSaved,
}: {
  row: TransactionDto;
  cashOut: number;
  set: ReturnType<typeof useSetCardCash>;
  busy: boolean;
  onSaved: (row: TransactionDto) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  // Not answered yet, 0 is no answer rather than «no» (ЯВ2); an older server does not say, and reads as answered.
  const answered = row.cashOutAnswered !== false;
  const full = Math.abs(row.amountUah ?? row.amount);
  const save = (amount: number) => {
    setFailed(false);
    set.mutate(
      { id: row.id, amount },
      {
        onSuccess: () => {
          // The server answers with the wallet, not the row; nothing else is saved meanwhile, so the rest of it stands.
          onSaved({ ...row, cashOut: amount, cashOutAnswered: true });
          setEditing(false);
        },
        onError: () => setFailed(true),
      },
    );
  };
  return (
    <View style={styles.stack}>
      {cashOut > 0 ? (
        <Text style={styles.text}>{`Снято наличными: ${formatMoney(cashOut)}`}</Text>
      ) : (
        answered && <Text style={styles.text}>Наличные не снимались</Text>
      )}
      {editing ? (
        <AmountForm label="Сколько снято наличными" max={full} disabled={busy} onSave={save} />
      ) : (
        <View style={styles.chips}>
          <Link label="Изменить сумму" onPress={() => setEditing(true)} />
          {cashOut > 0 && <Link label="Не снимались" disabled={busy} onPress={() => save(0)} />}
        </View>
      )}
      {failed && <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText>}
    </View>
  );
}

/** What changing a «Вывод с Binance» answer does to the Binance balance, in one calm sentence. */
const BINANCE_NOTE: Record<"returns" | "untouched", string> = {
  returns: "Сумма, которую списал этот ответ, вернётся на Binance — если вы уже поправляли баланс руками, проверьте его после смены ответа.",
  untouched: "Баланс Binance при смене этого ответа не изменится — если нужно, поправьте его во «Впереди».",
};

/** A cash deposit: the same choice as «Откуда наличные?», already answered and changeable (task Б21). */
function CashSource({
  id,
  answer,
  change,
  busy,
  onChanged,
}: {
  id: number;
  answer: CashAnswerDto;
  change: ReturnType<typeof useChangeDepositAnswer>;
  busy: boolean;
  onChanged: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const choose = (next: CashDepositAnswerName) => {
    if (next === answer.answer) return;
    setFailed(false);
    change.mutate({ id, answer: next }, { onSuccess: onChanged, onError: () => setFailed(true) });
  };
  const choices: { value: CashDepositAnswerName; label: string }[] = [
    { value: "wallet", label: "Из моих наличных" },
    ...(answer.canBinance ? [{ value: "binance" as const, label: "Вывод с Binance" }] : []),
    { value: "other", label: "Другое" },
  ];
  return (
    <View style={styles.stack}>
      <Text style={styles.heading}>Откуда наличные</Text>
      <View style={styles.chips}>
        {choices.map((c) => (
          <Chip key={c.value} label={c.label} selected={answer.answer === c.value} disabled={busy} onPress={() => choose(c.value)} />
        ))}
      </View>
      {answer.binanceOnChange !== null && <Text style={styles.note}>{BINANCE_NOTE[answer.binanceOnChange]}</Text>}
      {failed && <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText>}
    </View>
  );
}

function Link({ label, disabled = false, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  note: { ...type.caption, color: color.fg.muted },
  link: { minHeight: touchMin, justifyContent: "center" },
  linkText: { ...type.label, color: color.accent.default },
  ask: {
    gap: space.xs,
    paddingTop: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: color.card.fill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.card.edge,
  },
  answers: { flexDirection: "row", gap: space.lg },
  answer: { minHeight: touchMin, justifyContent: "center" },
  answerStrong: { ...type.label, color: color.fg.default },
  answerText: { ...type.label, color: color.fg.muted },
  text: { ...type.body, color: color.fg.default, flexShrink: 1 },
  heading: { ...type.label, color: color.fg.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  fact: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  factIcon: { paddingTop: 2 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  all: {
    minHeight: touchMin,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: color.card.edge,
  },
  allText: { ...type.label, color: color.fg.muted },
  off: { opacity: 0.6 },
  chosen: { flexDirection: "row", alignItems: "center", gap: space.lg },
  more: {
    minHeight: touchMin,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.card.edge,
  },
  moreValue: { flexDirection: "row", alignItems: "center", gap: space.xs },
  moreText: { ...type.body, color: color.fg.muted },
});
