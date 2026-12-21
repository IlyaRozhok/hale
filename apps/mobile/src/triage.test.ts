import { describe, expect, it } from "vitest";
import type { CategoryDto, TransactionDto } from "@hale/contracts";
import { frequentCategories, hasSimilarAhead, isUncategorized, monthBefore, nextPlace } from "./triage";

const cat = (key: string, system = false): CategoryDto => ({ key, name: key, icon: "circle", system });
const LIST = [cat("groceries"), cat("cafe"), cat("transport"), cat("home"), cat("leisure"), cat("c_cat"), cat("refund", true), cat("uncategorized", true)];
const month = (counts: Record<string, number>) => ({ categories: Object.entries(counts).map(([category, count]) => ({ category, count })) });
const tx = (id: number, over: Partial<TransactionDto> = {}) =>
  ({ id, counterKey: "a", amount: -100, type: "spend", category: null, paymentName: null, manual: false, ...over }) as TransactionDto;

describe("frequent categories (Н2)", () => {
  it("ranks by the operations of both months together", () => {
    const months = [month({ c_cat: 3, cafe: 4 }), month({ c_cat: 9, leisure: 5, cafe: 1 })];
    expect(frequentCategories(LIST, months)).toEqual(["c_cat", "cafe", "leisure", "groceries", "transport"]);
  });

  it("fills up from the order of the list when there is little or no data", () => {
    expect(frequentCategories(LIST, [month({ c_cat: 1 }), null])).toEqual(["c_cat", "groceries", "cafe", "transport", "home"]);
    expect(frequentCategories(LIST, [undefined, undefined])).toEqual(["groceries", "cafe", "transport", "home", "leisure"]);
  });

  it("never offers a system category or one that is not in the list any more", () => {
    const months = [month({ uncategorized: 50, refund: 40, gone: 30, transfer: 20, cafe: 1 })];
    expect(frequentCategories(LIST, months)).toEqual(["cafe", "groceries", "transport", "home", "leisure"]);
  });

  it("an older server or a list not loaded: the built-in order, without the system ones", () => {
    for (const list of [null, undefined]) {
      expect(frequentCategories(list, [month({ health: 2, refund: 9 })])).toEqual(["health", "groceries", "cafe", "transport", "subscriptions"]);
    }
  });

  it("a short list gives what it has", () => {
    expect(frequentCategories([cat("cafe"), cat("refund", true)], [])).toEqual(["cafe"]);
  });

  it("knows the month before, over a new year too", () => {
    expect(monthBefore("2026-12")).toBe("2026-11");
    expect(monthBefore("2027-01")).toBe("2026-12");
  });

  it("no category is an empty one or the server's key", () => {
    expect([null, "uncategorized", "cafe"].map(isUncategorized)).toEqual([true, true, false]);
  });
});

describe("the queue (Н2)", () => {
  const queue = [tx(1), tx(2, { counterKey: "b" }), tx(3), tx(4, { counterKey: "c" })];

  it("the next one is the first still left at the server, never one before", () => {
    expect(nextPlace(queue, 1, queue)).toBe(1);
    expect(nextPlace(queue, 1, [queue[0]!, queue[3]!])).toBe(3);
    // Another order, new rows: the queue keeps its own.
    expect(nextPlace(queue, 1, [tx(99), queue[3]!, queue[2]!])).toBe(2);
  });

  it("ends when nothing is left, and trusts itself while the server has not said", () => {
    expect(nextPlace(queue, 1, [queue[0]!])).toBe(4);
    expect(nextPlace(queue, 1, [])).toBe(4);
    expect(nextPlace(queue, 2, undefined)).toBe(2);
    expect(nextPlace(queue, 4, undefined)).toBe(4);
  });

  it("asks about the similar ones only when one is still ahead", () => {
    expect(hasSimilarAhead(queue, 0, queue)).toBe(true);
    expect(hasSimilarAhead(queue, 0, undefined)).toBe(true);
    expect(hasSimilarAhead(queue, 2, queue)).toBe(false); // the first is behind
    expect(hasSimilarAhead(queue, 0, [queue[0]!, queue[1]!])).toBe(false); // sorted meanwhile
    expect(hasSimilarAhead([tx(1), tx(2, { amount: 100 })], 0, undefined)).toBe(false); // money back
  });

  it("does not ask for a row of the wallet, nor over rows the server leaves alone", () => {
    expect(hasSimilarAhead([tx(1, { manual: true }), tx(2)], 0, undefined)).toBe(false);
    expect(hasSimilarAhead([tx(1), tx(2, { paymentName: "Квартплата" })], 0, undefined)).toBe(false);
    expect(hasSimilarAhead([tx(1), tx(2, { type: "cash_out" })], 0, undefined)).toBe(false);
    expect(hasSimilarAhead([tx(1, { type: "cash_out" }), tx(2, { type: "cash_out" })], 0, undefined)).toBe(true);
  });
});
