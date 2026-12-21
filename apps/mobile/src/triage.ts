// Sorting the operations with no category (task Н2): which categories are offered first and which operation comes
// next. No native imports: runs in node tests.
import type { InsightsMonthDto, TransactionDto } from "@hale/contracts";
import { categoryChoices, type CategoryList } from "./labels";

/** The server's key of «Без категории»; an empty category means the same. */
export const UNCATEGORIZED = "uncategorized";
export const isUncategorized = (category: string | null): boolean => category === null || category === UNCATEGORIZED;

/** Never offered as a frequent category, on any server. */
const SYSTEM: readonly string[] = [UNCATEGORIZED, "refund"];
/** How many categories stand at once before «Все». */
export const FREQUENT = 5;

/** "2026-01" -> "2025-12". */
export function monthBefore(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

type MonthCounts = { categories: readonly Pick<InsightsMonthDto["categories"][number], "category" | "count">[] } | null | undefined;

/**
 * The five categories used most over the months given, by the number of operations; equal ones, and those never used,
 * go in the order of the list, so little or no data still gives five. Only live categories, never a system one.
 */
export function frequentCategories(list: CategoryList, months: readonly MonthCounts[]): string[] {
  const system = new Set([...SYSTEM, ...(list ?? []).filter((c) => c.system).map((c) => c.key)]);
  const counts = new Map<string, number>();
  for (const month of months) for (const c of month?.categories ?? []) counts.set(c.category, (counts.get(c.category) ?? 0) + c.count);
  return categoryChoices(list)
    .map((c) => c.key)
    .filter((key) => !system.has(key))
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
    .slice(0, FREQUENT);
}

/**
 * The place of the next operation to sort, from `from` on: one the server still has with no category. `left` is what
 * it has now, undefined while not known: then every row counts as left. The queue's length when there is none.
 */
export function nextPlace(queue: readonly TransactionDto[], from: number, left: readonly TransactionDto[] | undefined): number {
  if (!left) return Math.min(from, queue.length);
  const ids = new Set(left.map((t) => t.id));
  const at = queue.findIndex((t, i) => i >= from && ids.has(t.id));
  return at === -1 ? queue.length : at;
}

/**
 * Whether «Всегда так для …?» is worth asking about the row at `at`: another one still ahead in the queue is of the
 * same counterparty and direction. One the server leaves alone then is not counted: it pays a planned payment, or it
 * is a withdrawal. A cash wallet row is changed in the wallet and makes no rule.
 */
export function hasSimilarAhead(queue: readonly TransactionDto[], at: number, left: readonly TransactionDto[] | undefined): boolean {
  const row = queue[at];
  if (!row || row.manual || row.type === null) return false;
  const ids = left && new Set(left.map((t) => t.id));
  return queue
    .slice(at + 1)
    .some(
      (t) =>
        t.counterKey === row.counterKey &&
        Math.sign(t.amount) === Math.sign(row.amount) &&
        t.paymentName === null &&
        (t.type !== "cash_out" || row.type === "cash_out") &&
        (!ids || ids.has(t.id)),
    );
}
