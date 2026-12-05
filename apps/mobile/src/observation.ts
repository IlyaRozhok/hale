import type { ObservationDto, ObservationRef } from "@hale/contracts";
import { dayMonthLong, formatMoney } from "./format";
import { categoryName, type CategoryList } from "./labels";

/**
 * Today's observation (task В7) in words, for the two places that say it: the line at the top of «Итоги» (task Н1д)
 * and the card over the list of «Операции». It is not a phrase of «Сегодня» any more, so it lives apart from `dayPhrase`.
 */

/** Which observation it is, as the server is told it was shown or dismissed; null for an incomplete spike. */
export function observationRef(o: ObservationDto): ObservationRef | null {
  if (o.kind === "subscriptions") return { kind: "subscriptions", category: null };
  return o.category === null ? null : { kind: "spike", category: o.category };
}

/** A month's spike right after the 1st («с начала декабря» on the 2nd) reads oddly: it waits until the 4th. */
const EARLY_MONTH_DAYS = 3;

/**
 * The observation as a whole phrase (task В7): what was spent and what is usual, never «больше» or «слишком».
 * Null when there is nothing to say well: a month's spike in the first days of the month, or missing figures.
 */
export function observationText(o: ObservationDto, categories: CategoryList, today: string): string | null {
  if (o.kind === "subscriptions") return o.amount === null ? null : `На этой неделе спишутся подписки: около ${formatMoney(o.amount)}.`;
  if (o.category === null || o.spent === null || o.usual === null) return null;
  const name = categoryName(o.category, categories);
  if (o.period === "week") return `${name} за неделю ${formatMoney(o.spent)}. Обычно около ${formatMoney(o.usual)}.`;
  if (Number(today.slice(8, 10)) <= EARLY_MONTH_DAYS) return null;
  // The month in the genitive, «ноября», from the span's first day.
  const month = dayMonthLong(o.from).split(" ")[1];
  return `${name} с начала ${month} ${formatMoney(o.spent)}. Обычно к этому дню около ${formatMoney(o.usual)}.`;
}
