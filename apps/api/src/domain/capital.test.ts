import type { OwnMoneyItemDto } from "@hale/contracts";
import { describe, expect, it } from "vitest";
import { capitalItems, capitalParts, capitalTotal } from "./capital";

const NOTHING = { cards: 0, fop: 0, binance: 0, cash: 0, setAside: 0, creditUsed: 0, loans: 0 };

describe("capitalTotal", () => {
  it("is own money of every kind plus money set aside", () => {
    expect(capitalTotal({ ...NOTHING, cards: 1_000_000, fop: 300_000, binance: 415_000, cash: 50_000, setAside: 2_000_000 })).toBe(3_765_000);
  });

  it("takes off what is owed on open loans", () => {
    expect(capitalTotal({ ...NOTHING, cards: 1_000_000, loans: 200_000 })).toBe(800_000);
  });

  it("takes the used credit off once: it is already inside the cards' money, which goes below zero by it", () => {
    // A card with ₴30,000 of credit limit and ₴25,000 on it: own money is −₴5,000, ₴5,000 of the limit is used.
    expect(capitalTotal({ ...NOTHING, cards: -500_000, fop: 300_000, creditUsed: 500_000 })).toBe(-200_000);
  });

  it("a card with a ₴30,000 limit and ₴20,000 on it, ₴5,000 set aside and ₴2,000 owed on a loan: −₴7,000, the card's debt counted once", () => {
    // Own money is balance less credit limit: 20,000 − 30,000 = −₴10,000. The ₴10,000 of used credit is that same debt.
    const own = 2_000_000 - 3_000_000;
    const p = capitalParts({
      cardsMoney: own, fopMoney: 0, binanceMoney: 0, cash: 0,
      items: [{ kind: "black", name: "Чёрная карта", own, source: "account" }],
      setAside: [{ kind: "manual", name: "Депозит", own: 500_000, source: "manual" }],
      loans: [{ remaining: 200_000 }],
    });
    expect(p).toEqual({ cards: -1_000_000, fop: 0, binance: 0, cash: 0, setAside: 500_000, creditUsed: 1_000_000, loans: 200_000 });
    expect(capitalTotal(p)).toBe(-1_000_000 + 500_000 - 200_000);
    // Not ₴10,000 lower: the used credit does not enter the total a second time.
    expect(capitalTotal(p)).not.toBe(-1_000_000 + 500_000 - 200_000 - p.creditUsed);
  });

  it("can be negative, and is zero with nothing", () => {
    expect(capitalTotal({ ...NOTHING, cards: 100_000, loans: 300_000 })).toBe(-200_000);
    expect(capitalTotal(NOTHING)).toBe(0);
  });
});

describe("capitalParts", () => {
  const item = (own: number, source: "account" | "manual" | "cash" = "account") => ({ kind: "black", name: "x", own, source });

  it("splits own money by kind as the limit counts it: the wallet comes out of the cards' slot", () => {
    const p = capitalParts({ cardsMoney: 1_250_000, fopMoney: 300_000, binanceMoney: 415_000, cash: 250_000, items: [], setAside: [], loans: [] });
    expect(p).toEqual({ ...NOTHING, cards: 1_000_000, fop: 300_000, binance: 415_000, cash: 250_000 });
    expect(p.cards + p.cash + p.fop + p.binance).toBe(1_250_000 + 300_000 + 415_000);
  });

  it("adds up what is set aside and what is still owed on each open loan", () => {
    const p = capitalParts({
      cardsMoney: 0, fopMoney: 0, binanceMoney: 0, cash: 0, items: [],
      setAside: [item(2_000_000), item(77_700, "manual")],
      loans: [{ remaining: 200_000 }, { remaining: 50_000 }, { remaining: 0 }],
    });
    expect(p.setAside).toBe(2_077_700);
    expect(p.loans).toBe(250_000);
  });

  it("the used credit is how far bank accounts are below zero; places above zero and places kept by hand do not count", () => {
    const p = capitalParts({
      cardsMoney: -400_000, fopMoney: 0, binanceMoney: 0, cash: 0,
      items: [item(-500_000), item(-20_000), item(120_000), item(-999, "manual")],
      setAside: [], loans: [],
    });
    expect(p.creditUsed).toBe(520_000);
    expect(p.cards).toBe(-400_000);
  });

  it("keeps every figure in whole kopecks", () => {
    const p = capitalParts({ cardsMoney: 100.4, fopMoney: 0.6, binanceMoney: 0, cash: 0, items: [], setAside: [item(10.5)], loans: [{ remaining: 1.2 }] });
    for (const v of Object.values(p)) expect(Number.isInteger(v)).toBe(true);
  });
});

describe("capitalItems", () => {
  it("lists the places by group with their hryvnias and nothing else of the rows", () => {
    // The rows as `GET /today` lists them, with everything they carry.
    const own: OwnMoneyItemDto[] = [{ kind: "black", name: "Чёрная карта", own: -500_000, creditLimit: 3_000_000, id: 7, source: "account", countsAsOwn: true }];
    const aside: OwnMoneyItemDto[] = [{ kind: "manual", name: "Депозит", own: 4_150_000, currency: "USD", amount: 100_000, id: 3, source: "manual", countsAsOwn: false }];
    expect(capitalItems(own, aside)).toEqual([
      { group: "own", kind: "black", name: "Чёрная карта", uah: -500_000 },
      { group: "setAside", kind: "manual", name: "Депозит", uah: 4_150_000 },
    ]);
  });
});
