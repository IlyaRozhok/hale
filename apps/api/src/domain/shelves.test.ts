import { describe, expect, it } from "vitest";
import { type CapitalParts, capitalTotal } from "./capital";
import { shelves } from "./shelves";

const NOTHING: CapitalParts = { cards: 0, fop: 0, binance: 0, cash: 0, setAside: 0, creditUsed: 0, loans: 0 };
const ownOf = (p: CapitalParts) => p.cards + p.fop + p.binance + p.cash;

/** The two identities of the owner's answer «13А», in whole kopecks. */
function expectAddsUp(free: number, capital: CapitalParts) {
  const s = shelves({ free, capital });
  // The shelves divide the money on the accounts: own money plus what is set aside.
  expect(s.free + s.promised + s.setAside).toBe(ownOf(capital) + capital.setAside);
  // «Мои деньги» is less by what is left of the loans taken, and by nothing else.
  expect(s.free + s.promised + s.setAside - s.capital.loans).toBe(s.capital.total);
  expect(s.capital.total).toBe(capitalTotal(capital));
  for (const n of [s.free, s.promised, s.setAside, s.capital.total]) expect(Number.isSafeInteger(n)).toBe(true);
  return s;
}

describe("shelves (СБ1)", () => {
  // The one point of the PR's table: ₴84,000 of own money, of which ₴52,600 is promised; ₴120,000 set aside; ₴12,000
  // left of a loan taken.
  const point: CapitalParts = { cards: 5_400_000, fop: 1_800_000, binance: 900_000, cash: 300_000, setAside: 12_000_000, creditUsed: 0, loans: 1_200_000 };

  it("divides the money on the accounts into free, promised and set aside", () => {
    const s = expectAddsUp(3_140_000, point);
    expect(s).toEqual({
      free: 3_140_000,
      promised: 8_400_000 - 3_140_000,
      setAside: 12_000_000,
      capital: { ...point, total: 8_400_000 + 12_000_000 - 1_200_000 },
    });
  });

  it("free money is the figure given, untouched; promised is own money less it", () => {
    const s = shelves({ free: 123_457, capital: { ...NOTHING, cards: 1_000_001 } });
    expect(s.free).toBe(123_457);
    expect(s.promised).toBe(1_000_001 - 123_457);
  });

  it("takes own money, set aside and the loans from the one set of parts it is given: a later moment's parts move all of them together", () => {
    const later: CapitalParts = { ...point, cards: point.cards - 250_000 };
    const before = expectAddsUp(3_140_000, point);
    const after = expectAddsUp(3_140_000 - 250_000, later);
    expect(after.free).toBe(before.free - 250_000);
    expect(after.promised).toBe(before.promised);
    expect(after.capital.total).toBe(before.capital.total - 250_000);
  });

  it("without loans the three shelves add up to «Мои деньги»", () => {
    const s = expectAddsUp(3_140_000, { ...point, loans: 0 });
    expect(s.free + s.promised + s.setAside).toBe(s.capital.total);
  });

  it("free money below zero stays below zero, and promised is then more than own money", () => {
    // ₴10,000 of own money, ₴25,000 promised before the income: ₴15,000 short.
    const capital = { ...NOTHING, cards: 1_000_000, setAside: 400_000 };
    const s = expectAddsUp(-1_500_000, capital);
    expect(s.free).toBe(-1_500_000);
    expect(s.promised).toBe(2_500_000);
    expect(s.setAside).toBe(400_000);
  });

  it("own money below zero: a card in its credit limit, with a payment ahead", () => {
    // ₴20,000 on a card with a ₴30,000 limit: own money is −₴10,000; ₴4,000 is due before the income.
    const capital = { ...NOTHING, cards: -1_000_000, creditUsed: 1_000_000, setAside: 500_000, loans: 200_000 };
    const s = expectAddsUp(-1_400_000, capital);
    expect(s.promised).toBe(400_000);
    // The used credit is inside own money already: it is not taken off again.
    expect(s.capital.total).toBe(-1_000_000 + 500_000 - 200_000);
  });

  it("own money below zero with nothing promised: free money is all of it, promised is zero", () => {
    const s = expectAddsUp(-1_000_000, { ...NOTHING, cards: -1_000_000, creditUsed: 1_000_000 });
    expect(s.promised).toBe(0);
    expect(s.setAside).toBe(0);
    expect(s.capital.total).toBe(-1_000_000);
  });

  it("with nothing set aside the third shelf is zero and the first two are own money", () => {
    const s = expectAddsUp(700_000, { ...NOTHING, cards: 900_000, cash: 100_000 });
    expect(s.setAside).toBe(0);
    expect(s.free + s.promised).toBe(1_000_000);
    expect(s.capital.total).toBe(1_000_000);
  });

  it("with no money at all every figure is zero", () => {
    expect(shelves({ free: 0, capital: NOTHING })).toEqual({ free: 0, promised: 0, setAside: 0, capital: { ...NOTHING, total: 0 } });
  });

  it("the loans left are the capital's, whatever the limit counts as borrowed: a loan the limit no longer reserves still lowers «Мои деньги»", () => {
    // Nothing promised (free money is all of own money), yet ₴5,000 of a loan is still owed.
    const s = expectAddsUp(1_000_000, { ...NOTHING, cards: 1_000_000, loans: 500_000 });
    expect(s.promised).toBe(0);
    expect(s.capital.loans).toBe(500_000);
    expect(s.capital.total).toBe(500_000);
  });
});
