import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";
import { useCash, useCountCash } from "../api/queries";
import { formatMoney, parseBalance, shortDate } from "../format";
import { CashStartForm } from "./CashStartForm";
import { ErrorText } from "./ErrorText";
import { Field } from "./Field";
import { LoadRetry } from "./LoadRetry";
import { PrimaryButton } from "./PrimaryButton";
import { Sheet, useEdited } from "./Sheet";

const { color, type } = tokens;

/**
 * The wallet: what is recorded, and a count («Сохранить») to match it to the pocket. An amount typed, for the count
 * or for the start, is not dropped without a question, and the sheet waits while either is saving (ЯВ15б).
 */
export function CashSheet({ onClose }: { onClose: () => void }) {
  const cash = useCash();
  const count = useCountCash();
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startTyped, setStartTyped] = useState(false);
  // A saved count empties the field, so the sheet closes without asking again.
  const counting = useEdited([amount]);
  const w = cash.data;

  const counted = parseBalance(amount);
  const effect =
    !w || counted === null || counted === w.balance
      ? null
      : counted < w.balance
        ? // The server writes it on today but outside the day's limit (Б47 (2)).
          `${formatMoney(w.balance - counted)} запишется тратой «Пересчёт наличных» за сегодня. Лимит дня не изменится.`
        : `Записанных наличных станет больше на ${formatMoney(counted - w.balance)}, лимит не изменится.`;

  const save = () => {
    if (counted === null) {
      setMessage("Введите сумму, можно 0.");
      return;
    }
    setMessage(null);
    count.mutate(counted, { onSuccess: () => setAmount(""), onError: () => setMessage("Не удалось сохранить. Попробуйте ещё раз.") });
  };

  return (
    <Sheet title="Наличные" onClose={onClose} busy={count.isPending || starting} dirty={counting || startTyped}>
      {w && !w.started && <CashStartForm onBusy={setStarting} onDirty={setStartTyped} />}
      {w?.started && (
        <>
          <Text style={styles.text}>{`Наличных записано ${formatMoney(w.balance)}, учёт с ${shortDate(w.start!)}`}</Text>
          <Text style={styles.muted}>Пересчитайте наличные и введите, сколько на самом деле.</Text>
          <Field label="Наличных сейчас" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          {effect && <Text style={styles.text}>{effect}</Text>}
          {message && <ErrorText>{message}</ErrorText>}
          <PrimaryButton label="Сохранить" disabled={count.isPending} onPress={save} />
        </>
      )}
      <LoadRetry text="Не получилось загрузить. Проверьте связь и попробуйте ещё раз." of={[cash]} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  text: { ...type.body, color: color.fg.default },
  muted: { ...type.body, color: color.fg.muted },
});
