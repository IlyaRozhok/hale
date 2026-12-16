import { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { TransactionDto } from "@hale/contracts";
import { useCash, useManualBalances, useSetExchange, useUndoExchange } from "../api/queries";
import { type ExchangeChoice, exchangeBody, exchangeChanged, exchangeGiven, parseReceived, receivedFieldLabel, receivedText } from "../exchange";
import { cardTransferTitle, formatOriginal } from "../format";
import { Chip } from "./Chip";
import { ErrorText } from "./ErrorText";
import { Field } from "./Field";
import { PrimaryButton } from "./PrimaryButton";
import { Sheet, useEdited } from "./Sheet";

const { color, space, touchMin, type } = tokens;

type Props = {
  /** The outgoing transfer, as it is now: with `exchangeTo` when it is an exchange already. */
  tx: TransactionDto;
  onClose: () => void;
  /** The row as the server has it after the exchange was made, changed or undone; the owner of the sheet closes it. */
  onSaved: (row: TransactionDto) => void;
};

/** Whole phrases, so they can be translated as they are. */
const GIVEN = "Отдали {amount} · {name}";
const GROWS = "Счёт «{name}» вырастет на {amount}.";
const STAYS = "Остаток счёта «{name}» не изменится.";
const DELETED = "Счёт «{name}» удалён. Выберите, куда пришло, или отмените обмен.";
const CASH = "Наличные";
const ALREADY = "Уже учтено в остатке";
const NOWHERE = "Пока некуда записать обмен. Добавьте счёт во «Впереди» или начните учёт наличных.";
const OTHER_ACCOUNT = "Счёт можно добавить во «Впереди» — после этого он появится здесь.";

/**
 * «Что получили взамен?» (task О1, the mockup of 5 December 2026): one outgoing transfer was an exchange. The person
 * says where the value came — the cash wallet or one of the accounts kept by hand — and how much, in that target's
 * currency. The same sheet changes an exchange already made and undoes it.
 *
 * «Уже учтено в остатке» (task О1в, the owner's «Да, делай» of 6 December 2026): a quiet switch for an account kept
 * by hand, for a purchase whose amount the person had already added to the balance. It is never offered for cash
 * (the server refuses it) and shows what is kept when an exchange is changed. What the balance will do is said only
 * for a new exchange; a changed one says nothing rather than something untrue. A request is sent only when something
 * the person can see differs from what is kept: the same exchange sent again with the mark flipped and flipped back
 * is not neutral for a balance edited by hand in between.
 *
 * Cash is offered only when the wallet is started: the server has nowhere to keep it otherwise. Every refusal — an
 * older server (404, or 400 to the mark), the bank rewriting the row meanwhile (409), a transfer between own accounts
 * here (422) — reads as the usual calm line, and what was typed stays.
 */
export function ExchangeSheet({ tx, onClose, onSaved }: Props) {
  const set = useSetExchange();
  const undo = useUndoExchange();
  const balances = useManualBalances();
  const wallet = useCash();
  const kept = tx.exchangeTo ?? null;
  const [choice, setChoice] = useState<ExchangeChoice | null>(() => {
    if (kept === null) return null;
    if (kept.target === "cash") return { target: "cash" };
    return kept.balanceId !== null ? { target: "manual", balanceId: kept.balanceId } : null;
  });
  const [text, setText] = useState(kept ? receivedText(kept.received) : "");
  // Kept apart from the choice: it is the person's answer about an account, hidden — not flipped — while cash is chosen.
  const [already, setAlready] = useState(kept?.alreadyCounted === true);
  const [failed, setFailed] = useState(false);
  const [showOther, setShowOther] = useState(false);
  // Where it came, how much, or the mark changed since the sheet opened (ЯВ15): closing by hand asks first.
  const edited = useEdited([choice, text, already]);

  const accounts = balances.data ?? [];
  const cashOffered = wallet.data?.started === true || kept?.target === "cash";
  const settled = !balances.isPending && !wallet.isPending;
  const anywhere = cashOffered || accounts.length > 0;
  const account = choice?.target === "manual" ? accounts.find((b) => b.id === choice.balanceId) : undefined;
  // The kept currency stands in while the accounts still load.
  const currency = choice === null ? null : choice.target === "cash" ? "UAH" : (account?.currency ?? kept?.currency ?? null);
  const received = parseReceived(text);
  const body = choice !== null && received !== null ? exchangeBody(choice, received, already) : null;
  const busy = set.isPending || undo.isPending;
  const deleted = kept !== null && kept.target === "manual" && kept.balanceId === null;

  // Only for a new exchange, where each sentence is true whatever the server does. A changed one moves the difference,
  // and the mark turned on for an exchange that raised the balance takes that amount back: neither sentence holds.
  const hint =
    kept !== null || choice?.target !== "manual" || !account
      ? null
      : already
        ? STAYS.replace("{name}", account.name)
        : received !== null
          ? GROWS.replace("{name}", account.name).replace("{amount}", formatOriginal(received, account.currency))
          : null;
  // Accounts that failed to load are unknown, not absent: an exchange that has one is not told there is nowhere to write it.
  const nowhere = settled && !anywhere && !(kept !== null && balances.isError);

  const save = () => {
    if (body === null || !exchangeChanged(kept, body)) return;
    setFailed(false);
    set.mutate({ id: tx.id, input: body }, { onSuccess: (row) => onSaved(row), onError: () => setFailed(true) });
  };
  const cancel = () => {
    setFailed(false);
    undo.mutate(tx.id, { onSuccess: (row) => onSaved(row), onError: () => setFailed(true) });
  };

  const name = tx.counterName ?? cardTransferTitle(tx.description, tx.amount) ?? tx.description;
  return (
    <Sheet title="Что получили взамен?" subtitle={GIVEN.replace("{amount}", exchangeGiven(tx)).replace("{name}", name)} onClose={onClose} busy={busy} dirty={edited}>
      {deleted && <Text style={styles.note}>{DELETED.replace("{name}", kept.name)}</Text>}
      {nowhere && <Text style={styles.text}>{NOWHERE}</Text>}
      {anywhere && (
        <View style={styles.stack}>
          <Text style={styles.heading}>Куда пришло</Text>
          <View style={styles.chips}>
            {cashOffered && (
              <Chip role="radio" label={CASH} selected={choice?.target === "cash"} disabled={busy} onPress={() => setChoice({ target: "cash" })} />
            )}
            {accounts.map((b) => (
              <Chip
                key={b.id}
                role="radio"
                label={b.name}
                selected={choice?.target === "manual" && choice.balanceId === b.id}
                disabled={busy}
                onPress={() => setChoice({ target: "manual", balanceId: b.id })}
              />
            ))}
            <Chip label="Другой счёт" onPress={() => setShowOther((v) => !v)} />
          </View>
          {showOther && <Text style={styles.note}>{OTHER_ACCOUNT}</Text>}
        </View>
      )}
      {currency !== null && (
        <View style={styles.stack}>
          <Text style={styles.heading}>Сколько пришло</Text>
          <Field label={receivedFieldLabel(currency)} value={text} onChangeText={setText} keyboardType="decimal-pad" editable={!busy} />
        </View>
      )}
      {choice?.target === "manual" && (
        <View style={styles.switchRow}>
          <Text style={styles.quiet}>{ALREADY}</Text>
          <Switch
            accessibilityLabel={ALREADY}
            value={already}
            disabled={busy}
            onValueChange={setAlready}
            trackColor={{ false: color.data.track, true: color.accent.default }}
            thumbColor={color.fg.default}
          />
        </View>
      )}
      {hint !== null && <Text style={styles.note}>{hint}</Text>}
      {failed && <ErrorText>Не удалось сохранить. Попробуйте ещё раз.</ErrorText>}
      {anywhere && <PrimaryButton label="Готово" disabled={busy || body === null || !exchangeChanged(kept, body)} onPress={save} />}
      {kept !== null && (
        <Pressable accessibilityRole="button" accessibilityLabel="Отменить обмен" disabled={busy} onPress={cancel} style={styles.action}>
          <Text style={styles.actionText}>Отменить обмен</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  heading: { ...type.label, color: color.fg.muted },
  text: { ...type.body, color: color.fg.default },
  note: { ...type.caption, color: color.fg.muted },
  quiet: { ...type.label, color: color.fg.muted, flexShrink: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  switchRow: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  action: { minHeight: touchMin, justifyContent: "center", alignSelf: "center" },
  actionText: { ...type.label, color: color.fg.muted },
});
