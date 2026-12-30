import { describe, expect, it } from "vitest";
import { runway, usualRunway } from "./runway";

const base = { today: "2026-11-11", endOn: "2026-11-15", free: 1_000_000, dailyLimit: 200_000, leftToday: 124_000, payments: [] as { date: string; amount: number }[] };

describe("runway", () => {
  it("goes down by what is left of today, then by the limit each day, to the income day", () => {
    const r = runway(base);
    expect(r.points).toEqual([
      { date: "2026-11-11", balance: 1_000_000 },
      { date: "2026-11-12", balance: 876_000 },
      { date: "2026-11-13", balance: 676_000 },
      { date: "2026-11-14", balance: 476_000 },
      { date: "2026-11-15", balance: 276_000 },
    ]);
    expect(r.reserve).toBe(276_000);
    expect(r.zeroOn).toBeNull();
  });

  it("starts with the payments' money still there and drops by each on its day; overdue ones today", () => {
    const r = runway({ ...base, payments: [{ date: "2026-11-13", amount: 300_000 }, { date: "2026-11-06", amount: 50_000 }] });
    expect(r.points[0]).toEqual({ date: "2026-11-11", balance: 1_350_000 });
    expect(r.points[1]!.balance).toBe(1_350_000 - 124_000 - 50_000);
    expect(r.points[3]!.balance).toBe(r.points[2]!.balance - 200_000 - 300_000);
    // The payments were already taken out of `free`: the reserve does not change.
    expect(r.reserve).toBe(276_000);
  });

  it("an overspent day spends nothing more today", () => {
    expect(runway({ ...base, leftToday: -50_000 }).points[1]!.balance).toBe(1_000_000);
  });

  it("names the day the money ends: the one whose spending or payment takes it below zero", () => {
    // 400,000 → 276,000 → 76,000 → the 13th spends 200,000 of it.
    const r = runway({ ...base, free: 400_000 });
    expect(r.reserve).toBe(400_000 - 124_000 - 600_000);
    expect(r.zeroOn).toBe("2026-11-13");
    // A payment's day, not the morning after it.
    expect(runway({ ...base, free: 100_000, payments: [{ date: "2026-11-12", amount: 900_000 }] }).zeroOn).toBe("2026-11-12");
    expect(runway({ ...base, free: -1 }).zeroOn).toBe("2026-11-11");
    // Ending exactly at zero is not below it.
    expect(runway({ ...base, endOn: "2026-11-12", free: 124_000 }).zeroOn).toBeNull();
  });

  it("spends a later limit after today when one is given: the day the shortage came on", () => {
    const r = runway({ ...base, laterLimit: 45_000 });
    expect(r.points.map((p) => p.balance)).toEqual([1_000_000, 876_000, 831_000, 786_000, 741_000]);
    expect(r.reserve).toBe(1_000_000 - 124_000 - 3 * 45_000);
    // Without it, or with the same limit, every later day spends the day's limit as before.
    expect(runway({ ...base, laterLimit: base.dailyLimit })).toEqual(runway(base));
  });

  it("with a later limit, an overdue payment still leaves today and a later one on its day", () => {
    const r = runway({ ...base, laterLimit: 45_000, payments: [{ date: "2026-11-06", amount: 50_000 }, { date: "2026-11-13", amount: 300_000 }] });
    expect(r.points.map((p) => p.balance)).toEqual([1_350_000, 1_350_000 - 124_000 - 50_000, 1_176_000 - 45_000, 1_131_000 - 45_000 - 300_000, 786_000 - 45_000]);
    expect(r.reserve).toBe(1_000_000 - 124_000 - 3 * 45_000);
  });

  // Б47 (1), option А: a payment due on the income day is reserved in advance, so it leaves before the income.
  it("a payment on the income day leaves before the last point: the reserve does not change", () => {
    const r = runway({ ...base, payments: [{ date: "2026-11-15", amount: 300_000 }] });
    expect(r.points[0]).toEqual({ date: "2026-11-11", balance: 1_300_000 });
    expect(r.points.at(-1)).toEqual({ date: "2026-11-15", balance: 276_000 });
    expect(r.reserve).toBe(276_000);
  });

  it("when the income is today, a payment due today leaves at that one point", () => {
    const r = runway({ ...base, endOn: "2026-11-11", payments: [{ date: "2026-11-11", amount: 300_000 }] });
    expect(r.points).toEqual([{ date: "2026-11-11", balance: 1_000_000 }]);
    expect(r.reserve).toBe(1_000_000);
  });

  it("is a single point when the income is today", () => {
    const r = runway({ ...base, endOn: "2026-11-11" });
    expect(r.points).toEqual([{ date: "2026-11-11", balance: 1_000_000 }]);
    expect(r.reserve).toBe(1_000_000);
  });
});

// СБ3, the owner's answer «12А»: the same stretch at the usual pace — the average spent a day over the last 7 days.
describe("usualRunway", () => {
  // 760 ₴ of today's 2 000 ₴ limit are already spent; the usual day is 1 500 ₴.
  const usual = { ...base, avgDailySpend: 150_000, spentToday: 76_000 };

  it("goes down by what is left of the usual day today, then by the usual day, to the income day", () => {
    const r = usualRunway(usual);
    expect(r.points).toEqual([
      { date: "2026-11-11", balance: 1_000_000 },
      { date: "2026-11-12", balance: 926_000 },
      { date: "2026-11-13", balance: 776_000 },
      { date: "2026-11-14", balance: 626_000 },
      { date: "2026-11-15", balance: 476_000 },
    ]);
    expect(r.reserve).toBe(476_000);
    expect(r.zeroOn).toBeNull();
    // The line by the limit is another one, and asking for this one does not move it.
    expect(runway(base).reserve).toBe(276_000);
  });

  it("drops by each payment on its day, an overdue one today, and starts with their money still there", () => {
    const r = usualRunway({ ...usual, payments: [{ date: "2026-11-13", amount: 300_000 }, { date: "2026-11-06", amount: 50_000 }] });
    expect(r.points.map((p) => p.balance)).toEqual([1_350_000, 1_350_000 - 74_000 - 50_000, 1_076_000, 1_076_000 - 150_000 - 300_000, 476_000]);
    // The payments were already taken out of `free`: what is left on the income day does not change.
    expect(r.reserve).toBe(476_000);
    expect(r.zeroOn).toBeNull();
  });

  it("an overdue payment alone leaves today, with today's share of the usual day", () => {
    const r = usualRunway({ ...usual, payments: [{ date: "2026-11-06", amount: 50_000 }] });
    expect(r.points[0]).toEqual({ date: "2026-11-11", balance: 1_050_000 });
    expect(r.points[1]).toEqual({ date: "2026-11-12", balance: 926_000 });
    expect(r.reserve).toBe(476_000);
  });

  it("a payment on the income day leaves before the last point", () => {
    const r = usualRunway({ ...usual, payments: [{ date: "2026-11-15", amount: 300_000 }] });
    expect(r.points[0]).toEqual({ date: "2026-11-11", balance: 1_300_000 });
    expect(r.points.at(-1)).toEqual({ date: "2026-11-15", balance: 476_000 });
  });

  it("goes below zero when the usual day is more than the money: what is left is negative and the day it ends is named", () => {
    // 3 000 ₴ a day: 10 000 → 7 760 → 4 760 → 1 760 → the 14th spends more than is left.
    const r = usualRunway({ ...usual, avgDailySpend: 300_000 });
    expect(r.points.map((p) => p.balance)).toEqual([1_000_000, 776_000, 476_000, 176_000, -124_000]);
    expect(r.reserve).toBe(-124_000);
    expect(r.zeroOn).toBe("2026-11-14");
    // By the limit the same money lasts.
    expect(runway(base).zeroOn).toBeNull();
    // A payment's day, not the morning after it; and ending exactly at zero is not below it.
    expect(usualRunway({ ...usual, free: 100_000, payments: [{ date: "2026-11-12", amount: 900_000 }] }).zeroOn).toBe("2026-11-12");
    expect(usualRunway({ ...usual, endOn: "2026-11-12", free: 74_000 }).zeroOn).toBeNull();
  });

  it("is a single point on the income day itself, a payment due that day already out of it", () => {
    const r = usualRunway({ ...usual, endOn: "2026-11-11", payments: [{ date: "2026-11-11", amount: 300_000 }] });
    expect(r.points).toEqual([{ date: "2026-11-11", balance: 1_000_000 }]);
    expect(r.reserve).toBe(1_000_000);
    expect(r.zeroOn).toBeNull();
  });

  it("today takes only what is left of the usual day after what is already spent, and never gives money back", () => {
    const first = (spentToday: number) => usualRunway({ ...usual, spentToday }).points[1]!.balance;
    // Nothing spent yet: the whole usual day is still ahead.
    expect(first(0)).toBe(1_000_000 - 150_000);
    expect(first(50_000)).toBe(1_000_000 - 100_000);
    // The usual day is spent exactly, or passed: today takes nothing more, and the later days stay whole.
    expect(first(150_000)).toBe(1_000_000);
    expect(first(400_000)).toBe(1_000_000);
    expect(usualRunway({ ...usual, spentToday: 400_000 }).reserve).toBe(1_000_000 - 3 * 150_000);
    // What is left of the limit plays no part: only the usual day and what is spent.
    expect(usualRunway({ ...usual, leftToday: -50_000 })).toEqual(usualRunway(usual));
  });

  it("without a spending history the line goes by the limit: the same as `runway`", () => {
    const payments = [{ date: "2026-11-06", amount: 50_000 }, { date: "2026-11-13", amount: 300_000 }];
    expect(usualRunway({ ...usual, avgDailySpend: 0, payments })).toEqual(runway({ ...base, payments }));
    // Something spent today is not a history yet: the average does not hold today.
    expect(usualRunway({ ...usual, avgDailySpend: 0, spentToday: 500_000 })).toEqual(runway(base));
    // The limit's own later days too, on the day the shortage came on.
    expect(usualRunway({ ...usual, avgDailySpend: 0, laterLimit: 45_000 })).toEqual(runway({ ...base, laterLimit: 45_000 }));
  });

  it("with a history the later limit of the shortage day is not the pace: every later day spends the usual day", () => {
    expect(usualRunway({ ...usual, laterLimit: 45_000 })).toEqual(usualRunway(usual));
  });
});
