import { describe, expect, it } from "vitest";
import {
  EXCHANGE_STORED_TYPE,
  type ExchangeRow,
  exchangeRefusal,
  exchangeAdds,
  exchangeTakeBack,
  exchangeWalletCash,
  raisedBalance,
  restoresExactly,
  sameExchange,
} from "./exchange";
import { type LedgerRow, ledgerEffect, walletChange } from "./ledger";

const row = (over: Partial<ExchangeRow> = {}): ExchangeRow => ({
  amount: -400_000,
  accountKind: "black",
  type: "person_transfer",
  internal: false,
  fromWallet: false,
  paysPlanned: false,
  exchanged: false,
  ...over,
});

describe("which operation can be an exchange", () => {
  it("an outgoing transfer to a person or to «my account» on a bank account", () => {
    expect(exchangeRefusal(row())).toBeNull();
    expect(exchangeRefusal(row({ type: "own_transfer" }))).toBeNull();
    for (const accountKind of ["black", "white", "fop", "other"] as const) expect(exchangeRefusal(row({ accountKind })), accountKind).toBeNull();
  });

  it("not money that came in, and not a zero row", () => {
    expect(exchangeRefusal(row({ amount: 400_000 }))).toBe("not_outgoing");
    expect(exchangeRefusal(row({ amount: 0 }))).toBe("not_outgoing");
  });

  it("not a row on the cash wallet or on a jar", () => {
    expect(exchangeRefusal(row({ accountKind: "cash" }))).toBe("account");
    expect(exchangeRefusal(row({ accountKind: "jar" }))).toBe("account");
  });

  it("not a purchase, a payment, a withdrawal, a loan or an untyped row", () => {
    for (const type of ["spend", "obligation", "tax", "debt_payment", "cash_out", "loan_out", "goal_contribution", null] as const) {
      expect(exchangeRefusal(row({ type })), String(type)).toBe("not_transfer");
    }
  });

  it("not a transfer whose other leg is on the person's own account here: that money is already counted there", () => {
    expect(exchangeRefusal(row({ type: "own_transfer", internal: true }))).toBe("internal");
  });

  it("not a row that pays a planned payment or was answered «Из кошелька»", () => {
    expect(exchangeRefusal(row({ paysPlanned: true }))).toBe("pays_planned");
    expect(exchangeRefusal(row({ type: "own_transfer", fromWallet: true }))).toBe("not_transfer");
  });

  it("a row that is an exchange already can be given another target or amount", () => {
    expect(exchangeRefusal(row({ type: EXCHANGE_STORED_TYPE, exchanged: true }))).toBeNull();
  });
});

describe("the limit: an exchange is no spending, like a transfer between own accounts", () => {
  const ledger = (over: Partial<LedgerRow> = {}): LedgerRow => ({
    type: EXCHANGE_STORED_TYPE, accountKind: "black", amountUah: -400_000, localDate: "2026-11-12", category: "own", ...over,
  });

  it("takes nothing from the day limit and is not on the «Траты» list, with a wallet or without one", () => {
    expect(EXCHANGE_STORED_TYPE).toBe("own_transfer");
    for (const cashStart of [null, "2026-11-01"]) {
      const e = ledgerEffect(ledger({ exchangeCash: 150_000 }), { cashStart });
      expect(e.limitSpend).toBe(0);
      expect(e.inSpendGroup).toBe(false);
    }
  });

  it("the same transfer left as it was takes its whole amount", () => {
    expect(ledgerEffect(ledger({ type: "person_transfer" }), { cashStart: null }).limitSpend).toBe(400_000);
  });
});

describe("the cash wallet: grows by what came, through the ledger's wallet change", () => {
  const ctx = { cashStart: "2026-11-10", cashStartedAt: Date.parse("2026-11-10T09:00:00Z") };
  const ledger = (over: Partial<LedgerRow> = {}): LedgerRow => ({
    type: EXCHANGE_STORED_TYPE, accountKind: "black", amountUah: -150_000, localDate: "2026-11-12",
    occurredAt: Date.parse("2026-11-12T10:00:00Z"), category: "own", exchangeCash: 150_000, ...over,
  });

  it("by exactly the cash received, whatever was given", () => {
    expect(walletChange(ledger(), ctx)).toBe(150_000);
    expect(walletChange(ledger({ amountUah: -400_000, exchangeCash: 360_000 }), ctx)).toBe(360_000);
  });

  it("not at all for an exchange into a balance kept by hand", () => {
    expect(exchangeWalletCash({ target: "cash", received: 150_000 })).toBe(150_000);
    expect(exchangeWalletCash({ target: "manual", received: 10_000 })).toBe(0);
    expect(walletChange(ledger({ exchangeCash: 0 }), ctx)).toBe(0);
  });

  it("not while there is no wallet, and not for a transfer from before the wallet started: its opening balance already holds that cash", () => {
    expect(walletChange(ledger(), { cashStart: null })).toBe(0);
    expect(walletChange(ledger({ localDate: "2026-11-09", occurredAt: Date.parse("2026-11-09T10:00:00Z") }), ctx)).toBe(0);
    // On the first day, before the moment of the start.
    expect(walletChange(ledger({ localDate: "2026-11-10", occurredAt: Date.parse("2026-11-10T08:00:00Z") }), ctx)).toBe(0);
    expect(walletChange(ledger({ localDate: "2026-11-10", occurredAt: Date.parse("2026-11-10T09:00:00Z") }), ctx)).toBe(150_000);
  });

  it("the transfer's own amount does not touch the wallet", () => {
    expect(walletChange(ledger({ exchangeCash: undefined }), ctx)).toBe(0);
  });
});

describe("a balance kept by hand: grows by what came, in its own currency", () => {
  it("is raised by the amount received", () => {
    expect(raisedBalance(50_000, 10_000)).toBe(60_000);
    expect(raisedBalance(0, 1)).toBe(1);
  });

  it("an undo takes off the same amount", () => {
    expect(exchangeTakeBack({ amount: 60_000, currency: "USD" }, { received: 10_000, currency: "USD" })).toEqual({ next: 50_000, taken: 10_000 });
  });

  it("never below zero: after the person lowered the balance by hand only what is there is taken", () => {
    expect(exchangeTakeBack({ amount: 4_000, currency: "USD" }, { received: 10_000, currency: "USD" })).toEqual({ next: 0, taken: 4_000 });
    expect(exchangeTakeBack({ amount: 0, currency: "USD" }, { received: 10_000, currency: "USD" })).toEqual({ next: 0, taken: 0 });
  });

  it("a hand edit upwards stays: only the exchange's own amount leaves", () => {
    expect(exchangeTakeBack({ amount: 75_000, currency: "USD" }, { received: 10_000, currency: "USD" })).toEqual({ next: 65_000, taken: 10_000 });
  });

  it("a balance that is gone, or was re-entered in another currency, is left alone", () => {
    expect(exchangeTakeBack(null, { received: 10_000, currency: "USD" })).toEqual({ next: null, taken: 0 });
    expect(exchangeTakeBack({ amount: 2_400_000, currency: "UAH" }, { received: 10_000, currency: "USD" })).toEqual({ next: 2_400_000, taken: 0 });
  });
});

describe("the same request twice", () => {
  const kept = { target: "manual" as const, balanceId: 3, received: 10_000, currency: "USD" };

  it("is the same exchange: nothing is added again", () => {
    expect(sameExchange(kept, { target: "manual", balanceId: 3, received: 10_000, currency: "USD" })).toBe(true);
    expect(sameExchange({ target: "cash", balanceId: null, received: 150_000, currency: "UAH" }, { target: "cash", balanceId: null, received: 150_000, currency: "UAH" })).toBe(true);
  });

  it("is the same exchange after the balance was re-entered in another currency: the exchange keeps the currency it was made in", () => {
    expect(sameExchange(kept, { ...kept, currency: "UAH" })).toBe(true);
  });

  it("another amount, target or balance is a change", () => {
    expect(sameExchange(kept, { ...kept, received: 9_000 })).toBe(false);
    expect(sameExchange(kept, { ...kept, balanceId: 4 })).toBe(false);
    expect(sameExchange(kept, { target: "cash", balanceId: null, received: 10_000, currency: "UAH" })).toBe(false);
    // The balance it went to was deleted since: asking for it again is a new exchange.
    expect(sameExchange({ ...kept, balanceId: null }, kept)).toBe(false);
  });
});

describe("what an exchange adds to its balance: the amount, once", () => {
  const kept = { target: "manual" as const, balanceId: 3, received: 10_000, currency: "USD" };

  it("a new exchange adds what came; cash adds nothing to any balance", () => {
    expect(exchangeAdds(null, kept)).toBe(10_000);
    expect(exchangeAdds(null, { target: "cash", balanceId: null, received: 150_000, currency: "UAH" })).toBe(0);
    expect(exchangeAdds(kept, { target: "cash", balanceId: null, received: 150_000, currency: "UAH" })).toBe(0);
  });

  it("another amount or another balance adds the new amount (the earlier one was taken back)", () => {
    expect(exchangeAdds(kept, { ...kept, received: 9_000 })).toBe(9_000);
    expect(exchangeAdds(kept, { ...kept, balanceId: 4, currency: "UAH", received: 400_000 })).toBe(400_000);
    expect(exchangeAdds({ target: "cash", balanceId: null, received: 150_000, currency: "UAH" }, kept)).toBe(10_000);
    // The balance it went to was deleted since: the one asked for now is another balance.
    expect(exchangeAdds({ ...kept, balanceId: null }, kept)).toBe(10_000);
  });

  it("the same balance, re-entered in another currency since: nothing is added — the figure entered by hand already holds this exchange", () => {
    // $100 went into the balance; it was then re-entered as 24,000 hryvnias. The earlier $100 cannot be taken back
    // from hryvnias (exchangeTakeBack), so a new amount added on top would count the one transfer twice.
    expect(exchangeTakeBack({ amount: 2_400_000, currency: "UAH" }, kept)).toEqual({ next: 2_400_000, taken: 0 });
    expect(exchangeAdds(kept, { ...kept, received: 400_000, currency: "UAH" })).toBe(0);
    expect(exchangeAdds(kept, { ...kept, received: 10_000, currency: "UAH" })).toBe(0);
  });
});

describe("what an undo gives the row back", () => {
  it("exactly what it was, when it was typed by hand alone or automatically", () => {
    expect(restoresExactly({ typeBefore: "person_transfer", ownerRuleIdBefore: null }, null, null)).toBe(true);
    // Typed by the owner before rules were marked (0030).
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: -1 }, null, null)).toBe(true);
  });

  it("exactly what it was, while the recipient's answer it was typed through still says the same", () => {
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: 7 }, { type: "own_transfer" }, null)).toBe(true);
  });

  it("not when that answer was changed or deleted since: the row is recognised afresh under the answers of now", () => {
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: 7 }, { type: "person_transfer" }, null)).toBe(false);
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: 7 }, null, null)).toBe(false);
  });

  it("not when the recipient was answered since the exchange and the answer gives another type, whatever stood behind the row before", () => {
    // Typed with no rule behind it (a weak name stores none, or a type by hand): the answer given since decides.
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: null }, null, { type: "person_transfer" })).toBe(false);
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: -1 }, null, { type: "person_transfer" })).toBe(false);
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: 7 }, { type: "own_transfer" }, { type: "spend" })).toBe(false);
  });

  it("an answer given since that says the same leaves the row exactly as it was", () => {
    expect(restoresExactly({ typeBefore: "own_transfer", ownerRuleIdBefore: null }, null, { type: "own_transfer" })).toBe(true);
  });
});
