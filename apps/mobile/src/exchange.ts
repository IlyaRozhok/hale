// «Обмен» (task О1): which rows can be one, what is sent and how it reads. No native imports: runs in node tests.
import type { ExchangeInput, TransactionDto, TransferExchangeDto } from "@hale/contracts";
import { formatMoney, formatOriginal, parseBalance } from "./format";

/**
 * Whether «Обмен» is offered for this row: what the server would not refuse, as far as a row says it. An older
 * server sends no `exchangeTo` at all and has no such action, so nothing is offered.
 *
 * The server takes an exchange for `person_transfer` and `own_transfer` (EXCHANGEABLE_TYPES in
 * apps/api/src/domain/exchange.ts) but refuses a transfer between the person's own accounts here (422), and a row
 * does not say it is one. So an `own_transfer` is offered only when the person answered «Мой счёт» about the
 * recipient — an account elsewhere — and not when the row is «Перевод между своими счетами» with no such answer: that one could
 * never be saved. A row that is an exchange already always keeps its way to change and undo it.
 */
export function canExchange(tx: TransactionDto): boolean {
  if (tx.exchangeTo === undefined) return false;
  if (tx.amount >= 0 || tx.manual || tx.accountKind === "cash" || tx.accountKind === "jar" || tx.paymentName !== null) return false;
  if (tx.exchangeTo !== null) return true;
  return tx.type === "person_transfer" || (tx.type === "own_transfer" && tx.recipientLabel === "own_account");
}

/** Where the value came: the cash wallet, or one account kept by hand. */
export type ExchangeChoice = { target: "cash" } | { target: "manual"; balanceId: number };

/** The largest amount the server takes (exchangeInput in the contract), in minor units. */
const MAX_RECEIVED = 100_000_000_00;

/**
 * The request for an exchange. «Уже учтено» is named only when it is on and only for an account: a server from
 * before the mark refuses a body that names it, and the server refuses it for cash.
 */
export function exchangeBody(choice: ExchangeChoice, received: number, alreadyCounted: boolean): ExchangeInput {
  if (choice.target === "cash") return { target: "cash", received };
  return { target: "manual", balanceId: choice.balanceId, received, ...(alreadyCounted ? { alreadyCounted: true } : {}) };
}

/**
 * Whether the request differs from the exchange the row has. The same one is never sent: turning «уже учтено» on and
 * back off must leave a balance the person has edited since exactly as it is.
 */
export function exchangeChanged(kept: TransferExchangeDto | null, body: ExchangeInput): boolean {
  if (kept === null) return true;
  return (
    kept.target !== body.target ||
    kept.balanceId !== (body.balanceId ?? null) ||
    kept.received !== body.received ||
    (kept.alreadyCounted === true) !== (body.alreadyCounted === true)
  );
}

/** Whole phrases, so they can be translated as they are. */
const TITLE = "Обмен · {name}";
const RECEIVED = "→ {amount}";
const RECEIVED_CASH = "→ {amount} наличными";
const CARD_LINE = "Обмен: {name}, {amount}";

const receivedAmount = (e: TransferExchangeDto): string => formatOriginal(e.received, e.currency);

/** The list row's title: «Обмен · Solana». */
export const exchangeTitle = (e: TransferExchangeDto): string => TITLE.replace("{name}", e.name);

/** What came, under the amount given: «→ 100 $», «→ 1 500 ₴ наличными». */
export const exchangeReceivedLine = (e: TransferExchangeDto): string =>
  (e.target === "cash" ? RECEIVED_CASH : RECEIVED).replace("{amount}", receivedAmount(e));

/** The exchange in the transfer's card: «Обмен: Solana, 100 $». */
export const exchangeCardLine = (e: TransferExchangeDto): string => CARD_LINE.replace("{name}", e.name).replace("{amount}", receivedAmount(e));

/** What was given, without a minus: an exchange is not money that left. */
export const exchangeGiven = (tx: TransactionDto): string =>
  tx.amountUah !== null ? formatMoney(Math.abs(tx.amountUah)) : formatOriginal(Math.abs(tx.amount), tx.currency);

const RECEIVED_FIELDS = new Map([
  ["UAH", "Сколько пришло, ₴"],
  ["USD", "Сколько пришло, $"],
  ["EUR", "Сколько пришло, €"],
]);

/** The amount field by the target's currency; a rarer currency goes by its code. */
export const receivedFieldLabel = (currency: string): string => RECEIVED_FIELDS.get(currency) ?? `Сколько пришло, ${currency}`;

/** The amount received as typed («100», «99,5», «1 500.25») in minor units; null unless it is above zero and within what the server takes. */
export function parseReceived(text: string): number | null {
  const minor = parseBalance(text);
  return minor !== null && minor > 0 && minor <= MAX_RECEIVED ? minor : null;
}

/** A kept amount as the person would type it: 10000 -> "100", 9950 -> "99,50". */
export const receivedText = (minor: number): string =>
  minor % 100 === 0 ? String(minor / 100) : `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, "0")}`;
