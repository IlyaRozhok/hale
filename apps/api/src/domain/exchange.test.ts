import { describe, expect, it } from "vitest";
import {
  EXCHANGE_STORED_TYPE,
  type ExchangeRow,
  exchangeRefusal,
  type ExchangeFacts,
  exchangeAdds,
  exchangeMove,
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
  const kept = { target: "manual" as const, balanceId: 3, received: 10_000, currency: "USD", alreadyCounted: false };

  it("is the same exchange: nothing is added again", () => {
    expect(sameExchange(kept, { target: "manual", balanceId: 3, received: 10_000, currency: "USD", alreadyCounted: false })).toBe(true);
    expect(sameExchange({ target: "cash", balanceId: null, received: 150_000, currency: "UAH", alreadyCounted: false }, { target: "cash", balanceId: null, received: 150_000, currency: "UAH", alreadyCounted: false })).toBe(true);
  });

  it("is the same exchange after the balance was re-entered in another currency: the exchange keeps the currency it was made in", () => {
    expect(sameExchange(kept, { ...kept, currency: "UAH" })).toBe(true);
  });

  it("another amount, target or balance is a change", () => {
    expect(sameExchange(kept, { ...kept, received: 9_000 })).toBe(false);
    expect(sameExchange(kept, { ...kept, balanceId: 4 })).toBe(false);
    expect(sameExchange(kept, { target: "cash", balanceId: null, received: 10_000, currency: "UAH", alreadyCounted: false })).toBe(false);
    // The balance it went to was deleted since: asking for it again is a new exchange.
    expect(sameExchange({ ...kept, balanceId: null }, kept)).toBe(false);
  });

  it("«уже учтено» said or taken back is a change, though the target and the amount are the same", () => {
    expect(sameExchange(kept, { ...kept, alreadyCounted: true })).toBe(false);
    expect(sameExchange({ ...kept, alreadyCounted: true }, kept)).toBe(false);
    expect(sameExchange({ ...kept, alreadyCounted: true }, { ...kept, alreadyCounted: true })).toBe(true);
  });
});

describe("what an exchange adds to its balance: the amount, once", () => {
  const kept = { target: "manual" as const, balanceId: 3, received: 10_000, currency: "USD", alreadyCounted: false };

  it("a new exchange adds what came; cash adds nothing to any balance", () => {
    expect(exchangeAdds(null, kept)).toBe(10_000);
    expect(exchangeAdds(null, { target: "cash", balanceId: null, received: 150_000, currency: "UAH", alreadyCounted: false })).toBe(0);
    expect(exchangeAdds(kept, { target: "cash", balanceId: null, received: 150_000, currency: "UAH", alreadyCounted: false })).toBe(0);
  });

  it("another amount or another balance adds the new amount (the earlier one was taken back)", () => {
    expect(exchangeAdds(kept, { ...kept, received: 9_000 })).toBe(9_000);
    expect(exchangeAdds(kept, { ...kept, balanceId: 4, currency: "UAH", received: 400_000 })).toBe(400_000);
    expect(exchangeAdds({ target: "cash", balanceId: null, received: 150_000, currency: "UAH", alreadyCounted: false }, kept)).toBe(10_000);
    // The balance it went to was deleted since: the one asked for now is another balance.
    expect(exchangeAdds({ ...kept, balanceId: null }, kept)).toBe(10_000);
  });

  it("the same balance, re-entered in another currency since: nothing is added — the figure entered by hand already holds this exchange", () => {
    // $100 went into the balance; it was then re-entered as 24,000 hryvnias. The earlier $100 cannot be taken back
    // from hryvnias (exchangeTakeBack), so a new amount added on top would count the one transfer twice.
    expect(exchangeTakeBack({ amount: 2_400_000, currency: "UAH" }, kept)).toEqual({ next: 2_400_000, taken: 0 });
    expect(exchangeAdds(kept, { ...kept, received: 400_000, currency: "UAH", alreadyCounted: false })).toBe(0);
    expect(exchangeAdds(kept, { ...kept, received: 10_000, currency: "UAH", alreadyCounted: false })).toBe(0);
  });
});

// Task О1в. One transfer is counted once: `back` is what is asked back from the balance the kept exchange went to,
// `adds` what the balance asked for now gets. Invented figures: $100 into balance 3, $90 or 4 000 ₴ after a change.
describe("«уже учтено»: every way an exchange is made, changed and ended", () => {
  const A: ExchangeFacts = { target: "manual", balanceId: 3, received: 10_000, currency: "USD", alreadyCounted: false };
  const Aflag: ExchangeFacts = { ...A, alreadyCounted: true };
  const B: ExchangeFacts = { target: "manual", balanceId: 4, received: 400_000, currency: "UAH", alreadyCounted: false };
  const Bflag: ExchangeFacts = { ...B, alreadyCounted: true };
  const CASH: ExchangeFacts = { target: "cash", balanceId: null, received: 400_000, currency: "UAH", alreadyCounted: false };
  const less = (e: ExchangeFacts): ExchangeFacts => ({ ...e, received: 9_000 });

  const cases: [string, ExchangeFacts | null, ExchangeFacts | null, { back: number; adds: number }][] = [
    ["new, counted by the exchange", null, A, { back: 0, adds: 10_000 }],
    ["new, «уже учтено»: the balance is not raised", null, Aflag, { back: 0, adds: 0 }],
    ["new, cash: no balance is raised (the wallet is the sum of its changes)", null, CASH, { back: 0, adds: 0 }],
    ["another amount, both counted", A, less(A), { back: 10_000, adds: 9_000 }],
    ["false → true, the same amount: the earlier addition is taken back", A, Aflag, { back: 10_000, adds: 0 }],
    ["false → true with another amount", A, less(Aflag), { back: 10_000, adds: 0 }],
    ["true → false, the same amount: added now", Aflag, A, { back: 0, adds: 10_000 }],
    ["true → false with another amount", Aflag, less(A), { back: 0, adds: 9_000 }],
    ["another amount, both «уже учтено»: nothing moves", Aflag, less(Aflag), { back: 0, adds: 0 }],
    ["another balance, both counted", A, B, { back: 10_000, adds: 400_000 }],
    ["another balance, the new one «уже учтено»", A, Bflag, { back: 10_000, adds: 0 }],
    ["another balance, from one «уже учтено»: nothing to take back", Aflag, B, { back: 0, adds: 400_000 }],
    ["another balance, both «уже учтено»", Aflag, Bflag, { back: 0, adds: 0 }],
    ["to cash from a counted balance", A, CASH, { back: 10_000, adds: 0 }],
    ["to cash from one «уже учтено»", Aflag, CASH, { back: 0, adds: 0 }],
    ["from cash to a balance, counted", CASH, A, { back: 0, adds: 10_000 }],
    ["from cash to a balance, «уже учтено»", CASH, Aflag, { back: 0, adds: 0 }],
    ["undo, or a type given by hand: a counted one gives its amount back", A, null, { back: 10_000, adds: 0 }],
    ["undo, or a type given by hand: one «уже учтено» takes nothing off", Aflag, null, { back: 0, adds: 0 }],
    ["undo of a cash exchange", CASH, null, { back: 0, adds: 0 }],
    // The same balance re-entered in another currency since (the rule of exchangeAdds): the hand's figure holds the transfer.
    ["re-entered in another currency, counted → counted: nothing is added", A, { ...A, currency: "UAH", received: 400_000 }, { back: 10_000, adds: 0 }],
    ["re-entered in another currency, counted → «уже учтено»", A, { ...Aflag, currency: "UAH", received: 400_000 }, { back: 10_000, adds: 0 }],
    // The kept one added nothing, so the rule above has nothing to protect: the owner now says it is NOT counted yet.
    ["re-entered in another currency, «уже учтено» → counted: added", Aflag, { ...A, currency: "UAH", received: 400_000 }, { back: 0, adds: 400_000 }],
  ];
  it.each(cases)("%s", (_name, kept, asked, move) => {
    expect(exchangeMove(kept, asked)).toEqual(move);
  });

  it("a chain of changes leaves on each balance exactly what the exchange that stands added, and nothing once it is undone", () => {
    // The balances as the service moves them: `back` leaves the kept one's balance, `adds` comes to the asked one's.
    const chain = [A, Aflag, less(A), B, Bflag, CASH, Aflag, A, less(Aflag), B, null];
    const held: Record<number, number> = { 3: 50_000, 4: 1_000_000 };
    let kept: ExchangeFacts | null = null;
    for (const asked of chain) {
      const move = exchangeMove(kept, asked);
      if (kept !== null && kept.balanceId !== null) {
        held[kept.balanceId] = exchangeTakeBack({ amount: held[kept.balanceId]!, currency: kept.currency }, { received: move.back, currency: kept.currency }).next!;
      }
      if (asked !== null && asked.balanceId !== null) held[asked.balanceId] = raisedBalance(held[asked.balanceId]!, move.adds);
      kept = asked;
      const want: Record<number, number> = { 3: 50_000, 4: 1_000_000 };
      if (kept !== null && kept.balanceId !== null && !kept.alreadyCounted) want[kept.balanceId] = want[kept.balanceId]! + kept.received;
      expect(held, JSON.stringify(asked)).toEqual(want);
    }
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
