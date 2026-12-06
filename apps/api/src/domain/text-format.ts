/**
 * How the server writes dates and card numbers inside the texts it assembles (questions, bad cases,
 * notifications), the same way the app writes them (`shortDate`, `cardTransferTitle` in apps/mobile/src/format.ts).
 */

/*
 * How an amount is written (task Ф1, the owner's decision of 6 December 2026): whole units with a space between
 * thousands, then a space and the currency's sign — «212 400 ₴», «−1 410 ₴». A minus is the real «−» and stands
 * before the number. Another currency goes the same way, its sign or its code after the number: «2 100 $»,
 * «2 100 USDC». The app writes amounts the same way in `apps/mobile/src/format.ts`; the format is changed here alone
 * on the server. These are texts for a person: nothing may read an amount back out of one.
 */

/** The space inside an amount: a no-break space (U+00A0), so an amount is never split over two lines. */
const AMOUNT_SPACE = "\u00A0";
const SIGNS: Record<string, string> = { UAH: "₴", USD: "$", EUR: "€" };

/** Minor units as whole ones: 1032500 -> "10 325 ₴", 210000 of "USD" -> "2 100 $"; no minus where it rounds to zero. */
export function formatMoney(minor: number, currency = "UAH"): string {
  const whole = Math.round(Math.abs(minor) / 100);
  const number = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, AMOUNT_SPACE);
  return `${minor < 0 && whole > 0 ? "−" : ""}${number}${AMOUNT_SPACE}${SIGNS[currency] ?? currency}`;
}

const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

/** A Kyiv day as "6 дек"; a day of another year than `today` as "6 янв 2027". */
export function shortDate(iso: string, today: string): string {
  const date = `${Number(iso.slice(8, 10))} ${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}`;
  return iso.slice(0, 4) === today.slice(0, 4) ? date : `${date} ${iso.slice(0, 4)}`;
}

/** Only digits, asterisks and separators: a masked card number with no name attached. */
const MASKED_CARD = /^[\d*\s-]*\*[\d*\s-]*$/;

/** Whether a label is only a masked card number ("545708****4563", "**** 4563"). */
export function isMaskedCard(label: string): boolean {
  return MASKED_CARD.test(label.trim());
}

/** The last (up to four) digits after the stars of a masked card number; null for anything else. */
export function cardDigits(label: string): string | null {
  const text = label.trim();
  if (!MASKED_CARD.test(text)) return null;
  const digits = text.slice(text.lastIndexOf("*") + 1).replace(/\D/g, "");
  return digits === "" ? null : digits.slice(-4);
}

/** A masked card number as the app shows it: "545708****4563" -> "··4563"; null for anything else. */
export function cardDots(label: string): string | null {
  const digits = cardDigits(label);
  return digits === null ? null : `··${digits}`;
}
