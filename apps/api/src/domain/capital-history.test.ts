import { describe, expect, it } from "vitest";
import { capitalTotal, type CapitalParts } from "./capital";
import { type HistoryInput, backfillDays, restoreCapital } from "./capital-history";

const NOTHING: CapitalParts = { cards: 0, fop: 0, binance: 0, cash: 0, setAside: 0, creditUsed: 0, loans: 0 };
const TODAY = "2026-11-05";
const BLACK = { id: 1, kind: "black", currency: "UAH", own: true };
const FOP = { id: 2, kind: "fop", currency: "UAH", own: true };
const JAR = { id: 3, kind: "jar", currency: "UAH", own: false };

const input = (over: Partial<HistoryInput>): HistoryInput => ({
  anchor: { date: TODAY, parts: NOTHING },
  days: ["2026-11-02", "2026-11-03", "2026-11-04"],
  accounts: [],
  moves: [],
  cashByDay: [],
  rates: [],
  loans: [],
  ...over,
});
const by = (days: { date: string; parts: CapitalParts }[]) => Object.fromEntries(days.map((d) => [d.date, d.parts]));

describe("restoreCapital: cards and the fop account", () => {
  it("a past day's money is the balance of now less everything that happened after that day: spends and incomes over several days", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 1_000_000, fop: 400_000 } },
        accounts: [{ ...BLACK, net: 1_000_000 }, { ...FOP, net: 400_000 }],
        moves: [
          { accountId: 1, date: "2026-11-05", amount: -50_000 }, // spent today
          { accountId: 1, date: "2026-11-04", amount: -120_000 },
          { accountId: 1, date: "2026-11-03", amount: 700_000 }, // an income
          { accountId: 2, date: "2026-11-04", amount: 300_000 },
          { accountId: 1, date: "2026-11-01", amount: -999 }, // before every day asked for: changes nothing
        ],
      }),
    );
    expect(days.map((d) => d.date)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    expect(by(days)).toMatchObject({
      "2026-11-04": { cards: 1_050_000, fop: 400_000 },
      "2026-11-03": { cards: 1_170_000, fop: 100_000 },
      "2026-11-02": { cards: 470_000, fop: 100_000 },
    });
  });

  it("an operation belongs to its own Kyiv day: the day's figure is the end of that day, the day before does not have it yet", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 500_000 } },
        accounts: [{ ...BLACK, net: 500_000 }],
        // 00:30 in Kyiv on 4 November is still 3 November in UTC: the server stores it under 4 November.
        moves: [{ accountId: 1, date: "2026-11-04", amount: -100_000 }],
      }),
    );
    expect(by(days)).toMatchObject({ "2026-11-04": { cards: 500_000 }, "2026-11-03": { cards: 600_000 } });
  });

  it("a transfer between own accounts moves money between the kinds and leaves the total as it was", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 800_000, fop: 200_000 } },
        accounts: [{ ...BLACK, net: 800_000 }, { ...FOP, net: 200_000 }],
        moves: [
          { accountId: 2, date: "2026-11-04", amount: -300_000 },
          { accountId: 1, date: "2026-11-04", amount: 300_000 },
        ],
      }),
    );
    expect(by(days)).toMatchObject({ "2026-11-04": { cards: 800_000, fop: 200_000 }, "2026-11-03": { cards: 500_000, fop: 500_000 } });
    expect(days.map((d) => capitalTotal(d.parts))).toEqual([1_000_000, 1_000_000, 1_000_000]);
  });

  it("a credit card going below zero: own money is under zero by the used credit, counted once in the total", () => {
    // Balance less credit limit now: ₴2,000. Yesterday ₴7,000 came in; before that the card was ₴5,000 into its limit.
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 200_000 } },
        accounts: [{ ...BLACK, net: 200_000 }],
        moves: [
          { accountId: 1, date: "2026-11-04", amount: 700_000 },
          { accountId: 1, date: "2026-11-03", amount: -600_000 },
        ],
      }),
    );
    expect(by(days)).toMatchObject({
      "2026-11-04": { cards: 200_000, creditUsed: 0 },
      "2026-11-03": { cards: -500_000, creditUsed: 500_000 },
      "2026-11-02": { cards: 100_000, creditUsed: 0 },
    });
    expect(capitalTotal(by(days)["2026-11-03"]!)).toBe(-500_000);
  });

  it("the used credit is each account's own: one card under zero is not hidden by money on another", () => {
    const white = { id: 4, kind: "white", currency: "UAH", own: true };
    const days = restoreCapital(
      input({
        days: ["2026-11-04"],
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 1_000_000 } },
        accounts: [{ ...BLACK, net: 100_000 }, { ...white, net: 900_000 }],
        moves: [{ accountId: 1, date: "2026-11-05", amount: 400_000 }],
      }),
    );
    expect(days[0]!.parts).toMatchObject({ cards: 600_000, creditUsed: 300_000 });
  });

  it("a jar and a switched-off account are money set aside; a switched-off account's debt stays in own money", () => {
    const off = { id: 5, kind: "other", currency: "UAH", own: false };
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 1_000_000, setAside: 500_000 + 200_000 } },
        accounts: [{ ...BLACK, net: 1_000_000 }, { ...JAR, net: 500_000 }, { ...off, net: 200_000 }],
        moves: [
          // ₴3,000 went from the card into the jar yesterday.
          { accountId: 1, date: "2026-11-04", amount: -300_000 },
          { accountId: 3, date: "2026-11-04", amount: 300_000 },
          // The switched-off card was ₴1,000 under zero until ₴3,000 came onto it on 3 November.
          { accountId: 5, date: "2026-11-03", amount: 300_000 },
        ],
      }),
    );
    expect(by(days)).toMatchObject({
      "2026-11-04": { cards: 1_000_000, setAside: 700_000, creditUsed: 0 },
      "2026-11-03": { cards: 1_300_000, setAside: 400_000, creditUsed: 0 },
      "2026-11-02": { cards: 1_200_000, setAside: 200_000, creditUsed: 100_000 },
    });
  });
});

describe("restoreCapital: the cash wallet", () => {
  it("is what the wallet's changes add up to by the end of the day: withdrawals, cash spends, cash received, and nothing before it started", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 600_000, cash: 250_000 } },
        accounts: [{ ...BLACK, net: 600_000 }],
        // The card side of the withdrawal of 4 November.
        moves: [{ accountId: 1, date: "2026-11-04", amount: -200_000 }],
        cashByDay: [
          { date: "2026-11-03", amount: 100_000 }, // the opening balance
          { date: "2026-11-04", amount: 200_000 - 80_000 }, // taken from an ATM, some of it spent
          { date: "2026-11-05", amount: 30_000 }, // received today
        ],
      }),
    );
    expect(by(days)).toMatchObject({
      "2026-11-04": { cash: 220_000, cards: 600_000 },
      "2026-11-03": { cash: 100_000, cards: 800_000 },
      "2026-11-02": { cash: 0, cards: 800_000 },
    });
  });
});

describe("restoreCapital: the anchor is a real day", () => {
  it("only what happened between the day and the anchor day is taken off the anchor's figures: later operations do not count", () => {
    const days = restoreCapital(
      input({
        // The earliest real row is of 5 November; the command runs later, when the card holds other money.
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 1_000_000, fop: 50_000, cash: 40_000 } },
        accounts: [{ ...BLACK, net: 300_000 }, { ...FOP, net: 50_000 }],
        moves: [
          { accountId: 1, date: "2026-11-07", amount: -700_000 }, // after the anchor day
          { accountId: 1, date: "2026-11-04", amount: -100_000 },
        ],
        cashByDay: [{ date: "2026-11-03", amount: 40_000 }, { date: "2026-11-08", amount: -15_000 }],
      }),
    );
    expect(by(days)).toMatchObject({
      "2026-11-04": { cards: 1_000_000, fop: 50_000, cash: 40_000 },
      "2026-11-03": { cards: 1_100_000, cash: 40_000 },
      "2026-11-02": { cards: 1_100_000, cash: 0 },
    });
  });

  it("a difference between the real row and what the operations give stays as it is: the days join the real row without a step", () => {
    // The row says ₴10,000, the operations would give ₴9,000 (a balance corrected by the bank, say).
    const days = restoreCapital(
      input({
        days: ["2026-11-04"],
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 1_000_000 } },
        accounts: [{ ...BLACK, net: 900_000 }],
        moves: [{ accountId: 1, date: "2026-11-05", amount: -20_000 }],
      }),
    );
    expect(days[0]!.parts.cards).toBe(1_020_000);
  });
});

describe("restoreCapital: what cannot be restored is carried back and named", () => {
  it("Binance and balances kept by hand keep the anchor's value on every day", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 100_000, binance: 415_000, setAside: 2_000_000 + 500_000 } },
        accounts: [{ ...BLACK, net: 100_000 }, { ...JAR, net: 500_000 }],
        moves: [{ accountId: 3, date: "2026-11-04", amount: 500_000 }],
      }),
    );
    // The jar's ₴5,000 is restored; the ₴20,000 kept by hand inside the set-aside money is carried.
    expect(by(days)).toMatchObject({
      "2026-11-04": { binance: 415_000, setAside: 2_500_000 },
      "2026-11-03": { binance: 415_000, setAside: 2_000_000 },
    });
    for (const d of days) expect(d.carried).toEqual(["binance", "setAsideManual"]);
  });

  it("a currency account is counted at the rate of the day; a day before the first stored rate takes the earliest one and says so", () => {
    const usd = { id: 6, kind: "black", currency: "USD", own: true };
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 420_000 } },
        accounts: [{ ...usd, net: 10_000 }],
        moves: [{ accountId: 6, date: "2026-11-04", amount: 5_000 }],
        rates: [
          { currency: "USD", date: "2026-11-03", rate: 40 },
          { currency: "USD", date: "2026-11-04", rate: 41 },
          { currency: "USD", date: "2026-11-05", rate: 42 },
        ],
      }),
    );
    expect(by(days)).toMatchObject({
      "2026-11-04": { cards: 410_000 }, // $100 at 41
      "2026-11-03": { cards: 200_000 }, // $50 at 40
      "2026-11-02": { cards: 200_000 }, // $50 at the earliest rate there is
    });
    expect(days.map((d) => d.carried)).toEqual([
      ["binance", "setAsideManual", "fxRate"],
      ["binance", "setAsideManual"],
      ["binance", "setAsideManual"],
    ]);
  });

  it("a day with no rate that day takes the last one before it; a currency with no rate at all counts as nothing, as on «Сегодня»", () => {
    const usd = { id: 6, kind: "black", currency: "USD", own: true };
    const eur = { id: 7, kind: "white", currency: "EUR", own: true };
    const days = restoreCapital(
      input({
        days: ["2026-11-04"],
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 400_000 } },
        accounts: [{ ...usd, net: 10_000 }, { ...eur, net: 10_000 }],
        rates: [{ currency: "USD", date: "2026-11-02", rate: 40 }],
      }),
    );
    expect(days[0]).toMatchObject({ parts: { cards: 400_000 }, carried: ["binance", "setAsideManual"] });
  });
});

describe("restoreCapital: loans", () => {
  const loan = { amount: 500_000, repaidAmount: 0, receivedOn: "2026-10-20", repaidAt: null, repaidDateUnknown: false };

  it("a loan is owed from the day it was taken; the day before, neither the debt nor its money is there", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: { ...NOTHING, cards: 800_000, loans: 500_000 } },
        accounts: [{ ...BLACK, net: 800_000 }],
        moves: [{ accountId: 1, date: "2026-11-04", amount: 500_000 }],
        loans: [{ ...loan, receivedOn: "2026-11-04" }],
      }),
    );
    expect(by(days)).toMatchObject({ "2026-11-04": { cards: 800_000, loans: 500_000 }, "2026-11-03": { cards: 300_000, loans: 0 } });
    expect(days.map((d) => capitalTotal(d.parts))).toEqual([300_000, 300_000, 300_000]);
  });

  it("a loan repaid later was owed in full until the Kyiv day it was repaid", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: NOTHING },
        // 00:30 in Kyiv on 4 November.
        loans: [{ ...loan, repaidAmount: 500_000, repaidAt: new Date("2026-11-03T22:30:00Z") }],
      }),
    );
    expect(by(days)).toMatchObject({ "2026-11-04": { loans: 0 }, "2026-11-03": { loans: 500_000 }, "2026-11-02": { loans: 500_000 } });
  });

  it("an open loan is owed by what is left of it now: when its parts were repaid is not stored", () => {
    const days = restoreCapital(
      input({ anchor: { date: TODAY, parts: { ...NOTHING, loans: 300_000 } }, loans: [{ ...loan, repaidAmount: 200_000 }] }),
    );
    expect(days.map((d) => d.parts.loans)).toEqual([300_000, 300_000, 300_000]);
  });

  it("a loan closed with no known day is not counted on any day; one overpaid counts as nothing owed", () => {
    const days = restoreCapital(
      input({
        anchor: { date: TODAY, parts: NOTHING },
        loans: [
          { ...loan, repaidAmount: 500_000, repaidAt: new Date("2026-11-04T10:00:00Z"), repaidDateUnknown: true },
          { ...loan, repaidAmount: 600_000 },
        ],
      }),
    );
    expect(days.map((d) => d.parts.loans)).toEqual([0, 0, 0]);
  });

  it("with a real anchor only the change since the day is applied, and what is owed never goes below zero", () => {
    const days = restoreCapital(
      input({
        // The real row held ₴5,000 owed; ₴2,000 of it was repaid after that day, and another loan was taken on 4 November.
        anchor: { date: TODAY, parts: { ...NOTHING, loans: 500_000 + 100_000 } },
        loans: [{ ...loan, repaidAmount: 200_000 }, { ...loan, amount: 100_000, receivedOn: "2026-11-04" }],
      }),
    );
    expect(by(days)).toMatchObject({ "2026-11-04": { loans: 600_000 }, "2026-11-03": { loans: 500_000 } });

    const none = restoreCapital(input({ anchor: { date: TODAY, parts: NOTHING }, loans: [{ ...loan, receivedOn: "2026-11-04" }] }));
    expect(none.map((d) => d.parts.loans)).toEqual([0, 0, 0]);
  });
});

describe("backfillDays", () => {
  const base = { anchor: "2026-11-05", trackingStart: "2026-11-01", earliestOperation: "2026-10-01", maxDays: 400 };

  it("goes back to the day tracking began, oldest first, and stops before the anchor day", () => {
    expect(backfillDays(base)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]);
  });

  it("does not go earlier than the earliest stored operation", () => {
    expect(backfillDays({ ...base, earliestOperation: "2026-11-03" })).toEqual(["2026-11-03", "2026-11-04"]);
    expect(backfillDays({ ...base, earliestOperation: null })).toEqual([]);
    expect(backfillDays({ ...base, earliestOperation: "2026-11-05" })).toEqual([]);
  });

  it("a number of days shortens it and never lengthens it", () => {
    expect(backfillDays({ ...base, days: 2 })).toEqual(["2026-11-03", "2026-11-04"]);
    expect(backfillDays({ ...base, days: 100 })).toHaveLength(4);
  });

  it("with the anchor day the span is never longer than the longest one the graph can ask for", () => {
    const days = backfillDays({ ...base, trackingStart: "2024-01-01", earliestOperation: "2024-01-01" });
    expect(days).toHaveLength(399);
    expect(days[0]).toBe("2025-10-02");
    expect(backfillDays({ ...base, trackingStart: "2024-01-01", earliestOperation: "2024-01-01", maxDays: 3 })).toEqual(["2026-11-03", "2026-11-04"]);
  });
});
