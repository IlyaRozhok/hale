import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";
import { ApiError } from "../api/client";
import { useCash, useStartCash } from "../api/queries";
import { parseBalance } from "../format";
import { ErrorText } from "./ErrorText";
import { Field } from "./Field";
import { PrimaryButton } from "./PrimaryButton";

const { color, type } = tokens;

/**
 * Starting the wallet: what is in the pocket now. From today withdrawals stop spending the limit.
 *
 * Shown only while the wallet reads as not started. The server refuses a second start with a 409: the wallet was
 * started elsewhere and this copy is stale. Then the wallet is read again, and once it comes back started the
 * sheet around the form shows it instead (ЯВ13); trying again would only repeat the refusal.
 *
 * `onBusy` tells the sheet around it when the start is on its way and when it is over (ЯВ24), so the sheet does not
 * close or step back before the answer. Gone from the screen, the form is no longer busy.
 *
 * `onDirty` tells it when an amount is typed (ЯВ15), so closing by hand asks first. Gone, the form is not dirty.
 */
export function CashStartForm({ onBusy, onDirty }: { onBusy?: (busy: boolean) => void; onDirty?: (dirty: boolean) => void } = {}) {
  const cash = useCash();
  const start = useStartCash();
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const busy = start.isPending || reading;
  const tell = useRef(onBusy);
  tell.current = onBusy;
  useEffect(() => {
    tell.current?.(busy);
    return () => tell.current?.(false);
  }, [busy]);
  const dirty = amount !== "";
  const tellDirty = useRef(onDirty);
  tellDirty.current = onDirty;
  useEffect(() => {
    tellDirty.current?.(dirty);
    return () => tellDirty.current?.(false);
  }, [dirty]);
  const failed = () => setMessage("Не удалось сохранить. Попробуйте ещё раз.");

  const readAgain = async () => {
    setReading(true);
    const { data } = await cash.refetch();
    // Started: the sheet has replaced the form already, there is nothing left to say here.
    if (data?.started) return;
    setReading(false);
    failed();
  };

  const save = () => {
    const kopecks = parseBalance(amount);
    if (kopecks === null) {
      setMessage("Введите сумму, можно 0.");
      return;
    }
    setMessage(null);
    start.mutate({ amount: kopecks }, { onError: (e) => (e instanceof ApiError && e.status === 409 ? void readAgain() : failed()) });
  };

  return (
    <>
      <Text style={styles.text}>Учёт наличных ещё не начат. Сколько наличных у вас сейчас?</Text>
      <Text style={styles.muted}>С сегодняшнего дня снятие в банкомате не тратит лимит: его тратят покупки за наличные.</Text>
      <Field label="Наличные сейчас" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      {message && <ErrorText>{message}</ErrorText>}
      <PrimaryButton label="Начать учёт" disabled={busy} onPress={save} />
    </>
  );
}

const styles = StyleSheet.create({
  text: { ...type.body, color: color.fg.default },
  muted: { ...type.body, color: color.fg.muted },
});
