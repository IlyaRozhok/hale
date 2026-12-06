import { describe, expect, it } from "vitest";
import type { TransactionDto, TransferExchangeDto } from "@hale/contracts";
import {
  canExchange,
  exchangeBody,
  exchangeCardLine,
  exchangeChanged,
  exchangeGiven,
  exchangeReceivedLine,
  exchangeTitle,
  parseReceived,
  receivedFieldLabel,
  receivedText,
} from "./exchange";

const transfer = (over: Partial<TransactionDto> = {}): TransactionDto => ({
  id: 5,
  occurredAt: "2026-12-05T10:00:00.000Z",
  localDate: "2026-12-05",
  description: "Перевод на карту",
  amount: -400_000,
  amountUah: -400_000,
  fxRate: null,
  currency: "UAH",
  type: "person_transfer",
  category: "transfer",
  hold: false,
  needsLabel: true,
  recipientLabel: null,
  counterKey: "fedcba9876543210",
  counterName: "Олег К.",
  accountKind: "black",
  manual: false,
  cashOut: null,
  paymentName: null,
  exchangeTo: null,
  ...over,
});

const solana = (over: Partial<TransferExchangeDto> = {}): TransferExchangeDto => ({
  target: "manual",
  balanceId: 9,
  name: "Solana",
  received: 10_000,
  currency: "USD",
  counted: true,
  alreadyCounted: false,
  ...over,
});
const cash = (over: Partial<TransferExchangeDto> = {}): TransferExchangeDto => ({
  target: "cash",
  balanceId: null,
  name: "Наличные",
  received: 150_000,
  currency: "UAH",
  counted: true,
  ...over,
});

describe("canExchange: the rows the server takes an exchange for", () => {
  it("an outgoing transfer to a person, or one answered «Это мой счёт», from a bank account", () => {
    expect(canExchange(transfer())).toBe(true);
    expect(canExchange(transfer({ type: "own_transfer", needsLabel: false, recipientLabel: "own_account" }))).toBe(true);
  });

  it("an older server, which says nothing about exchanges on a row, is never asked for one", () => {
    const old = transfer();
    delete old.exchangeTo;
    expect(canExchange(old)).toBe(false);
  });

  it("not money coming in, not a wallet or jar row, not a purchase, not a row that paid a planned payment", () => {
    expect(canExchange(transfer({ amount: 400_000, amountUah: 400_000, type: "person_in" }))).toBe(false);
    expect(canExchange(transfer({ accountKind: "cash", manual: true }))).toBe(false);
    expect(canExchange(transfer({ accountKind: "jar", type: "own_transfer" }))).toBe(false);
    expect(canExchange(transfer({ type: "spend" }))).toBe(false);
    expect(canExchange(transfer({ type: null }))).toBe(false);
    expect(canExchange(transfer({ paymentName: "Аренда" }))).toBe(false);
  });

  // The server refuses a transfer between the person's own accounts here (422): offering it would be a dead end.
  it("not a transfer between own accounts that carries no «Это мой счёт» answer", () => {
    expect(canExchange(transfer({ type: "own_transfer", category: "own", needsLabel: false }))).toBe(false);
    expect(canExchange(transfer({ type: "own_transfer", category: "own", needsLabel: false, recipientLabel: "skip" }))).toBe(false);
  });

  it("a row that is an exchange already can be changed, whatever its type and answer", () => {
    expect(canExchange(transfer({ type: "own_transfer", exchangeTo: solana() }))).toBe(true);
    expect(canExchange(transfer({ type: "own_transfer", recipientLabel: "skip", exchangeTo: cash() }))).toBe(true);
  });
});

describe("exchangeBody: what is sent", () => {
  it("cash carries no account and never the «уже учтено» mark", () => {
    expect(exchangeBody({ target: "cash" }, 150_000, true)).toEqual({ target: "cash", received: 150_000 });
  });

  it("an account kept by hand carries its id; the mark is named only when it is on", () => {
    expect(exchangeBody({ target: "manual", balanceId: 9 }, 10_000, false)).toEqual({ target: "manual", balanceId: 9, received: 10_000 });
    expect(exchangeBody({ target: "manual", balanceId: 9 }, 10_000, true)).toEqual({ target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true });
  });
});

describe("exchangeChanged: whether a request would change anything", () => {
  it("the same target, amount and mark change nothing", () => {
    expect(exchangeChanged(solana(), { target: "manual", balanceId: 9, received: 10_000 })).toBe(false);
    expect(exchangeChanged(solana({ alreadyCounted: true }), { target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true })).toBe(false);
    expect(exchangeChanged(cash(), { target: "cash", received: 150_000 })).toBe(false);
  });

  it("an older server's exchange without the mark reads as not marked", () => {
    const old = solana();
    delete old.alreadyCounted;
    expect(exchangeChanged(old, { target: "manual", balanceId: 9, received: 10_000 })).toBe(false);
    expect(exchangeChanged(old, { target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true })).toBe(true);
  });

  it("another amount, account, target or mark is a change; so is anything for a new exchange or a deleted account", () => {
    expect(exchangeChanged(solana(), { target: "manual", balanceId: 9, received: 9_000 })).toBe(true);
    expect(exchangeChanged(solana(), { target: "manual", balanceId: 10, received: 10_000 })).toBe(true);
    expect(exchangeChanged(solana(), { target: "cash", received: 10_000 })).toBe(true);
    expect(exchangeChanged(solana({ alreadyCounted: true }), { target: "manual", balanceId: 9, received: 10_000 })).toBe(true);
    expect(exchangeChanged(null, { target: "cash", received: 150_000 })).toBe(true);
    expect(exchangeChanged(solana({ balanceId: null, counted: false }), { target: "manual", balanceId: 10, received: 10_000 })).toBe(true);
  });
});

describe("the texts of an exchange", () => {
  it("the row's title and what came, cash named as cash", () => {
    expect(exchangeTitle(solana())).toBe("Обмен · Solana");
    expect(exchangeReceivedLine(solana())).toBe("→ 100 $");
    expect(exchangeTitle(cash())).toBe("Обмен · Наличные");
    expect(exchangeReceivedLine(cash())).toBe("→ 1 500 ₴ наличными");
  });

  it("what came keeps its cents when there are any", () => {
    expect(exchangeReceivedLine(solana({ received: 9_950 }))).toBe("→ 99,50 $");
  });

  it("the card's line names the target and the amount", () => {
    expect(exchangeCardLine(solana())).toBe("Обмен: Solana, 100 $");
    expect(exchangeCardLine(cash())).toBe("Обмен: Наличные, 1 500 ₴");
  });

  it("what was given has no minus: hryvnias, or the account's own currency when no rate was known", () => {
    expect(exchangeGiven(transfer())).toBe("4 000 ₴");
    expect(exchangeGiven(transfer({ amount: -10_000, amountUah: null, currency: "USD" }))).toBe("100 $");
  });

  it("the amount field is named with the target's currency", () => {
    expect(receivedFieldLabel("UAH")).toBe("Сколько пришло, ₴");
    expect(receivedFieldLabel("USD")).toBe("Сколько пришло, $");
    expect(receivedFieldLabel("EUR")).toBe("Сколько пришло, €");
    expect(receivedFieldLabel("PLN")).toBe("Сколько пришло, PLN");
  });
});

describe("the amount received as typed", () => {
  it("reads a decimal comma or point; nothing for zero, a minus, empty or malformed text", () => {
    expect(parseReceived("100")).toBe(10_000);
    expect(parseReceived("99,5")).toBe(9_950);
    expect(parseReceived("1 500.25")).toBe(150_025);
    expect(parseReceived("0")).toBeNull();
    expect(parseReceived("-5")).toBeNull();
    expect(parseReceived("")).toBeNull();
    expect(parseReceived("1,2,3")).toBeNull();
  });

  it("nothing above what the server takes", () => {
    expect(parseReceived("100000000")).toBe(100_000_000_00);
    expect(parseReceived("100000000,01")).toBeNull();
  });

  it("a kept amount is written back the way it is typed, with a comma", () => {
    expect(receivedText(10_000)).toBe("100");
    expect(receivedText(9_950)).toBe("99,50");
    expect(parseReceived(receivedText(9_905))).toBe(9_905);
  });
});
