import { useEffect, useState } from "react";
import { type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CategoryDto, CategoryInput, CategoryPatch, ObservationDto, ObservationRef } from "@hale/contracts";
import type { CategoryList } from "../labels";
import type { CashOperationInput, CashOperationPatch, CashStartInput, ExpectedIncomeInput, ExpectedIncomePatch, InstallmentInput, InstallmentPatch, LoanInput, LoanPatch, LoanRepayInput, MakeMonthlyInput, MakeOneOffInput, RecipientLabelName, RecurringInput, RecurringPatch, ScheduledPaymentInput, ScheduledPaymentPatch, SettingsDto, SettingsPatch, TodayDto } from "@hale/contracts";
import type { CashCardAnswer, CashDepositAnswerName, GoalInput, GoalPatch, TxTypeDto } from "@hale/contracts";
import type { AccountPatch, ExchangeInput, ManualBalanceInput, TransactionDto, TransactionFilterName } from "@hale/contracts";
import { ApiError, type ManualBalancePatch, type TransactionEdit, type TransactionsFilter } from "./client";
import { useApi } from "./context";
import { HAPTIC } from "../haptics";
import { kyivDate } from "../format";
import { frequentCategories, monthBefore } from "../triage";

export const TODAY_KEY = ["today"] as const;
export const GOALS_KEY = ["goals"] as const;
export const TRANSACTIONS_KEY = ["transactions"] as const;
/**
 * The filters of «Операции» the server named on the last first page it sent (task Я8): an older one refuses them, so
 * nothing asks for them, and nothing offers a way to them, until a page has named them. Kept apart from the lists, so
 * «Итоги» know it too and refreshing the lists does not drop it.
 */
export const TRANSACTION_FILTERS_KEY = ["transaction-filters"] as const;
export const SETTINGS_KEY = ["settings"] as const;
export const PAYMENTS_KEY = ["payments"] as const;
export const CAP_PREVIEW_KEY = ["cap-preview"] as const;
export const MANUAL_BALANCES_KEY = ["manual-balances"] as const;
export const LOANS_KEY = ["loans"] as const;
export const CALENDAR_KEY = ["calendar"] as const;
export const RECIPIENTS_KEY = ["recipients"] as const;
export const EXPECTED_INCOMES_KEY = ["expected-incomes"] as const;
export const INCOME_EVENTS_KEY = ["income-events"] as const;
export const RECURRING_KEY = ["recurring"] as const;
export const CASH_KEY = ["cash"] as const;
export const LEDGER_CHECK_KEY = ["ledger-check"] as const;
/** «Итоги» of a month (task В2): spending by category, so whatever moves a day's spending refreshes it too. */
export const INSIGHTS_KEY = ["insights"] as const;
/** The capital by day (task К3), one entry per span asked for. */
export const CAPITAL_KEY = ["capital"] as const;
/**
 * Asks for «Сегодня» again, and with it for the capital (task К3): whatever may have moved the day's money may have
 * moved its total. The server writes the day's capital row when it recounts the day, so the new answer can still be
 * the old figure for a while.
 */
const invalidateToday = (client: QueryClient) => Promise.all([TODAY_KEY, CAPITAL_KEY].map((queryKey) => client.invalidateQueries({ queryKey })));
/** Debounce between the last slider move and the preview request. */
export const PREVIEW_DELAY_MS = 300;

export function useToday() {
  const api = useApi();
  return useQuery({ queryKey: TODAY_KEY, queryFn: () => api.today() });
}

/** A month's «Итоги»; without a month the current one, as the server counts it. Null from an older server. */
export function useInsights(month?: string, enabled = true) {
  const api = useApi();
  return useQuery({ queryKey: [...INSIGHTS_KEY, month ?? "current"], queryFn: () => api.insights(month), enabled });
}

/**
 * The capital by day from `from` to `to` (task К3); null from an older server. Asked for only once the span is known
 * (`range` null until «Сегодня» has named its day). Like every query it is asked for again when the app comes back
 * to the foreground.
 */
export function useCapital(range: { from: string; to: string } | null) {
  const api = useApi();
  return useQuery({
    queryKey: [...CAPITAL_KEY, range?.from ?? "", range?.to ?? ""],
    queryFn: () => api.capital(range!.from, range!.to),
    enabled: range !== null,
  });
}

/**
 * «Не подписка» (`mark`) and «Вернуть» (task ЯМ6), by a place's key. Afterwards «Итоги» of every month are asked for
 * again (they no longer find the place), and so is today's observation, which names the subscriptions too.
 */
export function useNotSubscription() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ key, mark }: { key: string; mark: boolean }) => (mark ? api.markNotSubscription(key) : api.unmarkNotSubscription(key)),
    onSuccess: () => Promise.all([INSIGHTS_KEY, OBSERVATION_KEY].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

export function useCalendar(month: string, enabled = true) {
  const api = useApi();
  return useQuery({ queryKey: [...CALENDAR_KEY, month], queryFn: () => api.calendar(month), enabled });
}

/** Preview for a slider value, requested only after the value has stopped changing. */
export function useBridgePreview(value: number | null) {
  const api = useApi();
  const [settled, setSettled] = useState<number | null>(null);
  useEffect(() => {
    if (value === null) return;
    const t = setTimeout(() => setSettled(value), PREVIEW_DELAY_MS);
    return () => clearTimeout(t);
  }, [value]);
  const query = useQuery({
    queryKey: ["bridge-preview", settled],
    queryFn: () => api.previewBridge(settled!),
    enabled: settled !== null,
    placeholderData: (previous) => previous,
  });
  return { data: query.data, failed: query.isError, retry: () => void query.refetch() };
}

export function useChooseBridge() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (dailyAmount: number) => api.chooseBridge(dailyAmount),
    onSuccess: (today: TodayDto) => client.setQueryData(TODAY_KEY, today),
  });
}

export function useCancelBridge() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: () => api.cancelBridge(),
    onSuccess: (today: TodayDto) => client.setQueryData(TODAY_KEY, today),
  });
}

export function useConfirmIncome() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    // Without `amount` the call carries no body: «Да, 2 700 $» works against an older server.
    mutationFn: ({ eventId, amount }: { eventId: number; amount?: number }) =>
      amount === undefined ? api.confirmIncome(eventId) : api.confirmIncome(eventId, amount),
    onSuccess: () => Promise.all([invalidateToday(client), client.invalidateQueries({ queryKey: MANUAL_BALANCES_KEY })]),
  });
}

/** "Yes, this credit came from Binance": the balance drops and the row becomes an own transfer. */
export function useMatchUsdc() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ eventId, transactionId }: { eventId: number; transactionId: number }) => api.matchUsdc(eventId, transactionId),
    onSuccess: () =>
      Promise.all([
        invalidateToday(client),
        client.invalidateQueries({ queryKey: TRANSACTIONS_KEY }),
        client.invalidateQueries({ queryKey: MANUAL_BALANCES_KEY }),
      ]),
  });
}

export function useDismissUsdcMatch() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (transactionId: number) => api.dismissUsdcMatch(transactionId),
    onSuccess: () => invalidateToday(client),
  });
}

export function useManualBalances() {
  const api = useApi();
  return useQuery({ queryKey: MANUAL_BALANCES_KEY, queryFn: () => api.manualBalances() });
}

/** Corrects the Binance balance, creating the row the first time. */
export function useSaveBinanceBalance() {
  const api = useApi();
  return useManualBalanceMutation(({ id, amount }: { id: number | null; amount: number }) =>
    id === null ? api.createManualBalance({ name: "Binance", amount, currency: "USD" }) : api.patchManualBalance(id, { amount }),
  );
}

/** Changes to the balances kept by hand show in the plan and, for those counted as own money, on Today. */
function useManualBalanceMutation<V>(mutationFn: (vars: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: MANUAL_BALANCES_KEY }),
        invalidateToday(client),
        client.invalidateQueries({ queryKey: CAP_PREVIEW_KEY }),
        client.invalidateQueries({ queryKey: INSIGHTS_KEY }),
        // A goal kept in a place shows that place's balance (ЯМ5).
        client.invalidateQueries({ queryKey: GOALS_KEY }),
      ]),
  });
}

/** Money set aside (a coin, a deposit): kept in dollars by hand, outside own money and the limit. */
export function useCreateSetAside() {
  const api = useApi();
  return useManualBalanceMutation(({ name, amount }: { name: string; amount: number }) =>
    api.createManualBalance({ name, amount, currency: "USD", counts_as_own: false }),
  );
}

export function usePatchManualBalance() {
  const api = useApi();
  return useManualBalanceMutation(({ id, patch }: { id: number; patch: ManualBalancePatch }) => api.patchManualBalance(id, patch));
}

/**
 * A new account kept by hand (Д2б): a name, a currency, a balance and whether it counts as own money. The mark is
 * always sent: the server's default for a balance without it is still own money, the window's is set aside.
 */
export function useCreateAccount() {
  const api = useApi();
  return useManualBalanceMutation((input: { name: string; amount: number; currency: ManualBalanceInput["currency"]; countsAsOwn: boolean }) =>
    api.createManualBalance({ name: input.name, amount: input.amount, currency: input.currency, counts_as_own: input.countsAsOwn }),
  );
}

/** A bank account's own-money mark or name (Д2б): own money is in the day's limit, so «Сегодня» and the plan reload. */
export function usePatchAccount() {
  const api = useApi();
  return useManualBalanceMutation(({ id, patch }: { id: number; patch: AccountPatch }) => api.patchAccount(id, patch));
}

export function useDeleteManualBalance() {
  const api = useApi();
  return useManualBalanceMutation((id: number) => api.deleteManualBalance(id));
}

export function useSetIncomeDate() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ eventId, date }: { eventId: number; date: string }) => api.setIncomeDate(eventId, date),
    onSuccess: () => Promise.all([invalidateToday(client), client.invalidateQueries({ queryKey: INCOME_EVENTS_KEY })]),
  });
}

// --- activity -----------------------------------------------------------------

/** Pages of operations by cursor, optionally only the ones waiting for an answer. */
export function useTransactions(filter: TransactionsFilter) {
  const api = useApi();
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: [...TRANSACTIONS_KEY, filter],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const page = await api.transactions({ cursor: pageParam, ...filter });
      // Only a first page says it; an older server says nothing, which is none.
      if (pageParam === undefined) client.setQueryData<TransactionFilterName[]>(TRANSACTION_FILTERS_KEY, page.filters ?? []);
      return page;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/**
 * Every operation under a filter, all its pages in one answer (task Н2): what the sorting of «Без категории» counts
 * and goes through. A page that fails fails the whole, so a count is never of a part. Null: nothing to ask for.
 */
export function useAllTransactions(filter: TransactionsFilter | null, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: [...TRANSACTIONS_KEY, "whole", filter],
    queryFn: async () => {
      const rows: TransactionDto[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.transactions({ cursor, ...filter! });
        rows.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return rows;
    },
    enabled: enabled && filter !== null,
  });
}

/** The filters of «Операции» the server is known to take (task Я8); none until a first page has said. Never asks itself. */
export function useTransactionFilters(): TransactionFilterName[] {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: TRANSACTION_FILTERS_KEY,
    queryFn: () => client.getQueryData<TransactionFilterName[]>(TRANSACTION_FILTERS_KEY) ?? [],
    enabled: false,
    staleTime: Infinity,
  });
  return data ?? [];
}

export function useEditTransaction() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ id, patch }: { id: number; patch: TransactionEdit }) =>
      api.editTransaction(id, patch),
    // A new type undoes an answer about where cash came from (Б21): the wallet and Binance may change too.
    onSuccess: () =>
      Promise.all([TRANSACTIONS_KEY, TODAY_KEY, CAPITAL_KEY, CASH_KEY, MANUAL_BALANCES_KEY, INSIGHTS_KEY].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

/**
 * What an exchange (task О1) reloads: everything an edit of a row's type does — the operations, the day, the capital,
 * the wallet, the balances of «Впереди», «Итоги» — and the limit calendar and the goals, which show a day's spending
 * and a place's balance.
 */
const EXCHANGE_RELOADS = [TRANSACTIONS_KEY, TODAY_KEY, CAPITAL_KEY, CASH_KEY, MANUAL_BALANCES_KEY, INSIGHTS_KEY, CALENDAR_KEY, GOALS_KEY];

/** «Обмен»: makes this one transfer an exchange, or gives its exchange another target, amount or mark. */
export function useSetExchange() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ id, input }: { id: number; input: ExchangeInput }) => api.setExchange(id, input),
    onSuccess: () => Promise.all(EXCHANGE_RELOADS.map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

/** The transfer is no exchange any more. */
export function useUndoExchange() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (id: number) => api.undoExchange(id),
    onSuccess: () => Promise.all(EXCHANGE_RELOADS.map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

export function useRecipient(counterKey: string) {
  const api = useApi();
  return useQuery({ queryKey: [...RECIPIENTS_KEY, counterKey], queryFn: () => api.recipient(counterKey) });
}

export function useLabelRecipient() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ counterKey, label }: { counterKey: string; label: RecipientLabelName }) => api.labelRecipient(counterKey, label),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: TRANSACTIONS_KEY }),
        invalidateToday(client),
        client.invalidateQueries({ queryKey: RECIPIENTS_KEY }),
        client.invalidateQueries({ queryKey: INSIGHTS_KEY }),
      ]),
  });
}

// --- settings -----------------------------------------------------------------

export function useSettings() {
  const api = useApi();
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: () => api.settings() });
}

/** The latest ledger check (task Б11), for one line in Settings; null when there is nothing to show. */
export function useLedgerCheck() {
  const api = useApi();
  return useQuery({ queryKey: LEDGER_CHECK_KEY, queryFn: () => api.ledgerCheck() });
}

/**
 * Saves a settings change. The screens change at once (Today's limit visual, the settings values)
 * and go back to what they were if the server refuses.
 */
export function useSaveSettings() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    // No tap (Н6): a setting changes on the screen at once, under the system's own switch or slider.
    mutationFn: (patch: SettingsPatch) => api.patchSettings(patch),
    onMutate: async (patch) => {
      await Promise.all([client.cancelQueries({ queryKey: TODAY_KEY }), client.cancelQueries({ queryKey: SETTINGS_KEY })]);
      const settings = client.getQueryData<SettingsDto>(SETTINGS_KEY);
      const today = client.getQueryData<TodayDto>(TODAY_KEY);
      if (settings) client.setQueryData<SettingsDto>(SETTINGS_KEY, { ...settings, ...patch });
      if (today && patch.limit_visual) client.setQueryData<TodayDto>(TODAY_KEY, { ...today, limitVisual: patch.limit_visual });
      return { settings, today };
    },
    onError: (_error, _patch, previous) => {
      if (previous?.settings) client.setQueryData(SETTINGS_KEY, previous.settings);
      if (previous?.today) client.setQueryData(TODAY_KEY, previous.today);
    },
    onSuccess: (saved) => client.setQueryData(SETTINGS_KEY, saved),
    onSettled: () => invalidateToday(client),
  });
}

/** What a lifestyle cap means, from the server, requested only after the value stops changing. */
export function useCapPreview(cap: number | null) {
  const api = useApi();
  const [settled, setSettled] = useState<number | null>(cap);
  useEffect(() => {
    if (cap === null || cap === settled) return;
    const t = setTimeout(() => setSettled(cap), PREVIEW_DELAY_MS);
    return () => clearTimeout(t);
  }, [cap, settled]);
  const query = useQuery({
    queryKey: [...CAP_PREVIEW_KEY, settled],
    queryFn: () => api.previewSettings(settled!),
    enabled: settled !== null,
    placeholderData: (previous) => previous,
  });
  return { data: query.data, stale: query.isPlaceholderData || (cap !== null && cap !== settled), failed: query.isError };
}

export function useTaxPayments() {
  const api = useApi();
  return useQuery({ queryKey: PAYMENTS_KEY, queryFn: () => api.payments(), select: (all) => all.filter((p) => p.kind === "tax") });
}

/** A change to the plan shows on its lists, on Today and in what the limit preview leaves. */
function usePlanMutation<V>(mutationFn: (vars: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: () =>
      Promise.all(
        [TODAY_KEY, CAPITAL_KEY, PAYMENTS_KEY, RECURRING_KEY, EXPECTED_INCOMES_KEY, INCOME_EVENTS_KEY, CAP_PREVIEW_KEY].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
}

export function usePayments() {
  const api = useApi();
  return useQuery({ queryKey: PAYMENTS_KEY, queryFn: () => api.payments() });
}

export function useRecurring() {
  const api = useApi();
  return useQuery({ queryKey: RECURRING_KEY, queryFn: () => api.recurring() });
}

export function useExpectedIncomes() {
  const api = useApi();
  return useQuery({ queryKey: EXPECTED_INCOMES_KEY, queryFn: () => api.expectedIncomes() });
}

export function useIncomeEvents() {
  const api = useApi();
  return useQuery({ queryKey: INCOME_EVENTS_KEY, queryFn: () => api.incomeEvents() });
}

export function useCreateIncome() {
  const api = useApi();
  return usePlanMutation((input: ExpectedIncomeInput) => api.createExpectedIncome(input));
}

export function usePatchIncome() {
  const api = useApi();
  return usePlanMutation(({ id, patch }: { id: number; patch: ExpectedIncomePatch }) => api.patchExpectedIncome(id, patch));
}

export function useDeleteIncome() {
  const api = useApi();
  return usePlanMutation((id: number) => api.deleteExpectedIncome(id));
}

export function useCreateRecurring() {
  const api = useApi();
  return usePlanMutation((input: RecurringInput) => api.createRecurring(input));
}

export function usePatchRecurring() {
  const api = useApi();
  return usePlanMutation(({ id, patch }: { id: number; patch: RecurringPatch }) => api.patchRecurring(id, patch));
}

export function useDeleteRecurring() {
  const api = useApi();
  return usePlanMutation((id: number) => api.deleteRecurring(id));
}

/** A monthly payment made one-off (ЯВ22). */
export function useMakeOneOff() {
  const api = useApi();
  return usePlanMutation(({ id, input }: { id: number; input: MakeOneOffInput }) => api.makeOneOff(id, input));
}

/** A one-off payment made monthly (ЯВ22). */
export function useMakeMonthly() {
  const api = useApi();
  return usePlanMutation(({ id, input }: { id: number; input: MakeMonthlyInput }) => api.makeMonthly(id, input));
}

export function usePatchPayment() {
  const api = useApi();
  return usePlanMutation(({ id, patch }: { id: number; patch: ScheduledPaymentPatch }) => api.patchPayment(id, patch));
}

export function useDeletePayment() {
  const api = useApi();
  return usePlanMutation((id: number) => api.deletePayment(id));
}

export function useCreateInstallment() {
  const api = useApi();
  return usePlanMutation((input: InstallmentInput) => api.createInstallment(input));
}

export function usePatchInstallment() {
  const api = useApi();
  return usePlanMutation(({ name, patch }: { name: string; patch: InstallmentPatch }) => api.patchInstallment(name, patch));
}

export function useDeleteInstallment() {
  const api = useApi();
  return usePlanMutation((name: string) => api.deleteInstallment(name));
}

export function useCreatePayment() {
  const api = useApi();
  return usePlanMutation((input: ScheduledPaymentInput) => api.createPayment(input));
}

export function useMarkPaid() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (id: number) => api.markPaid(id),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: PAYMENTS_KEY }), invalidateToday(client), client.invalidateQueries({ queryKey: CAP_PREVIEW_KEY })]),
  });
}

export function useLoanHistory() {
  const api = useApi();
  return useQuery({ queryKey: LOANS_KEY, queryFn: () => api.loanHistory() });
}

/** A loan change shows on Today, in the loan history and in what the limit preview leaves. */
function useLoanMutation<V>(mutationFn: (vars: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: () =>
      Promise.all([
        invalidateToday(client),
        client.invalidateQueries({ queryKey: LOANS_KEY }),
        client.invalidateQueries({ queryKey: CAP_PREVIEW_KEY }),
      ]),
  });
}

export function useCreateLoan() {
  const api = useApi();
  return useLoanMutation((input: LoanInput) => api.createLoan(input));
}

export function useDeleteLoan() {
  const api = useApi();
  return useLoanMutation((id: number) => api.deleteLoan(id));
}

export function useRepayOldLoans() {
  const api = useApi();
  return useLoanMutation<void>(() => api.repayOldLoans());
}

export function useRepayLoan() {
  const api = useApi();
  return useLoanMutation(({ id, input }: { id: number; input: LoanRepayInput }) => api.repayLoan(id, input));
}

/** «Вернуть до» set or cleared (Б7): the limit moves with it. */
export function usePatchLoan() {
  const api = useApi();
  return useLoanMutation(({ id, input }: { id: number; input: LoanPatch }) => api.patchLoan(id, input));
}

export function useGoals() {
  const api = useApi();
  return useQuery({ queryKey: GOALS_KEY, queryFn: () => api.goals() });
}

/** Goal changes show on the list and on Today's cards. */
function useGoalMutation<V>(mutationFn: (vars: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: GOALS_KEY }), invalidateToday(client)]),
  });
}

export function useCreateGoal() {
  const api = useApi();
  return useGoalMutation((input: GoalInput) => api.createGoal(input));
}

export function usePatchGoal() {
  const api = useApi();
  return useGoalMutation(({ id, patch }: { id: number; patch: GoalPatch }) => api.patchGoal(id, patch));
}

export function useDeleteGoal() {
  const api = useApi();
  return useGoalMutation((id: number) => api.deleteGoal(id));
}

// --- cash wallet ---------------------------------------------------------------------
export function useCash() {
  const api = useApi();
  return useQuery({ queryKey: CASH_KEY, queryFn: () => api.cash() });
}

/** Cash moves the wallet, the day's spending and the list; an exchange of USDC for cash moves Binance too (Б22). */
function useCashMutation<V>(mutationFn: (vars: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: CASH_KEY }),
        invalidateToday(client),
        client.invalidateQueries({ queryKey: TRANSACTIONS_KEY }),
        client.invalidateQueries({ queryKey: CALENDAR_KEY }),
        client.invalidateQueries({ queryKey: INSIGHTS_KEY }),
        client.invalidateQueries({ queryKey: MANUAL_BALANCES_KEY }),
      ]),
  });
}

export function useStartCash() {
  const api = useApi();
  return useCashMutation((input: CashStartInput) => api.startCash(input));
}

export function useAddCashOperation() {
  const api = useApi();
  return useCashMutation((input: CashOperationInput) => api.addCashOperation(input));
}

export function usePatchCashOperation() {
  const api = useApi();
  return useCashMutation(({ id, patch }: { id: number; patch: CashOperationPatch }) => api.patchCashOperation(id, patch));
}

export function useDeleteCashOperation() {
  const api = useApi();
  return useCashMutation((id: number) => api.deleteCashOperation(id));
}

export function useCountCash() {
  const api = useApi();
  return useCashMutation((amount: number) => api.countCash(amount));
}

export function useDepositFromWallet() {
  const api = useApi();
  return useCashMutation((transactionId: number) => api.depositFromWallet(transactionId));
}

/** A new answer to «Откуда наличные?»: the wallet, Binance, the income and the day's limit may all change. */
export function useChangeDepositAnswer() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ id, answer }: { id: number; answer: CashDepositAnswerName }) => api.changeDepositAnswer(id, answer),
    onSuccess: () =>
      Promise.all(
        [CASH_KEY, TODAY_KEY, CAPITAL_KEY, TRANSACTIONS_KEY, MANUAL_BALANCES_KEY, INCOME_EVENTS_KEY, CALENDAR_KEY, INSIGHTS_KEY, CAP_PREVIEW_KEY].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

/** A planned payment paid in cash: the payment closes and the wallet goes down. */
export function usePayFromWallet() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (paymentId: number) => api.payFromWallet(paymentId),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: CASH_KEY }),
        invalidateToday(client),
        client.invalidateQueries({ queryKey: PAYMENTS_KEY }),
        client.invalidateQueries({ queryKey: TRANSACTIONS_KEY }),
        client.invalidateQueries({ queryKey: CAP_PREVIEW_KEY }),
      ]),
  });
}

// --- paying with operations, the card at another bank, rules -----------------------------
export function usePaymentCandidates(paymentId: number) {
  const api = useApi();
  return useQuery({ queryKey: [...PAYMENTS_KEY, paymentId, "candidates"], queryFn: () => api.paymentCandidates(paymentId) });
}

/** The chosen operations become the payment: the day's spending, the list and the wallet change. */
export function usePayWith() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ paymentId, transactionIds }: { paymentId: number; transactionIds: number[] }) => api.payWith(paymentId, transactionIds),
    onSuccess: () =>
      Promise.all(
        [CASH_KEY, TODAY_KEY, CAPITAL_KEY, PAYMENTS_KEY, TRANSACTIONS_KEY, CALENDAR_KEY, INSIGHTS_KEY, CAP_PREVIEW_KEY].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
}

/** «Это оплата?» answered no: the pair is not asked again; nothing about money changes. */
export function useDismissPaymentMatch() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: ({ paymentId, transactionId }: { paymentId: number; transactionId: number }) => api.dismissPaymentMatch(paymentId, transactionId),
    onSuccess: () => invalidateToday(client),
  });
}

export function useAnswerCashCard() {
  const api = useApi();
  return useCashMutation(({ id, answer }: { id: number; answer: CashCardAnswer }) => api.answerCashCard(id, answer));
}

export function useSetCardCash() {
  const api = useApi();
  return useCashMutation(({ id, amount }: { id: number; amount: number }) => api.setCardCash(id, amount));
}

export const RULES_KEY = ["rules"] as const;

/** How many rows "apply to similar" would change for this type (or the row's own). */
export function useSimilarCount(id: number, type: TxTypeDto | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({ queryKey: [...TRANSACTIONS_KEY, id, "similar", type ?? null], queryFn: () => api.similarCount(id, type), enabled });
}

export function useRules() {
  const api = useApi();
  return useQuery({ queryKey: RULES_KEY, queryFn: () => api.rules() });
}

/** A deleted rule gives its rows back to automatic recognition: the list, the day and the questions change. */
export function useDeleteRule() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (id: number) => api.deleteRule(id),
    onSuccess: () =>
      Promise.all(
        [RULES_KEY, TODAY_KEY, CAPITAL_KEY, TRANSACTIONS_KEY, CALENDAR_KEY, INSIGHTS_KEY, CASH_KEY, PAYMENTS_KEY].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
}

// --- categories (В5) ------------------------------------------------------------------
export const CATEGORIES_KEY = ["categories"] as const;

/** The owner's categories in order; null from an older server, which keeps the built-in list. */
export function useCategories() {
  const api = useApi();
  return useQuery({ queryKey: CATEGORIES_KEY, queryFn: () => api.categories() });
}

/** For names and icons: undefined while loading or after an error, null from an older server — all fall back. */
export function useCategoryList(): CategoryList {
  return useCategories().data;
}

/**
 * The categories offered first for an operation with none (task Н2): the most used of this month and the one before,
 * which is what «Итоги» can say. With `load` the two months are asked for if they are not known; without it the answer
 * is made of what is known already, so a window opens with its chips at once and asks for nothing.
 */
export function useFrequentCategories(load: boolean): string[] {
  const list = useCategoryList();
  const current = useInsights(undefined, load).data;
  const before = useInsights(monthBefore(kyivDate().slice(0, 7)), load).data;
  return frequentCategories(list, [current, before]);
}

/**
 * A change to the list shows wherever a category is named: the operations, «Итоги», the rules. A deleted one also
 * moves its operations and rules to «Без категории».
 */
function useCategoryMutation<V, R>(mutationFn: (vars: V) => Promise<R>, onSaved?: (result: R, client: QueryClient) => void) {
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn,
    onSuccess: (result: R) => {
      onSaved?.(result, client);
      return Promise.all([CATEGORIES_KEY, TRANSACTIONS_KEY, INSIGHTS_KEY, RULES_KEY].map((queryKey) => client.invalidateQueries({ queryKey })));
    },
  });
}

export function useCreateCategory() {
  const api = useApi();
  // The new category is at the end of the list at once, so its chip is there before the list comes back.
  return useCategoryMutation(
    (input: CategoryInput) => api.createCategory(input),
    (created, client) => client.setQueryData<CategoryDto[] | null>(CATEGORIES_KEY, (list) => (list ? [...list, created] : list)),
  );
}

export function usePatchCategory() {
  const api = useApi();
  return useCategoryMutation(({ key, patch }: { key: string; patch: CategoryPatch }) => api.patchCategory(key, patch));
}

export function useDeleteCategory() {
  const api = useApi();
  return useCategoryMutation((key: string) => api.deleteCategory(key));
}

/** A new order shows at once and goes back if the server refuses it. */
export function useReorderCategories() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    // No tap (Н6): the new order shows at once, before the server answers.
    mutationFn: (keys: string[]) => api.reorderCategories(keys),
    onMutate: async (keys: string[]) => {
      await client.cancelQueries({ queryKey: CATEGORIES_KEY });
      const before = client.getQueryData<CategoryDto[] | null>(CATEGORIES_KEY);
      if (before) {
        const byKey = new Map(before.map((c) => [c.key, c]));
        client.setQueryData(CATEGORIES_KEY, keys.map((k) => byKey.get(k)).filter((c): c is CategoryDto => c !== undefined));
      }
      return { before };
    },
    onError: (_e, _keys, ctx) => {
      if (ctx?.before) client.setQueryData(CATEGORIES_KEY, ctx.before);
    },
    onSuccess: (saved) => client.setQueryData(CATEGORIES_KEY, saved),
    onSettled: () => Promise.all([CATEGORIES_KEY, INSIGHTS_KEY].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

/**
 * How many operations a category has, asked at the moment the deletion is confirmed, so the question never shows
 * before the number has come; null when the server does not say or the request fails.
 */
export function useCategoryCount(): (key: string) => Promise<number | null> {
  const api = useApi();
  const client = useQueryClient();
  return async (key) => {
    try {
      return await client.fetchQuery({
        queryKey: [...TRANSACTIONS_KEY, "category-count", key],
        queryFn: async () => (await api.transactions({ group: "all", category: key })).summary?.count ?? null,
        staleTime: 0,
      });
    } catch {
      return null;
    }
  };
}

// --- observations (В7) ----------------------------------------------------------------
export const OBSERVATION_KEY = ["observation"] as const;
/** Which observation this app has already marked shown, `date:kind:category`: one mark a day, not one per render. */
const OBSERVATION_SHOWN_KEY = ["observation-shown"] as const;

/** Today's observation, said in «Итоги» (task Н1д) and over «Операции», or null (none, or an older server). */
export function useObservation(enabled = true) {
  const api = useApi();
  return useQuery({ queryKey: OBSERVATION_KEY, queryFn: () => api.observation(), enabled });
}

/**
 * Tells the server «Итоги» showed `ref` on `date`, once. A 409 means today's observation is another one by now: the
 * line must not keep the old one, so it is asked for again.
 */
export function useMarkObservationShown(): (date: string, ref: ObservationRef) => void {
  const api = useApi();
  const client = useQueryClient();
  const mutation = useMutation({
    // No tap (Н6): the app sends this by itself, the person did nothing.
    mutationFn: (ref: ObservationRef) => api.observationShown(ref),
    onSuccess: (o: ObservationDto | null) => client.setQueryData(OBSERVATION_KEY, o),
    onError: (e: unknown) => {
      // Not marked: the next showing tries again.
      client.setQueryData(OBSERVATION_SHOWN_KEY, null);
      if (e instanceof ApiError && e.status === 409) return client.invalidateQueries({ queryKey: OBSERVATION_KEY });
    },
  });
  return (date, ref) => {
    const mark = `${date}:${ref.kind}:${ref.category ?? ""}`;
    if (client.getQueryData(OBSERVATION_SHOWN_KEY) === mark) return;
    client.setQueryData(OBSERVATION_SHOWN_KEY, mark);
    mutation.mutate(ref);
  };
}

/** «Не показывать такое»: the observation is gone from «Итоги» and from over «Операции». */
export function useDismissObservation() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    meta: HAPTIC,
    mutationFn: (ref: ObservationRef) => api.dismissObservation(ref),
    // Today's observation is gone at once (the server has none once it is dismissed), then asked for again.
    onSuccess: () => {
      client.setQueryData(OBSERVATION_KEY, null);
      return client.invalidateQueries({ queryKey: OBSERVATION_KEY });
    },
  });
}
