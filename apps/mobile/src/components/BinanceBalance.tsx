import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { tokens } from "@hale/tokens";
import type { TodayDto } from "@hale/contracts";
import { TODAY_KEY, useManualBalances, useSaveBinanceBalance } from "../api/queries";
import { formatMoney, formatOriginal, parseBalance } from "../format";
import { ErrorText } from "./ErrorText";
import { Field } from "./Field";
import { LoadRetry } from "./LoadRetry";
import { PrimaryButton } from "./PrimaryButton";
import { Sheet, useEdited } from "./Sheet";

const { color, type } = tokens;

/** The USDC on Binance as the app counts it. The bank does not see it, so the owner can correct it here. */
export function BinanceSheet({ onClose }: { onClose: () => void }) {
  const balances = useManualBalances();
  // The rate Today already loaded; hryvnias are left out until it has.
  const usdRate = useQueryClient().getQueryData<TodayDto>(TODAY_KEY)?.usdRate ?? 0;
  const save = useSaveBinanceBalance();
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A new balance typed and not saved yet (ЯВ15): closing by hand asks first. A saved one empties the field.
  const edited = useEdited([amount]);
  const current = balances.data?.find((b) => b.name === "Binance");

  const submit = () => {
    const cents = parseBalance(amount);
    if (cents === null) {
      setMessage("Проверьте сумму.");
      return;
    }
    setMessage(null);
    setNotice(null);
    save.mutate(
      { id: current?.id ?? null, amount: cents },
      {
        onSuccess: () => {
          setAmount("");
          setNotice("Баланс сохранён.");
        },
        onError: () => setMessage("Не удалось сохранить. Попробуйте ещё раз."),
      },
    );
  };

  return (
    <Sheet title="Баланс Binance" onClose={onClose} busy={save.isPending} dirty={edited}>
      <LoadRetry text="Не получилось загрузить баланс." of={[balances]} />
      {balances.data && (
        <Text style={styles.text}>
          {current ? formatOriginal(current.amount, current.currency) : "Баланс не задан"}
          {current && usdRate > 0 ? `, ${formatMoney(current.amount * usdRate)}` : ""}
        </Text>
      )}
      <Field label="Новый баланс Binance, $" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      {message && <ErrorText>{message}</ErrorText>}
      {notice && <Text style={styles.text}>{notice}</Text>}
      <PrimaryButton label="Сохранить баланс" disabled={save.isPending || !balances.data} onPress={submit} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  text: { ...type.body, color: color.fg.default, fontVariant: ["tabular-nums"] },
});
