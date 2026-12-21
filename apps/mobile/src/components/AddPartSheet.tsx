import { useState, type ReactNode } from "react";
import type { PlanPart } from "../planSummary";
import { GoalForm } from "./GoalsSection";
import type { IconName } from "./Icon";
import { NewIncomeForm } from "./IncomesSheet";
import { InstallmentForm } from "./InstallmentsSheet";
import { ManualLoanSheet } from "./ManualLoan";
import { PaymentForm } from "./PaymentsSheet";
import { ListRow, ListRows } from "./PlanList";
import { Sheet } from "./Sheet";
import { TaxForm } from "./TaxPayments";

/** Each part's icon in «Разделы», and its form: the title it opens under, and the form itself. */
export const PART_ICON: Record<PlanPart, IconName> = { incomes: "arrowDown", payments: "calendar", installments: "repeat", tax: "receipt", loans: "transfer", goals: "flag" };
const FORMS: Record<PlanPart, { title: string; open: (onClose: () => void) => ReactNode }> = {
  incomes: { title: "Новый доход", open: (onClose) => <NewIncomeForm onClose={onClose} /> },
  payments: { title: "Новый платёж", open: (onClose) => <PaymentForm editing="new" onClose={onClose} /> },
  installments: { title: "Новая рассрочка", open: (onClose) => <InstallmentForm group={null} onClose={onClose} /> },
  tax: { title: "Новый налог", open: (onClose) => <TaxForm onClose={onClose} /> },
  loans: { title: "Новый займ", open: (onClose) => <ManualLoanSheet onClose={onClose} /> },
  // As «Цели» with no goals: nothing tells an older server by, and the places are offered.
  goals: { title: "Новая цель", open: (onClose) => <GoalForm withPlaces onClose={onClose} /> },
};

/**
 * «Добавить» of «План» (Н3): the parts with nothing in them, each leading to its form; a single one opens its form at
 * once. The form takes the list's place, as in «+», and stays whatever happens to `parts` while it saves.
 */
export function AddPartSheet({ parts, onClose }: { parts: PlanPart[]; onClose: () => void }) {
  const [form, setForm] = useState<PlanPart | null>(parts.length === 1 ? parts[0]! : null);
  if (form) return FORMS[form].open(onClose);
  return (
    <Sheet title="Добавить" onClose={onClose}>
      <ListRows>
        {parts.map((p) => (
          <ListRow key={p} icon={PART_ICON[p]} label={FORMS[p].title} onPress={() => setForm(p)} />
        ))}
      </ListRows>
    </Sheet>
  );
}
