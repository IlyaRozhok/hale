import { useState } from "react";
import { Alert, StyleSheet, Switch, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { RecurringDto, ScheduledPaymentDto } from "@hale/contracts";
import { useCreatePayment, useCreateRecurring, useDeletePayment, useDeleteRecurring, useMakeMonthly, useMakeOneOff, usePatchPayment, usePatchRecurring, usePayments, useRecurring } from "../api/queries";
import { isIsoDate, kyivDate, parseHryvnias, shortDate } from "../format";
import { moneyIn } from "../planSummary";
import { CurrencyChoice } from "./CurrencyChoice";
import { DateField } from "./DateField";
import { DeleteAction, EntryRow, askDelete } from "./EntryRow";
import { ErrorText } from "./ErrorText";
import { Field } from "./Field";
import { LoadRetry } from "./LoadRetry";
import { PrimaryButton } from "./PrimaryButton";
import { Sheet, useEdited } from "./Sheet";

const { color, space, type } = tokens;

const deleteFailed = () => Alert.alert("Не удалось удалить", "Проверьте связь и попробуйте ещё раз.");

/** `due`: when the monthly payment is due next, if that is known. */
type Editing = { monthly: RecurringDto; due: string | null } | { once: ScheduledPaymentDto } | "new";

/** The unpaid payment of the series that takes the form's values when it is made one-off, by the server's rule (ЯВ22). */
function nextDue(payments: readonly ScheduledPaymentDto[] | undefined, recurringId: number): string | null {
  const today = kyivDate();
  const dues = (payments ?? []).filter((p) => p.recurring_id === recurringId && p.paid_at === null).map((p) => p.due_on).sort();
  return dues.find((d) => d >= today) ?? dues.at(-1) ?? null;
}

/** Obligatory payments: the monthly ones, and the one-off ones still to pay. */
export function PaymentsSheet({ onClose }: { onClose: () => void }) {
  const recurring = useRecurring();
  const payments = usePayments();
  const [editing, setEditing] = useState<Editing | null>(null);

  const monthly = recurring.data?.filter((r) => r.active && r.kind === "obligation") ?? [];
  const once = payments.data?.filter((p) => p.kind === "obligation" && p.recurring_id === null && p.paid_at === null) ?? [];

  return (
    <Sheet title="Платежи" onClose={onClose}>
      <LoadRetry text="Не получилось загрузить платежи." of={[recurring, payments]} />
      {recurring.data && payments.data && monthly.length + once.length === 0 && <Text style={styles.muted}>Обязательных платежей нет.</Text>}
      {monthly.map((r) => (
        <EntryRow
          key={`m${r.id}`}
          title={r.name}
          detail={`${moneyIn(r.amount, r.currency)}, каждый месяц, ${r.day_of_month} числа`}
          onPress={() => setEditing({ monthly: r, due: nextDue(payments.data, r.id) })}
        />
      ))}
      {once.map((p) => (
        <EntryRow
          key={`o${p.id}`}
          title={p.name}
          detail={`${moneyIn(p.amount, p.currency)}, срок ${shortDate(p.due_on)}`}
          onPress={() => setEditing({ once: p })}
        />
      ))}
      <PrimaryButton label="Новый платёж" onPress={() => setEditing("new")} />
      {editing && <PaymentForm editing={editing} onClose={() => setEditing(null)} />}
    </Sheet>
  );
}

export function PaymentForm({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const row = editing === "new" ? null : "monthly" in editing ? editing.monthly : editing.once;
  const createMonthly = useCreateRecurring();
  const patchMonthly = usePatchRecurring();
  const createOnce = useCreatePayment();
  const patchOnce = usePatchPayment();
  const makeOneOff = useMakeOneOff();
  const makeMonthly = useMakeMonthly();
  const removeMonthly = useDeleteRecurring();
  const removeOnce = useDeletePayment();
  const [name, setName] = useState(row?.name ?? "");
  const [amount, setAmount] = useState(row ? String(row.amount / 100) : "");
  const [currency, setCurrency] = useState(row?.currency ?? "UAH");
  const [isMonthly, setIsMonthly] = useState(editing === "new" || "monthly" in editing);
  // The field the switch brings (ЯВ22) is null until it is filled by hand, and shows what the payment already knows.
  const [ownDay, setDay] = useState(editing === "new" ? "" : "monthly" in editing ? String(editing.monthly.day_of_month) : null);
  const [ownDue, setDue] = useState(editing === "new" ? "" : "once" in editing ? editing.once.due_on : null);
  const due = ownDue ?? (editing !== "new" && "monthly" in editing ? editing.due : null) ?? "";
  const day = ownDay ?? String(Number(due.slice(8, 10)));
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Anything changed since the form opened (ЯВ15): closing by hand asks first.
  const edited = useEdited([name, amount, currency, isMonthly, ownDay, ownDue]);

  const save = async () => {
    const title = name.trim();
    const minor = parseHryvnias(amount);
    const n = Number(day.trim());
    const dayOk = day.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 31;
    if (title === "" || minor === null || (isMonthly ? !dayOk : !isIsoDate(due))) {
      setMessage("Проверьте название, сумму и дату.");
      return;
    }
    setMessage(null);
    setBusy(true);
    const values = { name: title, amount: minor, currency };
    try {
      if (editing === "new") {
        if (isMonthly) await createMonthly.mutateAsync({ ...values, day_of_month: n });
        else await createOnce.mutateAsync({ kind: "obligation", ...values, due_on: due });
      } else if ("monthly" in editing && !isMonthly) {
        await makeOneOff.mutateAsync({ id: editing.monthly.id, input: { ...values, due_on: due } });
      } else if ("once" in editing && isMonthly) {
        await makeMonthly.mutateAsync({ id: editing.once.id, input: { ...values, day_of_month: n } });
      } else if ("monthly" in editing) {
        await patchMonthly.mutateAsync({ id: editing.monthly.id, patch: { ...values, day_of_month: n } });
      } else {
        await patchOnce.mutateAsync({ id: editing.once.id, patch: { ...values, due_on: due } });
      }
      onClose();
    } catch {
      setMessage("Не удалось сохранить. Попробуйте ещё раз.");
      setBusy(false);
    }
  };

  // Deleting asks the same question it asked under the row, and closes the form once done.
  const remove = () => {
    if (editing === "new") return;
    if ("monthly" in editing) {
      const r = editing.monthly;
      askDelete(r.name, "Неоплаченные платежи исчезнут из плана, оплаченные останутся.", () => removeMonthly.mutate(r.id, { onSuccess: onClose, onError: deleteFailed }));
    } else {
      const p = editing.once;
      askDelete(p.name, "Платёж исчезнет из плана.", () => removeOnce.mutate(p.id, { onSuccess: onClose, onError: deleteFailed }));
    }
  };

  return (
    <Sheet title={row ? row.name : "Новый платёж"} onClose={onClose} busy={busy || removeMonthly.isPending || removeOnce.isPending} dirty={edited}>
      <Field label="Название" value={name} onChangeText={setName} />
      <Field label="Сумма" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <CurrencyChoice value={currency} onChange={setCurrency} />
      {(editing === "new" || row?.can_turn) && (
        <View style={styles.switchRow}>
          <Text style={styles.text}>Каждый месяц</Text>
          <Switch
            accessibilityRole="switch"
            accessibilityLabel="Каждый месяц"
            value={isMonthly}
            onValueChange={setIsMonthly}
            trackColor={{ false: color.data.track, true: color.accent.default }}
            thumbColor={color.fg.default}
          />
        </View>
      )}
      {isMonthly ? (
        <Field label="Какого числа" value={day} onChangeText={setDay} keyboardType="number-pad" />
      ) : (
        <DateField label="Срок" value={due} onChange={setDue} />
      )}
      {message && <ErrorText>{message}</ErrorText>}
      <PrimaryButton label="Сохранить платёж" disabled={busy} onPress={() => void save()} />
      {row && <DeleteAction label="Удалить платёж" disabled={busy || removeMonthly.isPending || removeOnce.isPending} onPress={remove} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.body, color: color.fg.muted },
  text: { ...type.body, color: color.fg.default },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
});
