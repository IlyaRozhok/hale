import { afterEach, describe, expect, it, vi } from "vitest";
import {
  amountTone,
  cardTransferTitle,
  dayHeader,
  dayMonth,
  daysText,
  daysToIncomeLabel,
  firstCapital,
  formatDollars,
  formatSignedMoney,
  formatSignedOriginal,
  goalPercent,
  longDate,
  dayMonthLong,
  inMonth,
  toMonth,
  dueWords,
  inDaysText,
  dueLabel, formatMoney, formatOriginal, kyivDate, kyivDateTime, formatStamp, formatUsd, isIsoDate, parseBalance, parseHryvnias, shiftDate, shortDate, taxQuarterOfDue,
} from "./format";

describe("formatMoney", () => {
  it("groups thousands with commas and rounds to whole hryvnias", () => {
    expect(formatMoney(1032500)).toBe("₴10,325");
    expect(formatMoney(100)).toBe("₴1");
    expect(formatMoney(0)).toBe("₴0");
    expect(formatMoney(123456789)).toBe("₴1,234,568");
  });

  it("uses a real minus sign for negatives and never prints -₴0", () => {
    expect(formatMoney(-1197000)).toBe("−₴11,970");
    expect(formatMoney(-20)).toBe("₴0");
  });
});

describe("formatUsd", () => {
  it("converts kopecks to dollars at the UAH-per-USD rate", () => {
    expect(formatUsd(1032500, 41.25)).toBe("$250");
    expect(formatUsd(-1650000, 41.25)).toBe("−$400");
  });

  it("is null when no rate is known", () => {
    expect(formatUsd(1032500, 0)).toBeNull();
  });
});

describe("kyivDate", () => {
  it("rolls over at Kyiv midnight, not UTC", () => {
    expect(kyivDate(new Date("2026-11-01T21:30:00Z"))).toBe("2026-11-01"); // UTC+2
    expect(kyivDate(new Date("2026-11-01T22:30:00Z"))).toBe("2026-11-02");
    expect(kyivDate(new Date("2026-07-01T20:30:00Z"))).toBe("2026-07-01"); // UTC+3
    expect(kyivDate(new Date("2026-07-01T21:30:00Z"))).toBe("2026-07-02");
  });
});

describe("kyivDateTime", () => {
  it("writes a moment as the Kyiv day and the Kyiv clock", () => {
    expect(kyivDateTime("2026-11-10T12:32:00Z")).toBe("10 ноя, 14:32"); // UTC+2
    expect(kyivDateTime("2026-07-01T06:05:00Z")).toBe("1 июл, 09:05"); // UTC+3
    expect(kyivDateTime("2026-11-10T14:32:00+02:00")).toBe("10 ноя, 14:32");
  });

  it("names the same day as kyivDate on both sides of Kyiv midnight (ЯВ5)", () => {
    expect(kyivDateTime("2026-11-10T21:59:00Z")).toBe("10 ноя, 23:59");
    expect(kyivDateTime("2026-11-10T22:00:00Z")).toBe("11 ноя, 00:00");
    expect(kyivDateTime("2026-07-01T20:59:00Z")).toBe("1 июл, 23:59");
    expect(kyivDateTime("2026-07-01T21:00:00Z")).toBe("2 июл, 00:00");
    expect(kyivDateTime("2026-12-31T22:30:00Z")).toBe("1 янв, 00:30");
    for (const iso of ["2026-11-10T21:59:00Z", "2026-11-10T22:00:00Z", "2026-07-01T20:59:00Z", "2026-07-01T21:00:00Z", "2026-12-31T22:30:00Z"]) {
      expect(kyivDateTime(iso).split(",")[0]).toBe(shortDate(kyivDate(new Date(iso))));
    }
  });

  it("follows Kyiv across the clock changes", () => {
    // 29 March 2026, 03:00 becomes 04:00.
    expect(kyivDateTime("2026-03-28T21:59:00Z")).toBe("28 мар, 23:59");
    expect(kyivDateTime("2026-03-28T22:00:00Z")).toBe("29 мар, 00:00");
    expect(kyivDateTime("2026-03-29T00:59:00Z")).toBe("29 мар, 02:59");
    expect(kyivDateTime("2026-03-29T01:00:00Z")).toBe("29 мар, 04:00");
    expect(kyivDateTime("2026-03-29T20:59:00Z")).toBe("29 мар, 23:59");
    expect(kyivDateTime("2026-03-29T21:00:00Z")).toBe("30 мар, 00:00");
    // 25 October 2026, 04:00 becomes 03:00.
    expect(kyivDateTime("2026-10-24T20:59:00Z")).toBe("24 окт, 23:59");
    expect(kyivDateTime("2026-10-24T21:00:00Z")).toBe("25 окт, 00:00");
    expect(kyivDateTime("2026-10-25T00:59:00Z")).toBe("25 окт, 03:59");
    expect(kyivDateTime("2026-10-25T01:00:00Z")).toBe("25 окт, 03:00");
    expect(kyivDateTime("2026-10-25T21:59:00Z")).toBe("25 окт, 23:59");
    expect(kyivDateTime("2026-10-25T22:00:00Z")).toBe("26 окт, 00:00");
  });

  it("does not depend on the phone's own time zone", () => {
    const before = process.env.TZ;
    try {
      for (const zone of ["America/Los_Angeles", "UTC", "Europe/Kyiv", "Asia/Tokyo", "Pacific/Kiritimati"]) {
        process.env.TZ = zone;
        // The device clock really moved: the same moment is another local hour in each zone.
        expect(new Date("2026-11-10T22:30:00Z").getTimezoneOffset()).toBe({ "America/Los_Angeles": 480, UTC: 0, "Europe/Kyiv": -120, "Asia/Tokyo": -540, "Pacific/Kiritimati": -840 }[zone]);
        expect(kyivDateTime("2026-11-10T21:30:00Z")).toBe("10 ноя, 23:30");
        expect(kyivDateTime("2026-11-10T22:30:00Z")).toBe("11 ноя, 00:30");
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe("kyivDateTime on an engine that will not give the Kyiv clock (ЯВ5а)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  /** A fresh copy of the module, loaded while `Intl.DateTimeFormat` behaves as `make` says. */
  async function loadWith(make: () => unknown) {
    vi.resetModules();
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function () {
      return make();
    } as never);
    return { format: await import("./format"), spy };
  }

  const refuse = () => {
    throw new RangeError("Invalid value for option hourCycle");
  };
  const parts = (hour: string, extra: { type: string; value: string }[] = []) => () => ({
    formatToParts: () => [
      { type: "year", value: "2026" }, { type: "literal", value: "-" }, { type: "month", value: "11" }, { type: "literal", value: "-" },
      { type: "day", value: "11" }, { type: "literal", value: ", " }, { type: "hour", value: hour }, { type: "literal", value: ":" },
      { type: "minute", value: "30" }, ...extra,
    ],
  });

  /** The device clock, the way the card wrote time before ЯВ5: the same instant reads differently in each zone. */
  const DEVICE_CLOCK: Record<string, string> = {
    "America/Los_Angeles": "10 ноя, 14:30", UTC: "10 ноя, 22:30", "Asia/Tokyo": "11 ноя, 07:30", "Pacific/Kiritimati": "11 ноя, 12:30",
  };
  function expectDeviceClock(kyivDateTime: (iso: string) => string) {
    const before = process.env.TZ;
    try {
      for (const [zone, text] of Object.entries(DEVICE_CLOCK)) {
        process.env.TZ = zone;
        expect(kyivDateTime("2026-11-10T22:30:00Z")).toBe(text);
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  }

  it("loads the module when the formatter cannot be created, and makes none until the first call", async () => {
    const { format, spy } = await loadWith(refuse);
    expect(spy).not.toHaveBeenCalled();
    expect(format.formatMoney(1032500)).toBe("₴10,325");
  });

  it("writes the time by the device clock when the formatter cannot be created, and asks for it once", async () => {
    const { format, spy } = await loadWith(refuse);
    expectDeviceClock(format.kyivDateTime);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("writes the time by the device clock when the parts cannot be read", async () => {
    expectDeviceClock((await loadWith(() => ({ formatToParts: refuse }))).format.kyivDateTime);
    expectDeviceClock((await loadWith(() => ({ formatToParts: () => [{ type: "literal", value: "2026-11-11, 00:30" }] }))).format.kyivDateTime);
    expectDeviceClock((await loadWith(() => ({}))).format.kyivDateTime);
  });

  it("does not trust a twelve-hour clock from an engine that ignored hourCycle", async () => {
    expectDeviceClock((await loadWith(parts("12", [{ type: "literal", value: " " }, { type: "dayPeriod", value: "a.m." }]))).format.kyivDateTime);
  });

  it("writes the hour after midnight as 00, never 24", async () => {
    expect((await loadWith(parts("24"))).format.kyivDateTime("2026-11-10T22:30:00Z")).toBe("11 ноя, 00:30");
    expect((await loadWith(parts("00"))).format.kyivDateTime("2026-11-10T22:30:00Z")).toBe("11 ноя, 00:30");
  });

  it("gives a dash for a moment that cannot be read, with or without the formatter", async () => {
    expect(kyivDateTime("not a date")).toBe("—");
    expect(kyivDateTime("")).toBe("—");
    expect((await loadWith(refuse)).format.kyivDateTime("not a date")).toBe("—");
  });
});

describe("dates", () => {
  it("shifts an ISO date by days across month ends", () => {
    expect(shiftDate("2026-11-30", 1)).toBe("2026-12-01");
    expect(shiftDate("2026-11-02", 14)).toBe("2026-11-16");
  });

  it("labels how far a due date is", () => {
    expect(dueLabel("2026-11-02", "2026-11-02")).toBe("сегодня");
    expect(dueLabel("2026-11-03", "2026-11-02")).toBe("завтра");
    expect(dueLabel("2026-11-06", "2026-11-02")).toBe("через 4 дня");
    expect(dueLabel("2026-11-18", "2026-11-02")).toBe("через 16 дней");
    expect(dueLabel("2026-11-22", "2026-11-02")).toBe("через 20 дней");
    expect(dueLabel("2026-11-01", "2026-11-02")).toBe("1 ноя");
  });

  it("formats a stamp as local time today, or date and time otherwise", () => {
    const now = new Date(2026, 10, 2, 18, 0);
    expect(formatStamp(new Date(2026, 10, 2, 9, 5).toISOString(), now)).toBe("сегодня 09:05");
    expect(formatStamp(new Date(2026, 10, 1, 23, 40).toISOString(), now)).toBe("1 ноя, 23:40");
  });

  it("writes another day as the one short date of the app, with the year only when it differs (Я11)", () => {
    const now = new Date(2026, 11, 6, 18, 0);
    expect(formatStamp(new Date(2026, 11, 5, 7, 3).toISOString(), now)).toBe("5 дек, 07:03");
    expect(formatStamp(new Date(2025, 11, 31, 23, 59).toISOString(), now)).toBe("31 дек 2025, 23:59");
    expect(formatStamp(new Date(2025, 11, 6, 9, 5).toISOString(), now)).toBe("6 дек 2025, 09:05");
  });
});

describe("parseHryvnias", () => {
  it("reads typed amounts as kopecks", () => {
    expect(parseHryvnias("1500")).toBe(150000);
    expect(parseHryvnias("1 500,50")).toBe(150050);
    expect(parseHryvnias(" 12.5 ")).toBe(1250);
    expect(parseHryvnias("0,07")).toBe(7);
  });

  it("rejects empty, zero, negative and malformed input", () => {
    for (const bad of ["", "0", "0,00", "-5", "abc", "1,234", "1.2.3", "12,5x"]) expect(parseHryvnias(bad)).toBeNull();
  });
});

describe("parseBalance", () => {
  it("takes zero and cents, refuses the rest", () => {
    expect(parseBalance("0")).toBe(0);
    expect(parseBalance("2 700,50")).toBe(270_050);
    expect(parseBalance("")).toBeNull();
    expect(parseBalance("-5")).toBeNull();
    expect(parseBalance("99999999999999999")).toBeNull();
  });
});

describe("formatOriginal", () => {
  it("shows the account currency with cents, a real minus, and symbols for the usual ones", () => {
    expect(formatOriginal(2550, "EUR")).toBe("€25.50");
    expect(formatOriginal(-100050, "PLN")).toBe("−1,000.50 PLN");
    expect(formatOriginal(-1005, "USD")).toBe("−$10.05");
  });

  it("drops the cents only when there are none (Я3)", () => {
    expect(formatOriginal(-1000, "USD")).toBe("−$10");
    expect(formatOriginal(270_000, "USD")).toBe("$2,700");
    expect(formatOriginal(-100000, "PLN")).toBe("−1,000 PLN");
    expect(formatOriginal(0, "EUR")).toBe("€0");
  });
});

describe("cardTransferTitle", () => {
  it("names a transfer out to a masked card number by its last four digits (Я3)", () => {
    expect(cardTransferTitle("545708****4563", -1_560_000)).toBe("Перевод на карту ··4563");
    expect(cardTransferTitle("5457 08** **** 4563", -100)).toBe("Перевод на карту ··4563");
  });

  it("leaves everything else alone: names, money coming in, numbers that are not a masked card", () => {
    expect(cardTransferTitle("Кофейня", -8500)).toBeNull();
    expect(cardTransferTitle("545708****4563", 1_560_000)).toBeNull();
    expect(cardTransferTitle("4563", -100)).toBeNull();
    expect(cardTransferTitle("Оплата ****4563", -100)).toBeNull();
    expect(cardTransferTitle("", -100)).toBeNull();
  });
});

describe("taxQuarterOfDue", () => {
  it("is the quarter before the due date's, across the year end", () => {
    expect(taxQuarterOfDue("2026-11-20")).toBe("2026-Q3");
    expect(taxQuarterOfDue("2026-05-20")).toBe("2026-Q1");
    expect(taxQuarterOfDue("2027-02-20")).toBe("2026-Q4");
  });
});

describe("shortDate", () => {
  it("prints the day and the short month", () => {
    expect(shortDate("2026-11-02")).toBe("2 ноя");
    expect(shortDate("2026-12-06")).toBe("6 дек");
    expect(shortDate("2026-05-31")).toBe("31 мая");
  });

  it("adds the year only for a date outside the current one", () => {
    expect(shortDate("2026-12-06", "2026-11-23")).toBe("6 дек");
    expect(shortDate("2027-01-06", "2026-11-23")).toBe("6 янв 2027");
    expect(shortDate("2025-12-06", "2026-11-23")).toBe("6 дек 2025");
  });
});

describe("isIsoDate", () => {
  it("accepts real dates only", () => {
    expect(isIsoDate("2026-11-02")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("02.11.2026")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });
});

describe("signed money", () => {
  it("adds a plus to incoming amounts and keeps a real minus on outgoing", () => {
    expect(formatSignedMoney(1032500)).toBe("+₴10,325");
    expect(formatSignedMoney(-8500)).toBe("−₴85");
    expect(formatSignedMoney(0)).toBe("₴0");
    expect(formatSignedMoney(40)).toBe("₴0");
    expect(formatSignedOriginal(1000, "USD")).toBe("+$10");
    expect(formatSignedOriginal(-1050, "USD")).toBe("−$10.50");
  });
});

describe("amountTone", () => {
  it("is neutral for transfers between own accounts, whatever the sign", () => {
    expect(amountTone("own_transfer", -100)).toBe("neutral");
    expect(amountTone("own_transfer", 100)).toBe("neutral");
  });
  it("follows the sign otherwise", () => {
    expect(amountTone("spend", -100)).toBe("expense");
    expect(amountTone("income", 100)).toBe("income");
    expect(amountTone(null, -100)).toBe("expense");
    expect(amountTone("spend", 0)).toBe("neutral");
  });
});

describe("calendar labels", () => {
  it("spells a date with its weekday", () => {
    expect(longDate("2026-11-03")).toBe("Вторник, 3 ноября");
    expect(longDate("2027-01-01")).toBe("Пятница, 1 января");
  });
  it("names today and yesterday in a day header, and only the date before that", () => {
    expect(dayHeader("2026-11-03", "2026-11-03")).toBe("Сегодня, 3 ноя");
    expect(dayHeader("2026-11-02", "2026-11-03")).toBe("Вчера, 2 ноя");
    expect(dayHeader("2026-10-31", "2026-11-03")).toBe("31 окт");
    expect(dayHeader("2026-12-31", "2027-01-01")).toBe("Вчера, 31 дек");
  });
  it("splits a date for a date tile", () => {
    expect(dayMonth("2026-11-06")).toEqual({ day: "6", month: "ноя" });
  });
});

describe("goal progress", () => {
  it("rounds down, caps at 100 and survives a bad target", () => {
    expect(goalPercent(50000, 500000)).toBe(10);
    expect(goalPercent(1, 3)).toBe(33);
    expect(goalPercent(0, 1000000)).toBe(0);
    expect(goalPercent(700000, 500000)).toBe(100);
    expect(goalPercent(100, 0)).toBe(0);
  });
  it("formats whole dollars from cents", () => {
    expect(formatDollars(50000)).toBe("$500");
    expect(formatDollars(1000000)).toBe("$10,000");
  });
});

describe("lastDays", () => {
  it("ends today and counts today in: a week is today and the six days before", async () => {
    const { lastDays } = await import("./format");
    expect(lastDays("2026-11-09", 7)).toEqual({ from: "2026-11-03", to: "2026-11-09" });
    expect(lastDays("2026-11-09", 1)).toEqual({ from: "2026-11-09", to: "2026-11-09" });
  });

  it("thirty days reach back into the month before, so the start of a month is not empty", async () => {
    const { lastDays } = await import("./format");
    expect(lastDays("2026-11-09", 30)).toEqual({ from: "2026-10-11", to: "2026-11-09" });
    expect(lastDays("2026-11-01", 30)).toEqual({ from: "2026-10-03", to: "2026-11-01" });
    // across a short February and a year end
    expect(lastDays("2027-03-01", 30)).toEqual({ from: "2027-01-31", to: "2027-03-01" });
    expect(lastDays("2027-01-10", 30)).toEqual({ from: "2026-12-12", to: "2027-01-10" });
  });
});

describe("periodLabel", () => {
  it("names a day, a span within a month, and a span across months", async () => {
    const { periodLabel } = await import("./format");
    expect(periodLabel("2026-11-09", "2026-11-09")).toBe("9 ноя");
    expect(periodLabel("2026-11-03", "2026-11-09")).toBe("3–9 ноя");
    expect(periodLabel("2026-10-28", "2026-11-03")).toBe("28 окт – 3 ноя");
  });
});

describe("dates in words (В4)", () => {
  it("a day and its month in the genitive, no year", () => {
    expect(dayMonthLong("2026-08-04")).toBe("4 августа");
    expect(dayMonthLong("2026-03-31")).toBe("31 марта");
  });

  it("a month in the prepositional case", () => {
    expect(inMonth(10)).toBe("октябре");
    expect(inMonth(5)).toBe("мае");
  });

  it("a month in the dative case, for «к октябрю» (ЧЛ7)", () => {
    expect(toMonth(10)).toBe("октябрю");
    expect(toMonth(5)).toBe("маю");
    expect(toMonth(12)).toBe("декабрю");
  });

  it("starts a shown name with a capital letter, the rest as it was (Я6)", () => {
    expect(firstCapital("видача готівки сільпо")).toBe("Видача готівки сільпо");
    expect(firstCapital("olena K")).toBe("Olena K");
    expect(firstCapital("Olena K")).toBe("Olena K");
    expect(firstCapital("ёлка")).toBe("Ёлка");
    expect(firstCapital("2 кофе")).toBe("2 кофе");
    expect(firstCapital("")).toBe("");
  });
});

describe("daysText, daysToIncomeLabel", () => {
  it("a count of days as one whole phrase in the right form", () => {
    expect(daysText(1)).toBe("1 день");
    expect(daysText(4)).toBe("4 дня");
    expect(daysText(10)).toBe("10 дней");
    expect(daysText(11)).toBe("11 дней");
    expect(daysText(21)).toBe("21 день");
    expect(daysText(22)).toBe("22 дня");
  });

  it("the same for the section's spoken name", () => {
    expect(daysToIncomeLabel(1)).toBe("До дохода 1 день.");
    expect(daysToIncomeLabel(3)).toBe("До дохода 3 дня.");
    expect(daysToIncomeLabel(18)).toBe("До дохода 18 дней.");
  });
});

describe("dueWords, inDaysText (ЧЛ6)", () => {
  it("«через N дней» is one whole phrase per plural form, never glued from pieces", () => {
    expect(inDaysText(1)).toBe("через 1 день");
    expect(inDaysText(4)).toBe("через 4 дня");
    expect(inDaysText(8)).toBe("через 8 дней");
    expect(inDaysText(11)).toBe("через 11 дней");
    expect(inDaysText(21)).toBe("через 21 день");
    expect(inDaysText(22)).toBe("через 22 дня");
  });

  it("says when a payment is due: today, tomorrow, in so many days", () => {
    expect(dueWords("2026-11-24", "2026-11-24")).toBe("сегодня");
    expect(dueWords("2026-11-25", "2026-11-24")).toBe("завтра");
    expect(dueWords("2026-11-26", "2026-11-24")).toBe("через 2 дня");
    expect(dueWords("2026-11-28", "2026-11-24")).toBe("через 4 дня");
    expect(dueWords("2026-12-02", "2026-11-24")).toBe("через 8 дней");
    expect(dueWords("2026-12-15", "2026-11-24")).toBe("через 21 день");
  });

  it("an overdue payment waits since its day, and is never called «просрочен»", () => {
    expect(dueWords("2026-11-06", "2026-11-24")).toBe("ждёт с 6 ноя");
    expect(dueWords("2026-11-23", "2026-11-24")).toBe("ждёт с 23 ноя");
    expect(dueWords("2026-10-30", "2026-11-24")).not.toMatch(/просроч/i);
  });
});
