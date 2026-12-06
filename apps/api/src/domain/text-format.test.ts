import { describe, expect, it } from "vitest";
import { cardDots, formatMoney, shortDate } from "./text-format.js";

describe("shortDate", () => {
  it("writes the day without a leading zero and the short month", () => {
    expect(shortDate("2026-11-09", "2026-11-23")).toBe("9 ноя");
    expect(shortDate("2026-12-06", "2026-11-23")).toBe("6 дек");
    expect(shortDate("2026-05-31", "2026-11-23")).toBe("31 мая");
  });

  it("names every month as the app does", () => {
    const months = Array.from({ length: 12 }, (_, i) => shortDate(`2026-${String(i + 1).padStart(2, "0")}-01`, "2026-01-01").slice(2));
    expect(months).toEqual(["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"]);
  });

  it("adds the year only when it is not the current one, across the year boundary both ways", () => {
    expect(shortDate("2026-12-31", "2026-12-31")).toBe("31 дек");
    expect(shortDate("2027-01-01", "2026-12-31")).toBe("1 янв 2027");
    expect(shortDate("2026-12-31", "2027-01-01")).toBe("31 дек 2026");
    expect(shortDate("2027-01-01", "2027-01-01")).toBe("1 янв");
  });
});

describe("cardDots", () => {
  it("shortens a masked card number to its last four digits", () => {
    expect(cardDots("545708****4563")).toBe("··4563");
    expect(cardDots(" 5457 08** **** 4563 ")).toBe("··4563");
    expect(cardDots("**** 4563")).toBe("··4563");
  });

  it("is null for a name or a text with no card number", () => {
    expect(cardDots("Таечка")).toBeNull();
    expect(cardDots("Оплата ****4563")).toBeNull();
    expect(cardDots("****")).toBeNull();
    expect(cardDots("")).toBeNull();
  });
});

describe("formatMoney (Ф1: the number, a space between thousands, the sign after it)", () => {
  it("writes whole hryvnias, thousands apart, then the sign, as the app does", () => {
    expect(formatMoney(0)).toBe("0\u00A0₴");
    expect(formatMoney(99_900)).toBe("999\u00A0₴");
    expect(formatMoney(100_000)).toBe("1\u00A0000\u00A0₴");
    expect(formatMoney(124_000)).toBe("1\u00A0240\u00A0₴");
    expect(formatMoney(1_234_500)).toBe("12\u00A0345\u00A0₴");
    expect(formatMoney(21_240_000)).toBe("212\u00A0400\u00A0₴");
    expect(formatMoney(100_000_000)).toBe("1\u00A0000\u00A0000\u00A0₴");
  });

  it("rounds kopecks to whole hryvnias", () => {
    expect(formatMoney(49)).toBe("0\u00A0₴");
    expect(formatMoney(50)).toBe("1\u00A0₴");
    expect(formatMoney(99_950)).toBe("1\u00A0000\u00A0₴");
    expect(formatMoney(123_456_789)).toBe("1\u00A0234\u00A0568\u00A0₴");
  });

  it("puts a real minus before the number and never writes a minus at zero", () => {
    expect(formatMoney(-141_000)).toBe("−1\u00A0410\u00A0₴");
    expect(formatMoney(-20)).toBe("0\u00A0₴");
    // A negative at exactly half a hryvnia rounds by magnitude, like the phone.
    expect(formatMoney(-150)).toBe("−2\u00A0₴");
    expect(formatMoney(-141_000).codePointAt(0)).toBe(0x2212);
  });

  it("every space is a no-break space (U+00A0)", () => {
    const codes = [...formatMoney(-123_456_700)].map((c) => c.codePointAt(0));
    expect(codes).toEqual([0x2212, 0x31, 0xa0, 0x32, 0x33, 0x34, 0xa0, 0x35, 0x36, 0x37, 0xa0, 0x20b4]);
    expect(formatMoney(210_000, "USDC")).not.toMatch(/[ \u202F\u2009]/);
  });

  it("another currency is written the same way: its sign, or its code, after the number", () => {
    expect(formatMoney(210_000, "USD")).toBe("2\u00A0100\u00A0$");
    expect(formatMoney(10_000, "EUR")).toBe("100\u00A0€");
    expect(formatMoney(210_000, "USDC")).toBe("2\u00A0100\u00A0USDC");
    expect(formatMoney(-150_000, "PLN")).toBe("−1\u00A0500\u00A0PLN");
  });
});
