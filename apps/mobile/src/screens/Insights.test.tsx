import { useState } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { AppState, type AppStateStatus, Pressable, StyleSheet } from "react-native";
import * as Haptics from "expo-haptics";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto, CapitalDto, CategoryDto, InsightsMonthDto, ObservationDto } from "@hale/contracts";
import { Insights } from "./Insights";
import { amountsWithDigits, capitalDayFixture, fakeApi, insightsFixture, makeClient, memoryStore, passTime, renderWith, txFixture } from "../testing";
import { HIDE_AMOUNTS_KEY, PrivacyProvider } from "../privacy";
import { ApiError } from "../api/client";
import { TRANSACTION_FILTERS_KEY, useEditTransaction } from "../api/queries";
import { shiftDate } from "../format";
import { visitsText } from "../components/PlacesCard";

const now = () => new Date("2026-11-16T10:00:00Z");
const rows = () => screen.getAllByTestId("insights-row").map((r) => r.props.accessibilityLabel as string);
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style) as { width?: string; backgroundColor?: string };

type Place = NonNullable<InsightsMonthDto["places"]>[number];
const place = (name: string, spent: number, visits: number, isNew = false): Place => ({
  key: `${name.length.toString(16).padStart(2, "0")}${"0".repeat(12)}${visits.toString(16).padStart(2, "0")}`,
  name,
  spent,
  visits,
  isNew,
});
const places = [
  place("Сільпо", 748_000, 1),
  place("АТБ", 421_500, 2),
  place("Aroma Kava", 224_000, 5),
  place("Uklon", 196_000, 11),
  place("Сушия", 138_000, 21, true),
];
type Subscriptions = NonNullable<InsightsMonthDto["subscriptions"]>;
type Sub = Subscriptions["items"][number];
const sub = (name: string, amount: number, over: Partial<Sub> = {}): Sub => ({
  key: "00000000000000b2",
  name,
  amount,
  lastDate: "2026-11-05",
  raisedBy: 0,
  missed: 0,
  ...over,
});
const subscriptions: Subscriptions = {
  monthly: 188_600,
  items: [
    // Each its own place: a row's React key is the place's key with the last charge. Netflix and Megogo keep the
    // key `sub` gives, which the tests of a pressed row name.
    sub("ChatGPT", 83_000, { key: "00000000000000b1" }),
    sub("Netflix", 34_900, { raisedBy: 5_000 }),
    sub("Київстар", 25_000, { key: "00000000000000b3" }),
    sub("Spotify", 19_900, { key: "00000000000000b4" }),
    sub("YouTube Premium", 15_900, { key: "00000000000000b5" }),
    sub("iCloud+", 9_900, { key: "00000000000000b6" }),
    sub("Megogo", 19_900, { missed: 2, lastDate: "2026-08-04" }),
  ],
};
const withSubs = (s: Subscriptions | undefined) => fakeApi({ insights: jest.fn(async () => insightsFixture({ subscriptions: s })) });
const placeRows = () => screen.getAllByTestId("place-row").map((r) => r.props.accessibilityLabel as string);

/** A whole past month against the whole month before it. */
const october = (): InsightsMonthDto =>
  insightsFixture({
    month: "2026-10",
    through: "2026-10-31",
    previous: { from: "2026-09-01", to: "2026-09-30" },
    spent: 3_100_000,
    previousSpent: 2_950_000,
    categories: [{ category: "groceries", spent: 3_100_000, previousSpent: 2_950_000, count: 30 }],
  });

// The native segmented control; its segments are buttons, as VoiceOver reads them (the mock in jest.setup).
const tab = (name: string) => screen.getByRole("button", { name });
const segments = () => within(screen.getByTestId("insights-switch")).getAllByRole("button").map((t) => t.props.accessibilityLabel as string);
const texts = () => screen.getAllByText(/./).map((t) => t.props.children as unknown);
/** A client that has seen a page of «Операции» from a server naming the filters of Я8. */
const knowing = (filters: string[] = ["other", "place"]) => {
  const client = makeClient();
  client.setQueryData(TRANSACTION_FILTERS_KEY, filters);
  return client;
};

describe("Insights", () => {
  it("shows the month's spending against the same days of the month before", async () => {
    const insights = jest.fn(async () => insightsFixture());
    await renderWith(<Insights now={now} />, fakeApi({ insights }));
    expect(await screen.findByText("18\u00A0220\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Итоги")).toBeTruthy();
    expect(screen.getByText("Ноябрь, 1–16")).toBeTruthy();
    expect(screen.getByText("потрачено · в октябре за те же дни 18\u00A0040\u00A0₴")).toBeTruthy();
    // The current month is asked for without a month: the server knows the Kyiv day.
    expect(insights).toHaveBeenCalledWith(undefined);
  });

  it("the month line sits under the title, with its arrows on either side", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    const t = texts();
    expect(t.indexOf("Ноябрь, 1–16")).toBeGreaterThan(t.indexOf("Итоги"));
    expect(t.indexOf("‹")).toBeLessThan(t.indexOf("Ноябрь, 1–16"));
    expect(t.indexOf("›")).toBeGreaterThan(t.indexOf("Ноябрь, 1–16"));
    expect(t.indexOf("18\u00A0220\u00A0₴")).toBeGreaterThan(t.indexOf("Ноябрь, 1–16"));
  });

  it("each month arrow is a full touch target, 44 by 44", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    for (const name of ["Предыдущий месяц", "Следующий месяц"]) {
      const s = StyleSheet.flatten(screen.getByRole("button", { name }).props.style) as { minWidth?: number; minHeight?: number };
      expect(s.minWidth).toBeGreaterThanOrEqual(tokens.touchMin);
      expect(s.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    }
  });

  it("lists every category in the server's order, with no fold", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(rows()).toEqual([
      "Продукты: 8\u00A0800\u00A0₴",
      "Кафе и рестораны: 3\u00A0200\u00A0₴",
      "Транспорт: 2\u00A0150\u00A0₴",
      "Подписки: 1\u00A0640\u00A0₴",
      "Досуг: 1\u00A0380\u00A0₴",
      "Здоровье: 600\u00A0₴",
      "Коммунальные: 400\u00A0₴",
      "Связь: 300\u00A0₴",
      "Возвраты: −250\u00A0₴",
    ]);
    expect(screen.queryByText(/^Ещё/)).toBeNull();
  });

  it("a category spent on only in the month before has no row", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(screen.queryByText("Покупки")).toBeNull();
  });

  it("each category row has an icon and a chevron", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(screen.getByTestId("insights-icon-groceries")).toBeTruthy();
    expect(screen.getAllByTestId("row-chevron")).toHaveLength(9);
  });

  it("one sage bar per row, the share of this month's largest category; no bar for the month before", async () => {
    await renderWith(<Insights now={now} />, fakeApi());
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(flat("bar-now-groceries").width).toBe("100%");
    expect(flat("bar-now-cafe").width).toBe(`${(320_000 / 880_000) * 100}%`);
    expect(flat("bar-now-groceries").backgroundColor).toBe(tokens.color.accent.signal);
    expect(screen.queryByTestId("bar-before-groceries")).toBeNull();
    expect(screen.queryAllByTestId(/^bar-before-/)).toHaveLength(0);
  });

  it("a refund below zero shows its sum with a minus and no bar going backwards; nothing is red", async () => {
    const insights = jest.fn(async () =>
      insightsFixture({
        spent: -15_000,
        previousSpent: 10_000,
        categories: [
          { category: "groceries", spent: 10_000, previousSpent: 10_000, count: 1 },
          { category: "cafe", spent: 0, previousSpent: 0, count: 2 },
          { category: "refund", spent: -25_000, previousSpent: 0, count: 1 },
        ],
      }),
    );
    await renderWith(<Insights now={now} />, fakeApi({ insights }));
    expect(await screen.findByText("−150\u00A0₴")).toBeTruthy();
    expect(rows()).toEqual(["Продукты: 100\u00A0₴", "Кафе и рестораны: 0\u00A0₴", "Возвраты: −250\u00A0₴"]);
    expect(screen.getByText("−250\u00A0₴")).toBeTruthy();
    expect(screen.queryByTestId("bar-now-refund")).toBeNull();
    expect(screen.queryByTestId("bar-now-cafe")).toBeNull();
    for (const t of screen.getAllByText(/./)) {
      const c = ((StyleSheet.flatten(t.props.style) ?? {}) as { color?: string }).color;
      expect([tokens.color.status.danger, tokens.color.money.expense]).not.toContain(c);
    }
  });

  describe("payments outside the limit (В2а)", () => {
    it("a row «Платежи, налоги и платежи по долгам» in a second list under the categories; not a button while the server has no such filter", async () => {
      await renderWith(<Insights now={now} onOpenOther={jest.fn()} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ otherPayments: 1_870_500 })) }));
      const row = await screen.findByTestId("other-payments-row");
      // The vocabulary's words, whole (ЯВ26): the title wraps onto a second line rather than being cut.
      expect(screen.getByText("Платежи, налоги и платежи по долгам").props.numberOfLines).toBe(2);
      expect(screen.queryByText(/вне лимита/)).toBeNull();
      expect(screen.getByText("18\u00A0705\u00A0₴")).toBeTruthy();
      expect(row.props.accessibilityLabel).toBe("Платежи, налоги и платежи по долгам: 18\u00A0705\u00A0₴");
      expect(row.props.accessibilityRole).toBeUndefined();
      expect(row.props.onPress).toBeUndefined();
      expect(screen.queryByRole("button", { name: /Платежи/ })).toBeNull();
      // «Потрачено» stays the limit's.
      expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(texts().indexOf("Платежи, налоги и платежи по долгам")).toBeGreaterThan(texts().indexOf("Связь"));
      // Still one chevron per category, none on this row.
      expect(screen.getAllByTestId("row-chevron")).toHaveLength(9);
      expect(screen.queryByText(/Ещё платежи/)).toBeNull();
    });

    it("a button with a chevron once the server takes the filter (Я8): leads to these payments over the month's days", async () => {
      const onOpenOther = jest.fn();
      await renderWith(
        <Insights now={now} onOpenOther={onOpenOther} />,
        fakeApi({ insights: jest.fn(async () => insightsFixture({ otherPayments: 1_870_500 })) }),
        knowing(),
      );
      const row = await screen.findByRole("button", { name: "Платежи, налоги и платежи по долгам: 18\u00A0705\u00A0₴" });
      expect(screen.getAllByTestId("row-chevron")).toHaveLength(10);
      await fireEvent.press(row);
      expect(onOpenOther).toHaveBeenCalledWith("2026-11-01", "2026-11-16");
    });

    it("not a button when the server names only the place filter", async () => {
      await renderWith(
        <Insights now={now} onOpenOther={jest.fn()} />,
        fakeApi({ insights: jest.fn(async () => insightsFixture({ otherPayments: 1_870_500 })) }),
        knowing(["place"]),
      );
      await screen.findByTestId("other-payments-row");
      expect(screen.queryByRole("button", { name: /Платежи/ })).toBeNull();
    });

    it("no row when there were no such payments", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ otherPayments: 0 })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByText("Платежи, налоги и платежи по долгам")).toBeNull();
    });

    it("no row from an older server's answer without the field", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture()) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByText("Платежи, налоги и платежи по долгам")).toBeNull();
    });

    it("the row shows in a month with no spending from the limit too", async () => {
      await renderWith(
        <Insights now={now} />,
        fakeApi({ insights: jest.fn(async () => insightsFixture({ spent: 0, previousSpent: 0, categories: [], otherPayments: 795_000 })) }),
      );
      expect(await screen.findByText("Трат пока нет.")).toBeTruthy();
      expect(screen.getByTestId("other-payments-row").props.accessibilityLabel).toBe("Платежи, налоги и платежи по долгам: 7\u00A0950\u00A0₴");
    });
  });

  it("a quiet line for a month with no spending yet", async () => {
    await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ spent: 0, previousSpent: 0, categories: [] })) }));
    expect(await screen.findByText("Трат пока нет.")).toBeTruthy();
    expect(screen.getByText("потрачено")).toBeTruthy();
    // Nothing to switch between.
    expect(screen.queryByTestId("insights-switch")).toBeNull();
  });

  it("an older server without «Итоги»: one calm line instead of the screen", async () => {
    await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => null) }));
    expect(await screen.findByText("Итоги появятся после обновления сервера.")).toBeTruthy();
    expect(screen.queryByTestId("insights-switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Предыдущий месяц" })).toBeNull();
  });

  it("another failure: the usual words and a retry", async () => {
    const insights = jest.fn().mockRejectedValueOnce(new ApiError(500)).mockResolvedValue(insightsFixture());
    await renderWith(<Insights now={now} />, fakeApi({ insights }));
    expect(await screen.findByText("Не получилось загрузить итоги. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("18\u00A0220\u00A0₴")).toBeTruthy();
  });

  it("a category leads to its operations over the month's days", async () => {
    const onOpenCategory = jest.fn();
    const categories = [
      { category: "groceries", spent: 880_000, previousSpent: 900_000, count: 12 },
      { category: "uncategorized", spent: 10_000, previousSpent: 0, count: 1 },
    ];
    await renderWith(<Insights now={now} onOpenCategory={onOpenCategory} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ categories })) }));
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" }));
    expect(onOpenCategory).toHaveBeenLastCalledWith("groceries", "2026-11-01", "2026-11-16");
    await fireEvent.press(screen.getByRole("button", { name: "Без категории: 100\u00A0₴" }));
    expect(onOpenCategory).toHaveBeenLastCalledWith("uncategorized", "2026-11-01", "2026-11-16");
  });

  it("goes back to earlier months and forward again, never past the current one", async () => {
    const onOpenCategory = jest.fn();
    const insights = jest.fn(async (month?: string) => (month === "2026-10" ? october() : insightsFixture()));
    await renderWith(<Insights now={now} onOpenCategory={onOpenCategory} />, fakeApi({ insights }));
    await screen.findByText("18\u00A0220\u00A0₴");
    const next = screen.getByRole("button", { name: "Следующий месяц" });
    expect(next.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(next);

    await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
    expect(await screen.findByText("потрачено · в сентябре 29\u00A0500\u00A0₴")).toBeTruthy();
    expect(screen.getAllByText("31\u00A0000\u00A0₴")).toHaveLength(2); // the month and its one category
    expect(insights).toHaveBeenLastCalledWith("2026-10");
    expect(screen.getByText("Октябрь")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Продукты: 31\u00A0000\u00A0₴" }));
    expect(onOpenCategory).toHaveBeenLastCalledWith("groceries", "2026-10-01", "2026-10-31");

    expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
    expect(await screen.findByText("18\u00A0220\u00A0₴")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(true);
    const asked = insights.mock.calls.map(([m]) => m);
    expect(asked.every((m) => m === undefined || m < "2026-11")).toBe(true);
  });

  it("a category or type changed on an operation is counted again", async () => {
    function Edit() {
      const edit = useEditTransaction();
      return <Pressable accessibilityRole="button" accessibilityLabel="Сменить" onPress={() => edit.mutate({ id: 1, patch: { category: "cafe", applyToSimilar: false } })} />;
    }
    const insights = jest.fn(async () => insightsFixture());
    await renderWith(
      <>
        <Insights now={now} />
        <Edit />
      </>,
      fakeApi({ insights }),
    );
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(insights).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Сменить" }));
    await waitFor(() => expect(insights).toHaveBeenCalledTimes(2));
  });

  it("a month of another year carries its year", async () => {
    const january = () => new Date("2027-01-05T10:00:00Z");
    const insights = jest.fn(async (month?: string) =>
      month === "2026-12"
        ? insightsFixture({ month: "2026-12", through: "2026-12-31", previous: { from: "2026-11-01", to: "2026-11-30" } })
        : insightsFixture({ month: "2027-01", through: "2027-01-05", previous: { from: "2026-12-01", to: "2026-12-05" } }),
    );
    await renderWith(<Insights now={january} />, fakeApi({ insights }));
    expect(await screen.findByText("потрачено · в декабре за те же дни 18\u00A0040\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Январь, 1–5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
    // December's own data, not the subtitle the loading state shows too.
    expect(await screen.findByText("потрачено · в ноябре 18\u00A0040\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Декабрь 2026")).toBeTruthy();
    expect(insights).toHaveBeenLastCalledWith("2026-12");
  });

  describe("the switch «Категории · Места · Подписки»", () => {
    const full = () => fakeApi({ insights: jest.fn(async () => insightsFixture({ places, subscriptions, otherPayments: 1_870_500, wanted: 360_000 })) });

    it("three segments, «Категории» chosen by default", async () => {
      await renderWith(<Insights now={now} />, full());
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(segments()).toEqual(["Категории", "Места", "Подписки"]);
      expect(tab("Категории").props.accessibilityState.selected).toBe(true);
      expect(tab("Места").props.accessibilityState.selected).toBe(false);
      expect(rows()).toHaveLength(9);
      expect(screen.queryByTestId("place-row")).toBeNull();
      expect(screen.queryByText("ChatGPT")).toBeNull();
      // Above the list, under the month's sum.
      expect(texts().indexOf("Места")).toBeGreaterThan(texts().indexOf("18\u00A0220\u00A0₴"));
      expect(texts().indexOf("Места")).toBeLessThan(texts().indexOf("Продукты"));
    });

    it("switches to the places and the subscriptions, and back; the second list is only under the categories", async () => {
      await renderWith(<Insights now={now} />, full());
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
      expect(tab("Места").props.accessibilityState.selected).toBe(true);
      expect(screen.queryAllByTestId("insights-row")).toHaveLength(0);
      expect(placeRows()).toHaveLength(5);
      expect(screen.queryByText("Для себя")).toBeNull();
      expect(screen.queryByText("Платежи, налоги и платежи по долгам")).toBeNull();

      await fireEvent.press(tab("Подписки"));
      expect(screen.queryAllByTestId("place-row")).toHaveLength(0);
      expect(screen.getByText("ChatGPT")).toBeTruthy();
      expect(screen.queryByText("Платежи, налоги и платежи по долгам")).toBeNull();

      await fireEvent.press(tab("Категории"));
      expect(rows()).toHaveLength(9);
      expect(screen.getByText("Платежи, налоги и платежи по долгам")).toBeTruthy();
      expect(screen.getByText("Для себя")).toBeTruthy();
    });

    it("the chosen segment stands out without colour: the native control, dark, with no tint (no blue, no red)", async () => {
      await renderWith(<Insights now={now} />, full());
      await screen.findByText("18\u00A0220\u00A0₴");
      // The mock reports the appearance and any tint the screen sets.
      expect(screen.getByTestId("insights-switch").props.accessibilityHint).toBe("dark");
    });

    it("a segment with nothing in it is not offered", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ places })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(segments()).toEqual(["Категории", "Места"]);
    });

    it("an older server with neither places nor subscriptions: no switch, only the categories", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture()) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByTestId("insights-switch")).toBeNull();
      expect(rows()).toHaveLength(9);
    });

    it("a month without the chosen list goes back to the categories", async () => {
      const insights = jest.fn(async (month?: string) => (month === "2026-10" ? october() : insightsFixture({ places })));
      await renderWith(<Insights now={now} />, fakeApi({ insights }));
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByRole("button", { name: "Продукты: 31\u00A0000\u00A0₴" })).toBeTruthy();
      expect(screen.queryByTestId("place-row")).toBeNull();
    });
  });

  describe("places of the month (В3)", () => {
    const open = async (api = fakeApi({ insights: jest.fn(async () => insightsFixture({ places })) })) => {
      await renderWith(<Insights now={now} />, api);
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
    };

    it("rows: name, visits declined in Russian as a second line, sum", async () => {
      await open();
      expect(placeRows()).toEqual([
        "Сільпо, 1 раз: 7\u00A0480\u00A0₴",
        "АТБ, 2 раза: 4\u00A0215\u00A0₴",
        "Aroma Kava, 5 раз: 2\u00A0240\u00A0₴",
        "Uklon, 11 раз: 1\u00A0960\u00A0₴",
        "Сушия, новое, 21 раз: 1\u00A0380\u00A0₴",
      ]);
      expect(screen.getByText("Сільпо")).toBeTruthy();
      expect(screen.getByText("1 раз")).toBeTruthy();
      expect(screen.getByText("2 раза")).toBeTruthy();
      expect(screen.getByText("21 раз")).toBeTruthy();
      expect(screen.getByText("7\u00A0480\u00A0₴")).toBeTruthy();
      expect(screen.getAllByTestId("place-icon")).toHaveLength(5);
    });

    it("visits decline like the rest of the app's counts", () => {
      expect([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map(visitsText)).toEqual([
        "1 раз",
        "2 раза",
        "4 раза",
        "5 раз",
        "11 раз",
        "12 раз",
        "14 раз",
        "21 раз",
        "22 раза",
        "25 раз",
        "101 раз",
        "111 раз",
      ]);
    });

    it("the tag «новое» only on a new place, grey, no colour", async () => {
      await open();
      const tags = screen.getAllByText("новое");
      expect(tags).toHaveLength(1);
      expect((StyleSheet.flatten(tags[0]!.props.style) as { color?: string }).color).toBe(tokens.color.fg.muted);
      expect(placeRows().filter((r) => r.includes("новое"))).toEqual(["Сушия, новое, 21 раз: 1\u00A0380\u00A0₴"]);
      for (const t of screen.getAllByText(/./)) {
        const c = ((StyleSheet.flatten(t.props.style) ?? {}) as { color?: string }).color;
        expect([tokens.color.status.danger, tokens.color.money.expense]).not.toContain(c);
      }
    });

    it("rows are not buttons, have no chevron and lead nowhere while the server has no place filter", async () => {
      const onOpenCategory = jest.fn();
      const onOpenPlace = jest.fn();
      await renderWith(
        <Insights now={now} onOpenCategory={onOpenCategory} onOpenPlace={onOpenPlace} />,
        fakeApi({ insights: jest.fn(async () => insightsFixture({ places })) }),
        knowing(["other"]),
      );
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
      for (const r of screen.getAllByTestId("place-row")) {
        expect(r.props.accessibilityRole).toBeUndefined();
        expect(r.props.onPress).toBeUndefined();
      }
      expect(screen.queryByRole("button", { name: /Сільпо|АТБ|Aroma|Uklon|Сушия/ })).toBeNull();
      expect(screen.queryAllByTestId("row-chevron")).toHaveLength(0);
      await fireEvent.press(screen.getByText("Сільпо"));
      expect(onOpenCategory).not.toHaveBeenCalled();
      expect(onOpenPlace).not.toHaveBeenCalled();
    });

    it("once the server takes the place filter, a row is a button to that place's operations (ЯВ23)", async () => {
      const onOpenPlace = jest.fn();
      await renderWith(
        <Insights now={now} onOpenPlace={onOpenPlace} />,
        fakeApi({ insights: jest.fn(async () => insightsFixture({ places })) }),
        knowing(),
      );
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
      for (const r of screen.getAllByTestId("place-row")) expect(r.props.accessibilityRole).toBe("button");
      expect(screen.getAllByTestId("row-chevron")).toHaveLength(5);
      await fireEvent.press(screen.getByRole("button", { name: "АТБ, 2 раза: 4\u00A0215\u00A0₴" }));
      expect(onOpenPlace).toHaveBeenCalledTimes(1);
      expect(onOpenPlace).toHaveBeenLastCalledWith(places[1]!.key, "АТБ", "2026-11-01", "2026-11-16");
      await fireEvent.press(screen.getByRole("button", { name: "Сушия, новое, 21 раз: 1\u00A0380\u00A0₴" }));
      expect(onOpenPlace).toHaveBeenLastCalledWith(places[4]!.key, "Сушия", "2026-11-01", "2026-11-16");
    });

    it("a place of a past month leads to its operations over that whole month (ЯВ23а)", async () => {
      const onOpenPlace = jest.fn();
      const past = [{ ...places[1]!, spent: 512_300, visits: 3 }];
      const insights = jest.fn(async (month?: string) => (month === "2026-10" ? { ...october(), places: past } : insightsFixture({ places })));
      await renderWith(<Insights now={now} onOpenPlace={onOpenPlace} />, fakeApi({ insights }), knowing());
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Места"));
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      await fireEvent.press(await screen.findByRole("button", { name: "АТБ, 3 раза: 5\u00A0123\u00A0₴" }));
      expect(onOpenPlace).toHaveBeenCalledTimes(1);
      expect(onOpenPlace).toHaveBeenCalledWith(places[1]!.key, "АТБ", "2026-10-01", "2026-10-31");
    });

    it("a solid card, not glass", async () => {
      await open();
      const card = StyleSheet.flatten(screen.getByTestId("places-card").props.style) as { backgroundColor?: string };
      expect(card.backgroundColor).toBe(tokens.color.card.fill);
    });

    it("no segment from an older server's answer without the field, nor when there were no places", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ places: [], subscriptions })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByRole("button", { name: "Места" })).toBeNull();
      expect(screen.queryByTestId("places-card")).toBeNull();
    });

    it("the places change with the month", async () => {
      const insights = jest.fn(async (month?: string) =>
        month === "2026-10" ? { ...october(), places: [place("Novus", 310_000, 22)] } : insightsFixture({ places }),
      );
      await open(fakeApi({ insights }));
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByText("Novus")).toBeTruthy();
      expect(placeRows()).toEqual(["Novus, 22 раза: 3\u00A0100\u00A0₴"]);
      expect(screen.queryByText("Сільпо")).toBeNull();
    });
  });

  describe("subscriptions of the month (В4), in place of the sheet", () => {
    const open = async (s: Subscriptions) => {
      await renderWith(<Insights now={now} />, withSubs(s));
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Подписки"));
    };

    it("the total a month first, then the charged ones, then apart the ones not charged for a while", async () => {
      await open(subscriptions);
      expect(screen.getByText("1\u00A0886\u00A0₴ в месяц · 6 подписок")).toBeTruthy();
      expect(screen.getAllByTestId("subscription-row").map((r) => r.props.accessibilityLabel as string)).toEqual([
        "ChatGPT: 830\u00A0₴",
        "Netflix: 349\u00A0₴, подорожала на 50\u00A0₴ в ноябре",
        "Київстар: 250\u00A0₴",
        "Spotify: 199\u00A0₴",
        "YouTube Premium: 159\u00A0₴",
        "iCloud+: 99\u00A0₴",
      ]);
      expect(screen.getByText("Давно не списывались")).toBeTruthy();
      expect(screen.getAllByTestId("subscription-missed-row").map((r) => r.props.accessibilityLabel as string)).toEqual([
        "Megogo: 199\u00A0₴, последний раз 4 авг",
      ]);
      const t = texts();
      expect(t.indexOf("1\u00A0886\u00A0₴ в месяц · 6 подписок")).toBeLessThan(t.indexOf("ChatGPT"));
      expect(t.indexOf("Давно не списывались")).toBeGreaterThan(t.indexOf("iCloud+"));
      // On the screen itself, not in a sheet: no «Закрыть».
      expect(screen.queryByRole("button", { name: "Закрыть" })).toBeNull();
    });

    it("rows are not buttons and have no chevron while the server has no place filter", async () => {
      await renderWith(<Insights now={now} onOpenPlace={jest.fn()} />, withSubs(subscriptions));
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Подписки"));
      for (const r of [...screen.getAllByTestId("subscription-row"), ...screen.getAllByTestId("subscription-missed-row")]) {
        expect(r.props.accessibilityRole).toBeUndefined();
        expect(r.props.onPress).toBeUndefined();
      }
      expect(screen.queryAllByTestId("row-chevron")).toHaveLength(0);
    });

    it("once the server takes the place filter, a row is a button to that place's operations (Я8)", async () => {
      const onOpenPlace = jest.fn();
      await renderWith(<Insights now={now} onOpenPlace={onOpenPlace} />, withSubs(subscriptions), knowing());
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Подписки"));
      const rows = [...screen.getAllByTestId("subscription-row"), ...screen.getAllByTestId("subscription-missed-row")];
      for (const r of rows) expect(r.props.accessibilityRole).toBe("button");
      expect(screen.getAllByTestId("row-chevron")).toHaveLength(7);
      await fireEvent.press(screen.getByRole("button", { name: "Netflix: 349\u00A0₴, подорожала на 50\u00A0₴ в ноябре" }));
      expect(onOpenPlace).toHaveBeenCalledWith("00000000000000b2", "Netflix");
      await fireEvent.press(screen.getByRole("button", { name: "Megogo: 199\u00A0₴, последний раз 4 авг" }));
      expect(onOpenPlace).toHaveBeenLastCalledWith("00000000000000b2", "Megogo");
    });

    it("several subscriptions under one name differ by their last charge (Я8)", async () => {
      const apple = {
        monthly: 63_700,
        items: [
          sub("Apple", 49_900, { key: "00000000000000a1", lastDate: "2026-11-12" }),
          sub("Apple", 9_900, { key: "00000000000000a1", lastDate: "2026-11-03" }),
          sub("Apple", 3_900, { key: "00000000000000a1", lastDate: "2026-11-08" }),
          sub("Spotify", 19_900),
        ],
      };
      await open(apple);
      expect(screen.getAllByTestId("subscription-row").map((r) => r.props.accessibilityLabel as string)).toEqual([
        "Apple: 499\u00A0₴, последнее списание 12 ноя",
        "Apple: 99\u00A0₴, последнее списание 3 ноя",
        "Apple: 39\u00A0₴, последнее списание 8 ноя",
        "Spotify: 199\u00A0₴",
      ]);
      expect(screen.getByText("последнее списание 12 ноя")).toBeTruthy();
    });

    it("no «Не показывать такое» here: that is the observation's", async () => {
      await open(subscriptions);
      expect(screen.queryByText("Не показывать такое")).toBeNull();
    });

    it("a solid card, not glass, with no red", async () => {
      await open(subscriptions);
      for (const id of ["subscriptions-active-card", "subscriptions-missed-card"]) {
        const card = StyleSheet.flatten(screen.getByTestId(id).props.style) as { backgroundColor?: string };
        expect(card.backgroundColor).toBe(tokens.color.card.fill);
      }
      for (const t of screen.getAllByText(/./)) {
        const c = ((StyleSheet.flatten(t.props.style) ?? {}) as { color?: string }).color;
        expect([tokens.color.status.danger, tokens.color.money.expense]).not.toContain(c);
      }
    });

    it("no segment from an older server's answer without the field", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ places })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByRole("button", { name: "Подписки" })).toBeNull();
    });

    it("no segment when none were found", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ places, subscriptions: { monthly: 0, items: [] } })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByRole("button", { name: "Подписки" })).toBeNull();
    });

    it("no segment when every one found has stopped being charged", async () => {
      const gone = { monthly: 0, items: [sub("Megogo", 19_900, { missed: 2 })] };
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ places, subscriptions: gone })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByRole("button", { name: "Подписки" })).toBeNull();
      expect(screen.queryByText(/Megogo/)).toBeNull();
    });
  });

  describe("«Не подписка» (ЯМ6)", () => {
    const ROZETKA = "00000000000000c3";
    const found = (): Sub[] => [
      sub("Netflix", 44_900, { key: "00000000000000a1" }),
      sub("Spotify", 19_900, { key: "00000000000000a2" }),
      sub("Rozetka", 129_900, { key: ROZETKA, lastDate: "2026-11-14" }),
      sub("Rozetka", 49_900, { key: ROZETKA, lastDate: "2026-11-02" }),
      sub("Apple", 37_900, { key: "00000000000000a4" }),
    ];
    /** A server that remembers the marks and answers without the marked places, its total a month summed again. */
    const remembering = (canMark: boolean | "absent" = true) => {
      const marked = new Set<string>();
      const month = () => {
        const items = found().filter((i) => !marked.has(i.key));
        return insightsFixture({ subscriptions: { monthly: items.reduce((s, i) => s + i.amount, 0), items }, ...(canMark === "absent" ? {} : { canMarkNotSubscription: canMark }) });
      };
      return fakeApi({
        insights: jest.fn(async () => month()),
        markNotSubscription: jest.fn(async (key: string) => void marked.add(key)),
        unmarkNotSubscription: jest.fn(async (key: string) => void marked.delete(key)),
      });
    };
    const open = async (api: ReturnType<typeof fakeApi>, client = makeClient(), onOpenPlace?: jest.Mock) => {
      await renderWith(<Insights now={now} onOpenPlace={onOpenPlace} />, api, client);
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Подписки"));
      await screen.findByText("2\u00A0825\u00A0₴ в месяц · 5 подписок");
    };
    const names = () => screen.getAllByTestId("subscription-row").map((r) => r.props.accessibilityLabel as string);
    const row = (name: string) => screen.getAllByTestId("subscription-row").find((r) => (r.props.accessibilityLabel as string).startsWith(name))!;
    const swipe = (n: number) => screen.getAllByTestId("subscription-swipe")[n]!;
    /** A finger from the right of the row to `toX`, the row being 358 points wide. */
    const drag = async (target: ReturnType<typeof swipe>, toX: number) => {
      await fireEvent(target, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 358, height: 52 } } });
      await fireEvent(target, "touchStart", { nativeEvent: { pageX: 300, pageY: 400 } });
      expect(target.props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 290, pageY: 401 } })).toBe(true);
      await fireEvent(target, "responderGrant", { nativeEvent: { pageX: 290, pageY: 401 } });
      await fireEvent(target, "responderMove", { nativeEvent: { pageX: toX, pageY: 402 } });
      await fireEvent(target, "responderRelease", { nativeEvent: { pageX: toX, pageY: 402 } });
    };

    it("an older server, or one that does not say it remembers: no swipe and no VoiceOver action", async () => {
      for (const canMark of ["absent", false] as const) {
        const { unmount } = await renderWith(<Insights now={now} />, remembering(canMark));
        await screen.findByText("18\u00A0220\u00A0₴");
        await fireEvent.press(tab("Подписки"));
        expect(screen.queryAllByTestId("subscription-swipe")).toHaveLength(0);
        expect(screen.queryAllByText("Не подписка", { includeHiddenElements: true })).toHaveLength(0);
        for (const r of screen.getAllByTestId("subscription-row")) expect(r.props.accessibilityActions).toBeUndefined();
        await unmount();
      }
    });

    it("a swipe left shows a calm grey «Не подписка»; it marks the place and every row of it leaves, the total summed again", async () => {
      const api = remembering();
      await open(api);
      // Closed, the button is hidden from VoiceOver: the row's own action does it there.
      expect(screen.queryByRole("button", { name: "Не подписка" })).toBeNull();
      await drag(swipe(2), 180);
      const button = await screen.findByRole("button", { name: "Не подписка" });
      const fill = StyleSheet.flatten(screen.getByTestId("not-subscription-button").props.style) as { backgroundColor?: string };
      expect(fill.backgroundColor).toBe(tokens.color.surface.overlay);
      const text = StyleSheet.flatten(screen.getAllByText("Не подписка")[0]!.props.style) as { color?: string };
      expect([tokens.color.status.danger, tokens.color.money.expense]).not.toContain(text.color);
      expect(api.markNotSubscription).not.toHaveBeenCalled();
      await fireEvent.press(button);
      expect(api.markNotSubscription).toHaveBeenCalledWith(ROZETKA);
      expect(await screen.findByText("1\u00A0027\u00A0₴ в месяц · 3 подписки")).toBeTruthy();
      expect(names()).toEqual(["Netflix: 449\u00A0₴", "Spotify: 199\u00A0₴", "Apple: 379\u00A0₴"]);
      expect(screen.getByText("Убрали из подписок")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Вернуть" })).toBeTruthy();
    });

    it("a full swipe marks at once, with no second tap", async () => {
      const api = remembering();
      await open(api);
      await drag(swipe(0), 20);
      await waitFor(() => expect(api.markNotSubscription).toHaveBeenCalledWith("00000000000000a1"));
      expect(await screen.findByText("Убрали из подписок")).toBeTruthy();
      await waitFor(() => expect(names()).not.toContain("Netflix: 449\u00A0₴"));
    });

    it("a short swipe goes back and marks nothing", async () => {
      const api = remembering();
      await open(api);
      await drag(swipe(1), 270);
      expect(screen.queryByRole("button", { name: "Не подписка" })).toBeNull();
      expect(api.markNotSubscription).not.toHaveBeenCalled();
    });

    it("VoiceOver: the row's action «Не подписка» does what the swipe does", async () => {
      const api = remembering();
      await open(api);
      const r = row("Spotify");
      expect(r.props.accessibilityActions).toEqual([{ name: "notSubscription", label: "Не подписка" }]);
      await fireEvent(r, "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
      expect(api.markNotSubscription).toHaveBeenCalledWith("00000000000000a2");
      expect(await screen.findByText("Убрали из подписок")).toBeTruthy();
    });

    it("«Вернуть» takes the mark back and the rows return as they were", async () => {
      const api = remembering();
      await open(api);
      await fireEvent(row("Rozetka"), "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
      await screen.findByText("1\u00A0027\u00A0₴ в месяц · 3 подписки");
      await fireEvent.press(screen.getByRole("button", { name: "Вернуть" }));
      expect(api.unmarkNotSubscription).toHaveBeenCalledWith(ROZETKA);
      expect(await screen.findByText("2\u00A0825\u00A0₴ в месяц · 5 подписок")).toBeTruthy();
      expect(names()).toEqual([
        "Netflix: 449\u00A0₴",
        "Spotify: 199\u00A0₴",
        "Rozetka: 1\u00A0299\u00A0₴, последнее списание 14 ноя",
        "Rozetka: 499\u00A0₴, последнее списание 2 ноя",
        "Apple: 379\u00A0₴",
      ]);
      expect(screen.queryByText("Убрали из подписок")).toBeNull();
    });

    it("the floating line leaves by itself after 5 seconds", async () => {
      jest.useFakeTimers();
      try {
        const api = remembering();
        await open(api);
        await fireEvent(row("Apple"), "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0);
        });
        expect(screen.getByText("Убрали из подписок")).toBeTruthy();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(4_900);
        });
        expect(screen.getByText("Убрали из подписок")).toBeTruthy();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(200);
        });
        expect(screen.queryByText("Убрали из подписок")).toBeNull();
        expect(api.unmarkNotSubscription).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it("a tap on the row still opens the place's operations (Я8)", async () => {
      const onOpenPlace = jest.fn();
      await open(remembering(), knowing(), onOpenPlace);
      await fireEvent.press(row("Netflix"));
      expect(onOpenPlace).toHaveBeenCalledWith("00000000000000a1", "Netflix");
    });

    it("the last subscription marked: the segment goes, the line with «Вернуть» stays", async () => {
      const api = fakeApi({
        insights: jest.fn()
          .mockResolvedValueOnce(insightsFixture({ subscriptions: { monthly: 19_900, items: [sub("Spotify", 19_900)] }, canMarkNotSubscription: true }))
          .mockResolvedValue(insightsFixture({ subscriptions: { monthly: 0, items: [] }, canMarkNotSubscription: true })),
      });
      await renderWith(<Insights now={now} />, api);
      await screen.findByText("18\u00A0220\u00A0₴");
      await fireEvent.press(tab("Подписки"));
      await fireEvent(row("Spotify"), "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
      await waitFor(() => expect(screen.queryByRole("button", { name: "Подписки" })).toBeNull());
      expect(screen.getByRole("button", { name: "Вернуть" })).toBeTruthy();
    });

    it("the mark refreshes «Итоги» and today's observation, which names the subscriptions too", async () => {
      const api = remembering();
      await open(api);
      // «Итоги» watch the observation themselves (Н1д), so one that is no longer true is asked for again at once.
      await waitFor(() => expect(api.observation).toHaveBeenCalledTimes(1));
      await fireEvent(row("Netflix"), "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
      await waitFor(() => expect(api.observation).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(api.insights.mock.calls.length).toBeGreaterThan(1));
    });

    it("when the server refuses, the row stays and a calm line says so, with no «Вернуть»", async () => {
      const api = remembering();
      api.markNotSubscription.mockRejectedValueOnce(new ApiError(500));
      await open(api);
      await fireEvent(row("Netflix"), "accessibilityAction", { nativeEvent: { actionName: "notSubscription" } });
      expect(await screen.findByText("Не получилось убрать из подписок. Попробуйте ещё раз.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Вернуть" })).toBeNull();
      expect(names()).toContain("Netflix: 449\u00A0₴");
    });
  });

  describe("own categories (В5)", () => {
    const LIST: CategoryDto[] = [
      { key: "groceries", name: "Еда", icon: "cart", system: false },
      { key: "uncategorized", name: "Без категории", icon: "circle", system: true },
    ];
    const month = () => insightsFixture({ categories: [{ category: "groceries", spent: 880_000, previousSpent: 900_000, count: 12 }] });

    it("names the categories as the server does", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories: jest.fn(async () => LIST) }));
      expect(await screen.findByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" })).toBeTruthy();
    });

    it("an older server keeps today's names and has no «Править»", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories: jest.fn(async () => null) }));
      expect(await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Править" })).toBeNull();
      expect(screen.queryByText("Изменить категории")).toBeNull();
    });

    it("«Править» in the corner, above the title, opens «Категории»", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories: jest.fn(async () => LIST) }));
      await screen.findByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" });
      const edit = await screen.findByRole("button", { name: "Править" });
      expect(texts().indexOf("Править")).toBeLessThan(texts().indexOf("Итоги"));
      expect(screen.queryByText("Изменить категории")).toBeNull();
      await fireEvent.press(edit);
      expect(await screen.findByText("Порядок — как в карточке операции")).toBeTruthy();
    });

    it("a renamed category is named anew in «Итоги»", async () => {
      let list = LIST;
      const insights = jest.fn(async () => month());
      const api = fakeApi({
        insights,
        categories: jest.fn(async () => list),
        patchCategory: jest.fn(async () => ((list = [{ ...LIST[0]!, name: "Супермаркет" }, LIST[1]!]), list[0]!)),
      });
      await renderWith(<Insights now={now} />, api);
      await screen.findByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" });
      await fireEvent.press(await screen.findByRole("button", { name: "Править" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Еда" }));
      await fireEvent.changeText(await screen.findByLabelText("Название"), "Супермаркет");
      await fireEvent.press(screen.getByRole("button", { name: "Сохранить" }));
      await waitFor(() => expect(api.patchCategory).toHaveBeenCalledWith("groceries", { name: "Супермаркет" }));
      expect(await screen.findByRole("button", { name: "Супермаркет: 8\u00A0800\u00A0₴" })).toBeTruthy();
      expect(insights.mock.calls.length).toBeGreaterThan(1);
    });

    describe("when the list did not load (ЯВ9)", () => {
      const edit = () => screen.queryByRole("button", { name: "Править" });
      const control = () => screen.getByTestId("insights-scroll").props.refreshControl.props as { refreshing: boolean; onRefresh: () => void };
      const pull = () => act(async () => control().onRefresh());
      /** An answer the test gives when it chooses. */
      const held = <T,>() => {
        let resolve!: (v: T) => void;
        let reject!: (e: Error) => void;
        const promise = new Promise<T>((yes, no) => {
          resolve = yes;
          reject = no;
        });
        return { promise, answer: (v: T) => act(async () => resolve(v)), fail: () => act(async () => reject(new ApiError(500))) };
      };

      it("«Править» stays, and a press on it loads the list again", async () => {
        const again = held<CategoryDto[]>();
        const categories = jest.fn().mockRejectedValueOnce(new ApiError(500)).mockReturnValue(again.promise);
        await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories }));
        await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" });
        await waitFor(() => expect(edit()).toBeTruthy());
        expect(categories).toHaveBeenCalledTimes(1);
        await fireEvent.press(edit()!);
        await screen.findByText("Порядок — как в карточке операции");
        await passTime(1);
        expect(categories).toHaveBeenCalledTimes(2);
        await again.answer(LIST);
        expect(await screen.findByRole("button", { name: "Новая категория" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" })).toBeTruthy();
      });

      it("a pull loads it again: «Править» does not blink away meanwhile, the spinner waits for both answers", async () => {
        const again = held<CategoryDto[]>();
        const categories = jest.fn().mockRejectedValueOnce(new ApiError(500)).mockReturnValue(again.promise);
        const insights = jest.fn(async () => month());
        await renderWith(<Insights now={now} />, fakeApi({ insights, categories }));
        await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" });
        await waitFor(() => expect(edit()).toBeTruthy());
        await pull();
        await passTime(1);
        expect(insights).toHaveBeenCalledTimes(2);
        expect(categories).toHaveBeenCalledTimes(2);
        expect(edit()).toBeTruthy();
        expect(control().refreshing).toBe(true);
        await again.answer(LIST);
        expect(await screen.findByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" })).toBeTruthy();
        await waitFor(() => expect(control().refreshing).toBe(false));
        expect(edit()).toBeTruthy();
      });

      it("the list failing on a pull does not stop «Итоги»: they refresh, and the spinner waits for them and ends", async () => {
        const fresh = held<InsightsMonthDto>();
        const insights = jest.fn().mockResolvedValueOnce(month()).mockReturnValue(fresh.promise);
        const categories = jest.fn().mockRejectedValue(new ApiError(500));
        await renderWith(<Insights now={now} />, fakeApi({ insights, categories }));
        await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" });
        await waitFor(() => expect(edit()).toBeTruthy());
        await pull();
        await passTime(1);
        expect(categories).toHaveBeenCalledTimes(2);
        expect(control().refreshing).toBe(true);
        await fresh.answer(insightsFixture({ categories: [{ category: "groceries", spent: 900_000, previousSpent: 900_000, count: 13 }] }));
        expect(await screen.findByRole("button", { name: "Продукты: 9\u00A0000\u00A0₴" })).toBeTruthy();
        await waitFor(() => expect(control().refreshing).toBe(false));
        expect(edit()).toBeTruthy();
      });

      it("a list loaded before stays when a pull fails to refresh it", async () => {
        const again = held<CategoryDto[]>();
        const categories = jest.fn().mockResolvedValueOnce(LIST).mockReturnValue(again.promise);
        await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories }));
        await screen.findByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" });
        await pull();
        await passTime(1);
        expect(categories).toHaveBeenCalledTimes(2);
        await again.fail();
        await waitFor(() => expect(control().refreshing).toBe(false));
        expect(screen.getByRole("button", { name: "Еда: 8\u00A0800\u00A0₴" })).toBeTruthy();
        expect(edit()).toBeTruthy();
      });

      it("no «Править» before the first answer, so it does not flash on an older server", async () => {
        const first = held<CategoryDto[] | null>();
        await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => month()), categories: jest.fn(() => first.promise) }));
        await screen.findByRole("button", { name: "Продукты: 8\u00A0800\u00A0₴" });
        expect(edit()).toBeNull();
        await first.answer(null);
        await passTime(1);
        expect(edit()).toBeNull();
      });
    });
  });

  describe("«Желаемое» (В6)", () => {
    const NAME = "Для себя: 3\u00A0600\u00A0₴";

    it("a row in the second list with only the server's «желаемое» and a chevron; no derived «нужное»", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ wanted: 360_000, previousWanted: 300_000, otherPayments: 1_870_500 })) }));
      const row = await screen.findByRole("button", { name: NAME });
      expect(screen.getByText("Для себя")).toBeTruthy();
      expect(screen.getByText("3\u00A0600\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/Нужное/)).toBeNull();
      expect(screen.queryByText(/(?<!\d ?)14 620 ₴/)).toBeNull();
      // «Потрачено» stays as it was, and the old line under it is gone.
      expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/Из них на желаемое/)).toBeNull();
      const t = texts();
      expect(t.indexOf("Для себя")).toBeGreaterThan(t.indexOf("Связь"));
      expect(t.indexOf("Для себя")).toBeLessThan(t.indexOf("Платежи, налоги и платежи по долгам"));
      // Nine categories and this row carry a chevron.
      expect(screen.getAllByTestId("row-chevron")).toHaveLength(10);
      expect((StyleSheet.flatten(row.props.style) as { minHeight?: number }).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    });

    it("a tap leads to the operations of «желаемое» over the month's days", async () => {
      const onOpenWanted = jest.fn();
      await renderWith(<Insights now={now} onOpenWanted={onOpenWanted} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ wanted: 360_000 })) }));
      await fireEvent.press(await screen.findByRole("button", { name: NAME }));
      expect(onOpenWanted).toHaveBeenCalledWith("2026-11-01", "2026-11-16");
    });

    it("no row from an older server's answer without the field", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture()) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByText(/для себя/i)).toBeNull();
    });

    it("no row when nothing went on «желаемое»", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ wanted: 0 })) }));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.queryByText(/для себя/i)).toBeNull();
    });

    it("no row when «желаемое» is more than all that was spent (refunds on «нужное»)", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ spent: 100_000, wanted: 150_000 })) }));
      await screen.findByText("1\u00A0000\u00A0₴");
      expect(screen.queryByText(/для себя/i)).toBeNull();
    });

    it("the row shows when «желаемое» is all that was spent", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ insights: jest.fn(async () => insightsFixture({ spent: 100_000, wanted: 100_000 })) }));
      expect(await screen.findByRole("button", { name: "Для себя: 1\u00A0000\u00A0₴" })).toBeTruthy();
    });
  });

  describe("today's observation (В7, Н1д): one line over the month's figures", () => {
    const month: ObservationDto = { kind: "spike", period: "month", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-16" };
    const week: ObservationDto = { ...month, period: "week", category: "groceries", spent: 214_000, usual: 140_000, from: "2026-11-10" };
    const subs: ObservationDto = { kind: "subscriptions", period: null, category: null, spent: null, usual: null, amount: 51_900, from: "2026-11-16", to: "2026-11-22" };
    const MONTH_TEXT = "Кафе и рестораны с начала ноября 4\u00A0820\u00A0₴. Обычно к этому дню около 3\u00A0100\u00A0₴.";
    const WEEK_TEXT = "Продукты за неделю 2\u00A0140\u00A0₴. Обычно около 1\u00A0400\u00A0₴.";
    const SUBS_TEXT = "На этой неделе спишутся подписки: около 519\u00A0₴.";
    /** A server whose observation stays once it is marked shown, as the real one's does. */
    const noticing = (o: ObservationDto, over: Parameters<typeof fakeApi>[0] = {}) =>
      fakeApi({ observation: jest.fn(async () => o), observationShown: jest.fn(async () => o), ...over });
    const line = () => screen.queryByTestId("insights-observation");

    for (const [name, o, text] of [
      ["a month's spike", month, MONTH_TEXT],
      ["a week's spike", week, WEEK_TEXT],
      ["the subscriptions to come", subs, SUBS_TEXT],
    ] as const) {
      it(`${name}: a button with the whole phrase, under the month and over its sum`, async () => {
        await renderWith(<Insights now={now} />, noticing(o));
        const button = await screen.findByRole("button", { name: text });
        expect(button).toBe(screen.getByTestId("insights-observation"));
        await screen.findByText("18\u00A0220\u00A0₴");
        const t = texts();
        expect(t.indexOf(text)).toBeGreaterThan(t.indexOf("Ноябрь, 1–16"));
        expect(t.indexOf(text)).toBeLessThan(t.indexOf("18\u00A0220\u00A0₴"));
      });
    }

    it("plain text with a quiet chevron, from the left as the rest of «Итоги»: no card, no accent colour", async () => {
      await renderWith(<Insights now={now} />, noticing(month));
      const row = StyleSheet.flatten((await screen.findByTestId("insights-observation")).props.style) as Record<string, unknown>;
      expect(row.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
      expect(row.justifyContent).toBe("flex-start");
      expect(row.backgroundColor).toBeUndefined();
      expect(row.borderWidth).toBeUndefined();
      const words = StyleSheet.flatten(screen.getByText(MONTH_TEXT).props.style) as { color?: string; textAlign?: string };
      expect(words.color).toBe(tokens.color.fg.default);
      expect(words.textAlign).toBeUndefined();
      expect(within(screen.getByTestId("insights-observation")).getByTestId("insights-observation-chevron")).toBeTruthy();
    });

    it("a spike opens its category over its own days, and is marked shown once a day", async () => {
      const onOpenObservation = jest.fn();
      const onOpenCategory = jest.fn();
      const api = noticing(month);
      const { client, unmount } = await renderWith(<Insights now={now} onOpenObservation={onOpenObservation} onOpenCategory={onOpenCategory} />, api);
      await fireEvent.press(await screen.findByText(MONTH_TEXT));
      expect(onOpenObservation).toHaveBeenCalledWith("cafe", "2026-11-01", "2026-11-16");
      expect(onOpenCategory).not.toHaveBeenCalled();
      await waitFor(() => expect(api.observationShown).toHaveBeenCalledWith({ kind: "spike", category: "cafe" }));
      // The mark is the app's own, not the person's: the phone is not tapped (Н6).
      await act(async () => undefined);
      expect(Haptics.impactAsync).not.toHaveBeenCalled();
      // «Итоги» shown again the same day do not mark it again.
      await unmount();
      await renderWith(<Insights now={now} />, api, client);
      await screen.findByText(MONTH_TEXT);
      await act(async () => undefined);
      expect(api.observationShown).toHaveBeenCalledTimes(1);
    });

    it("is marked shown only once the tab is the one on the screen: every tab is mounted at launch", async () => {
      const api = noticing(month);
      function Tab() {
        const [focused, setFocused] = useState(false);
        return (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="открыть вкладку" onPress={() => setFocused(true)} />
            <Insights now={now} focused={focused} />
          </>
        );
      }
      await renderWith(<Tab />, api);
      await screen.findByText(MONTH_TEXT);
      await act(async () => undefined);
      expect(api.observationShown).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole("button", { name: "открыть вкладку" }));
      await waitFor(() => expect(api.observationShown).toHaveBeenCalledTimes(1));
      expect(screen.getByText(MONTH_TEXT)).toBeTruthy();
    });

    it("is about these days: a past month has no line, and coming back does not mark it again", async () => {
      const api = noticing(month, { insights: jest.fn(async (m?: string) => (m === "2026-10" ? october() : insightsFixture())) });
      await renderWith(<Insights now={now} />, api);
      await screen.findByText(MONTH_TEXT);
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      await screen.findByText("потрачено · в сентябре 29\u00A0500\u00A0₴");
      expect(line()).toBeNull();
      expect(screen.queryByText(MONTH_TEXT)).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
      expect(await screen.findByText(MONTH_TEXT)).toBeTruthy();
      await act(async () => undefined);
      expect(api.observationShown).toHaveBeenCalledTimes(1);
    });

    it("does not look at «Сегодня»: a hard day there does not hide the line here", async () => {
      const api = noticing(month);
      await renderWith(<Insights now={now} />, api);
      expect(await screen.findByText(MONTH_TEXT)).toBeTruthy();
      expect(api.today).not.toHaveBeenCalled();
    });

    it("no observation today: no line and nothing marked", async () => {
      const api = fakeApi();
      await renderWith(<Insights now={now} />, api);
      await screen.findByText("18\u00A0220\u00A0₴");
      await waitFor(() => expect(api.observation).toHaveBeenCalled());
      await act(async () => undefined);
      expect(line()).toBeNull();
      expect(api.observationShown).not.toHaveBeenCalled();
    });

    it("a failed request for it: no line and no error words, the month as it is", async () => {
      const observation = jest.fn(async () => {
        throw new ApiError(500);
      });
      await renderWith(<Insights now={now} />, fakeApi({ observation }));
      await screen.findByText("18\u00A0220\u00A0₴");
      await waitFor(() => expect(observation).toHaveBeenCalled());
      await act(async () => undefined);
      expect(line()).toBeNull();
      expect(screen.queryByText(/Не получилось/)).toBeNull();
    });

    it("while it is still asked for: no line, and the month does not wait for it", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ observation: jest.fn(() => new Promise(() => undefined)) }));
      expect(await screen.findByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(line()).toBeNull();
    });

    it("an older server without «Итоги», or «Итоги» that did not load: no line over the words", async () => {
      const older = await renderWith(<Insights now={now} />, noticing(month, { insights: jest.fn(async () => null) }));
      await screen.findByText("Итоги появятся после обновления сервера.");
      await act(async () => undefined);
      expect(line()).toBeNull();
      await older.unmount();
      const failing = noticing(month, { insights: jest.fn().mockRejectedValue(new ApiError(500)) });
      await renderWith(<Insights now={now} />, failing);
      await screen.findByText("Не получилось загрузить итоги. Проверьте связь и попробуйте ещё раз.");
      await act(async () => undefined);
      expect(line()).toBeNull();
      expect(failing.observationShown).not.toHaveBeenCalled();
    });

    it("an observation with nothing to say well (a month's spike in the month's first days): no line, not marked", async () => {
      const early = () => new Date("2026-12-03T10:00:00Z");
      const o: ObservationDto = { ...month, from: "2026-12-01", to: "2026-12-03" };
      const api = noticing(o, { insights: jest.fn(async () => insightsFixture({ month: "2026-12", through: "2026-12-03", previous: { from: "2026-11-01", to: "2026-11-03" } })) });
      await renderWith(<Insights now={early} />, api);
      // In the first days the screen opens on the month before (Н4): the observation's month is a tap away.
      await fireEvent.press(await screen.findByTestId("insights-running-month"));
      await screen.findByText("18\u00A0220\u00A0₴");
      expect(screen.getByText("Декабрь, 1–3")).toBeTruthy();
      await waitFor(() => expect(api.observation).toHaveBeenCalled());
      await act(async () => undefined);
      expect(line()).toBeNull();
      expect(api.observationShown).not.toHaveBeenCalled();
    });

    it("another observation by the time it is marked (409): it is asked for again, and the line is not kept", async () => {
      const observation = jest.fn().mockResolvedValueOnce(month).mockResolvedValue(null);
      const observationShown = jest.fn(async () => {
        throw new ApiError(409);
      });
      await renderWith(<Insights now={now} />, fakeApi({ observation, observationShown }));
      await waitFor(() => expect(observationShown).toHaveBeenCalledWith({ kind: "spike", category: "cafe" }));
      await waitFor(() => expect(observation).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(line()).toBeNull());
      expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
    });

    describe("the subscriptions to come", () => {
      const dismiss = () => screen.queryByRole("button", { name: "Не показывать такое" });

      it("open their list in a sheet, with the figures of «Итоги»; closing it keeps the line", async () => {
        const onOpenObservation = jest.fn();
        const api = noticing(subs, { insights: jest.fn(async () => insightsFixture({ subscriptions })) });
        await renderWith(<Insights now={now} onOpenObservation={onOpenObservation} />, api);
        await screen.findByText("18\u00A0220\u00A0₴");
        expect(dismiss()).toBeNull();
        await fireEvent.press(await screen.findByText(SUBS_TEXT));
        expect(await screen.findByRole("button", { name: "Не показывать такое" })).toBeTruthy();
        expect(screen.getByText("1\u00A0886\u00A0₴ в месяц · 6 подписок")).toBeTruthy();
        expect(screen.getAllByTestId("subscription-row")).toHaveLength(6);
        expect(onOpenObservation).not.toHaveBeenCalled();
        await waitFor(() => expect(api.observationShown).toHaveBeenCalledWith({ kind: "subscriptions", category: null }));
        await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
        await waitFor(() => expect(dismiss()).toBeNull());
        expect(screen.getByText(SUBS_TEXT)).toBeTruthy();
        expect(api.dismissObservation).not.toHaveBeenCalled();
      });

      it("«Не показывать такое» tells the server, closes the sheet and takes the line away", async () => {
        const observation = jest.fn().mockResolvedValueOnce(subs).mockResolvedValue(null);
        const api = fakeApi({ observation, observationShown: jest.fn(async () => subs), insights: jest.fn(async () => insightsFixture({ subscriptions })) });
        await renderWith(<Insights now={now} />, api);
        await fireEvent.press(await screen.findByText(SUBS_TEXT));
        await fireEvent.press(await screen.findByRole("button", { name: "Не показывать такое" }));
        expect(api.dismissObservation).toHaveBeenCalledWith({ kind: "subscriptions", category: null });
        await waitFor(() => expect(dismiss()).toBeNull());
        await waitFor(() => expect(line()).toBeNull());
        expect(screen.queryByText(SUBS_TEXT)).toBeNull();
        // The month and its own «Подписки» stay.
        expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
        expect(tab("Подписки")).toBeTruthy();
      });

      it("«Не показывать такое» that did not reach the server says so, and the line stays (ЯВ11)", async () => {
        const dismissObservation = jest.fn(async () => {
          throw new ApiError(500);
        });
        const api = fakeApi({
          observation: jest.fn(async () => subs),
          observationShown: jest.fn(async () => subs),
          dismissObservation,
          insights: jest.fn(async () => insightsFixture({ subscriptions })),
        });
        await renderWith(<Insights now={now} />, api);
        await fireEvent.press(await screen.findByText(SUBS_TEXT));
        await fireEvent.press(await screen.findByRole("button", { name: "Не показывать такое" }));
        await waitFor(() => expect(dismissObservation).toHaveBeenCalledWith({ kind: "subscriptions", category: null }));
        // The same floating line as a failed «Не подписка», with nothing to give back.
        expect(await screen.findByText("Не получилось скрыть. Попробуйте ещё раз.")).toBeTruthy();
        expect(within(screen.getByTestId("insights-notice")).queryByRole("button", { name: "Вернуть" })).toBeNull();
        await waitFor(() => expect(dismiss()).toBeNull());
        expect(screen.getByText(SUBS_TEXT)).toBeTruthy();
      });
    });
  });
});

describe("Insights: sorting the operations with no category (Н2)", () => {
  const categories = [
    { category: "uncategorized", spent: 480_000, previousSpent: 0, count: 2 },
    { category: "groceries", spent: 80_000, previousSpent: 0, count: 1 },
  ];
  const one = (id: number, over = {}) => txFixture({ id, description: `Покупка ${id}`, counterKey: `k${id}`, category: null, ...over });
  /** Two pages; one row is a shortage of cash, which the category's own count leaves out. */
  const pages = () =>
    jest.fn(async ({ cursor }: { cursor?: string }) =>
      cursor === undefined
        ? { items: [one(1), one(2)], nextCursor: "next", dayTotals: {} }
        : { items: [one(3, { manual: true, accountKind: "cash", inLimit: false })], nextCursor: null, dayTotals: {} },
    );
  const month = () => jest.fn(async (m?: string) => (m === "2026-10" ? { ...october(), categories } : insightsFixture({ categories })));

  it("under «Без категории» stands «Разобрать N операций», counted by the operations themselves, every page", async () => {
    const transactions = pages();
    await renderWith(<Insights now={now} />, fakeApi({ insights: month(), transactions }));
    expect(await screen.findByRole("button", { name: "Разобрать 3 операции" })).toBeTruthy();
    expect(transactions).toHaveBeenCalledWith({ cursor: undefined, group: "spend", category: "uncategorized", from: "2026-11-01", to: "2026-11-16" });
    const order = screen.getAllByText(/^(Без категории|Разобрать 3 операции|Продукты)$/).map((t) => t.props.children);
    expect(order).toEqual(["Без категории", "Разобрать 3 операции", "Продукты"]);
    await fireEvent.press(screen.getByRole("button", { name: "Разобрать 3 операции" }));
    expect(await screen.findByText("Разбор · 1 из 3")).toBeTruthy();
  });

  it("a finished month sorts its own days", async () => {
    const transactions = pages();
    await renderWith(<Insights now={now} />, fakeApi({ insights: month(), transactions }));
    await screen.findByRole("button", { name: "Разобрать 3 операции" });
    await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
    await waitFor(() =>
      expect(transactions).toHaveBeenCalledWith({ cursor: undefined, group: "spend", category: "uncategorized", from: "2026-10-01", to: "2026-10-31" }),
    );
    expect(await screen.findByRole("button", { name: "Разобрать 3 операции" })).toBeTruthy();
  });

  it("nothing with no category: no line, and the operations are not asked for", async () => {
    const api = fakeApi();
    await renderWith(<Insights now={now} />, api);
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(screen.queryByTestId("triage-row")).toBeNull();
    expect(api.transactions).not.toHaveBeenCalled();
  });

  it("not on the screen: the operations are not asked for", async () => {
    const api = fakeApi({ insights: month(), transactions: pages() });
    await renderWith(<Insights now={now} focused={false} />, api);
    await screen.findByText("4\u00A0800\u00A0₴");
    expect(api.transactions).not.toHaveBeenCalled();
  });

  it("a page that did not load is said with «Повторить», never a count of a part", async () => {
    const good = pages();
    const transactions = jest.fn(async (q: { cursor?: string }) => {
      if (q.cursor !== undefined && transactions.mock.calls.length <= 2) throw new ApiError(500);
      return good(q);
    });
    await renderWith(<Insights now={now} />, fakeApi({ insights: month(), transactions }));
    expect(await screen.findByText("Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
    expect(screen.queryByTestId("triage-row")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("button", { name: "Разобрать 3 операции" })).toBeTruthy();
  });

  describe("tapped while its list is being asked for again (back from «Операции», one sorted there)", () => {
    const LOADING = { name: "Разобрать 2 операции" };
    /** The cache has 1 and 2; the fresh list waits for the test, and the line stays in place meanwhile. */
    const back = async () => {
      let answer: (ids: number[] | null) => void = () => undefined;
      const transactions = jest.fn(async () => ({ items: [one(1), one(2)], nextCursor: null as string | null, dayTotals: {} }));
      const { client } = await renderWith(<Insights now={now} />, fakeApi({ insights: month(), transactions }));
      await screen.findByRole("button", LOADING);
      transactions.mockImplementation(
        () => new Promise((r, fail) => (answer = (ids) => (ids ? r({ items: ids.map((id) => one(id)), nextCursor: null, dayTotals: {} }) : fail(new ApiError(500))))),
      );
      await act(async () => void client.invalidateQueries({ queryKey: ["transactions"] }));
      await passTime(1);
      await fireEvent.press(screen.getByRole("button", LOADING));
      expect(screen.getByText("Разбор")).toBeTruthy();
      expect(screen.queryByTestId("triage-operation")).toBeNull();
      return { answer: (ids: number[] | null) => act(async () => answer(ids)) };
    };

    it("opens on what the server has now, never on one sorted already", async () => {
      const { answer } = await back();
      await answer([2]);
      expect(await screen.findByText("Разбор · 1 из 1")).toBeTruthy();
      expect(screen.getByText("Покупка 2")).toBeTruthy();
      expect(screen.queryByText("Покупка 1")).toBeNull();
    });

    it("nothing left: the end at once", async () => {
      const { answer } = await back();
      await answer([]);
      expect(await screen.findByText("Всё разобрано")).toBeTruthy();
    });

    it("the list not loading does not hold it: it opens on the operations known", async () => {
      const { answer } = await back();
      await answer(null);
      expect(await screen.findByText("Разбор · 1 из 2")).toBeTruthy();
    });
  });

  it("the end stays on the screen after the line under the category is gone", async () => {
    let sorted = false;
    const api = fakeApi({
      insights: jest.fn(async () => insightsFixture({ categories: sorted ? categories.slice(1) : categories })),
      transactions: jest.fn(async () => ({ items: sorted ? [] : [one(1)], nextCursor: null, dayTotals: {} })),
      editTransaction: jest.fn(async () => {
        sorted = true;
        return { transaction: one(1, { category: "cafe" }), updated: 1 };
      }),
    });
    await renderWith(<Insights now={now} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Разобрать 1 операцию" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Кафе и рестораны" }));
    expect(await screen.findByText("Всё разобрано")).toBeTruthy();
    expect(screen.queryByTestId("triage-row", { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    expect(screen.queryByText("Всё разобрано")).toBeNull();
  });
});

describe("Insights with «Скрыть суммы» (Н5)", () => {
  it("writes every amount as dots: the month, the month before, the categories and what VoiceOver reads", async () => {
    await renderWith(<PrivacyProvider store={memoryStore({ [HIDE_AMOUNTS_KEY]: "1" })}><Insights now={now} /></PrivacyProvider>, fakeApi({ insights: jest.fn(async () => insightsFixture()) }));
    expect(await screen.findByText("потрачено · в октябре за те же дни •••\u00A0₴")).toBeTruthy();
    expect(screen.queryByText("18\u00A0220\u00A0₴")).toBeNull();
    expect(rows().length).toBeGreaterThan(0);
    expect(amountsWithDigits()).toEqual([]);
  });
});

describe("the capital chart on «Итоги» (СБ5)", () => {
  /** The 16th of November 2026 in Kyiv: not one of a month's first days, whatever day the tests run on. */
  const DAY = "2026-11-16";
  const HIDDEN = { includeHiddenElements: true };
  /** A row for every day from `first` to `last`: 100 000 ₴ on the first, 1 000 ₴ more each day. */
  const daily = (first: string, last = DAY): CapitalDayDto[] => {
    const days: CapitalDayDto[] = [];
    for (let date = first, i = 0; date <= last; date = shiftDate(date, 1), i++) days.push(capitalDayFixture(date, 10_000_000 + i * 100_000));
    return days;
  };
  /** A server that answers `GET /capital` with the rows of the span asked for, as the real one does. */
  const capitalOf = (days: CapitalDayDto[]) => jest.fn(async (from: string, to: string): Promise<CapitalDto | null> => ({ days: days.filter((d) => d.date >= from && d.date <= to) }));
  const api = (days: CapitalDayDto[]) => fakeApi({ capital: capitalOf(days), insights: jest.fn(async () => insightsFixture()) });
  const periods = () => within(screen.getByTestId("capital-periods")).getAllByRole("button").map((b) => b.props.accessibilityLabel as string);
  const period = (name: string) => within(screen.getByTestId("capital-periods")).getByRole("button", { name });
  const chosen = () => within(screen.getByTestId("capital-periods")).getAllByRole("button").filter((b) => b.props.accessibilityState.selected).map((b) => b.props.accessibilityLabel as string);
  const axis = () => [screen.getByTestId("capital-axis-from", HIDDEN), screen.getByTestId("capital-axis-to", HIDDEN)].map((t) => t.props.children as string);
  const line = () => screen.getByTestId("capital-line").props.accessibilityHint as string;
  const layCanvas = async () => fireEvent(await screen.findByTestId("capital-canvas"), "layout", { nativeEvent: { layout: { width: 320, height: 180 } } });
  /** Everything drawn, in its order on the screen: each node's testID and each text. */
  const drawnOrder = (): string[] => {
    const walk = (node: unknown): string[] => {
      if (typeof node === "string") return [node];
      if (Array.isArray(node)) return node.flatMap(walk);
      if (!node || typeof node !== "object") return [];
      const { props, children } = node as { props?: { testID?: string }; children?: unknown[] | null };
      return [...(props?.testID ? [props.testID] : []), ...(children ?? []).flatMap(walk)];
    };
    return walk(screen.toJSON());
  };
  /** The month's own figures are on the screen: the answer of «Итоги» has come. */
  const loaded = () => screen.findByText("18\u00A0220\u00A0₴");

  it("stands at the top, under the title and over the month: the chart, then its periods, and nothing of «Итоги» is gone", async () => {
    const fake = api(daily("2026-10-28"));
    await renderWith(<Insights now={now} />, fake);
    await loaded();
    await layCanvas();
    const order = drawnOrder();
    const at = (what: string) => order.indexOf(what);
    expect(at("Итоги")).toBeGreaterThanOrEqual(0);
    expect(at("insights-capital")).toBeGreaterThan(at("Итоги"));
    expect(at("capital-chart")).toBeGreaterThan(at("insights-capital"));
    expect(at("capital-periods")).toBeGreaterThan(at("capital-chart"));
    expect(at("Ноябрь, 1–16")).toBeGreaterThan(at("capital-periods"));
    expect(at("18\u00A0220\u00A0₴")).toBeGreaterThan(at("Ноябрь, 1–16"));
    expect(rows().length).toBeGreaterThan(0);
    // The chart as it is on «Сегодня»: its scale, its dates and its sentence for VoiceOver.
    expect(axis()).toEqual(["28 окт", "16 ноя"]);
    expect(line()).toBe("days:20 runs:own20 selected:null");
    expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 28 окт по 16 ноя: было 100\u00A0000\u00A0₴, стало 119\u00A0000\u00A0₴.");
  });

  it("asks the server once, for the longest period ending today, and draws every period from that answer", async () => {
    const fake = api(daily("2026-06-01"));
    await renderWith(<Insights now={now} />, fake);
    await loaded();
    await layCanvas();
    expect(fake.capital).toHaveBeenCalledTimes(1);
    expect(fake.capital).toHaveBeenCalledWith("2025-11-16", DAY);
    for (const name of ["Неделя", "3 мес", "Год", "Месяц"]) await fireEvent.press(period(name));
    expect(fake.capital).toHaveBeenCalledTimes(1);
  });

  describe("the periods", () => {
    it("30 days accumulated: «Неделя» and «Месяц» alone, «Месяц» chosen", async () => {
      await renderWith(<Insights now={now} />, api(daily("2026-10-17")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц"]);
      expect(chosen()).toEqual(["Месяц"]);
      expect(axis()).toEqual(["17 окт", "16 ноя"]);
    });

    it("more than 30 days: «3 мес» appears and draws the days «Месяц» does not reach; no «Год» yet", async () => {
      await renderWith(<Insights now={now} />, api(daily("2026-10-16")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц", "3 мес"]);
      expect(chosen()).toEqual(["Месяц"]);
      expect(axis()).toEqual(["17 окт", "16 ноя"]);
      await fireEvent.press(period("3 мес"));
      expect(chosen()).toEqual(["3 мес"]);
      expect(axis()).toEqual(["16 окт", "16 ноя"]);
      expect(line()).toBe("days:32 runs:own32 selected:null");
      await fireEvent.press(period("Неделя"));
      expect(axis()).toEqual(["9 ноя", "16 ноя"]);
    });

    it("90 days: still no «Год»; more than 90: all four, and «Год» draws them all", async () => {
      const { unmount } = await renderWith(<Insights now={now} />, api(daily("2026-08-18")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц", "3 мес"]);
      await unmount();

      await renderWith(<Insights now={now} />, api(daily("2026-08-17")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц", "3 мес", "Год"]);
      await fireEvent.press(period("3 мес"));
      expect(axis()).toEqual(["18 авг", "16 ноя"]);
      await fireEvent.press(period("Год"));
      expect(chosen()).toEqual(["Год"]);
      expect(axis()).toEqual(["17 авг", "16 ноя"]);
      expect(line()).toBe("days:92 runs:own92 selected:null");
    });

    it("counted by the rows the server gave, not by the calendar: a year asked for, a week of rows, two periods", async () => {
      await renderWith(<Insights now={now} />, api(daily("2026-11-10")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц"]);
    });

    it("the last row is an earlier day's: the periods end on it, and the chart says its date", async () => {
      await renderWith(<Insights now={now} />, api(daily("2026-10-01", "2026-11-12")));
      await loaded();
      await layCanvas();
      expect(periods()).toEqual(["Неделя", "Месяц", "3 мес"]);
      expect(axis()).toEqual(["13 окт", "12 ноя"]);
    });

    it("a chosen period that is no longer offered gives way to «Месяц»", async () => {
      const client = makeClient();
      await renderWith(<Insights now={now} />, api(daily("2026-08-01")), client);
      await loaded();
      await layCanvas();
      await fireEvent.press(period("Год"));
      expect(chosen()).toEqual(["Год"]);
      // The only answer in memory now holds half a month.
      await act(async () => void client.setQueryData(["capital", "2025-11-16", DAY], { days: daily("2026-11-01") }));
      await waitFor(() => expect(periods()).toEqual(["Неделя", "Месяц"]));
      expect(chosen()).toEqual(["Месяц"]);
      expect(axis()).toEqual(["1 ноя", "16 ноя"]);
    });
  });

  describe("no chart: «Итоги» as they were", () => {
    const asBefore = async () => {
      await loaded();
      expect(screen.queryByTestId("insights-capital")).toBeNull();
      expect(screen.queryByTestId("capital-chart")).toBeNull();
      expect(screen.queryByTestId("capital-periods")).toBeNull();
      expect(screen.getByText("Итоги")).toBeTruthy();
      expect(screen.getByText("Ноябрь, 1–16")).toBeTruthy();
      expect(rows().length).toBeGreaterThan(0);
      expect(screen.queryByText(/Не получилось/)).toBeNull();
    };

    it("an older server has no `GET /capital`", async () => {
      const fake = fakeApi({ insights: jest.fn(async () => insightsFixture()) });
      await renderWith(<Insights now={now} />, fake);
      await waitFor(() => expect(fake.capital).toHaveBeenCalled());
      await asBefore();
    });

    it("the server has no days at all", async () => {
      const fake = api([]);
      await renderWith(<Insights now={now} />, fake);
      await waitFor(() => expect(fake.capital).toHaveBeenCalled());
      await asBefore();
    });

    it("the request failed: no chart and no words about it", async () => {
      const capital = jest.fn(async () => {
        throw new ApiError(500);
      });
      await renderWith(<Insights now={now} />, fakeApi({ capital, insights: jest.fn(async () => insightsFixture()) }));
      await waitFor(() => expect(capital).toHaveBeenCalled());
      await asBefore();
    });

    it("«Итоги» of an older server and a capital that came: the chart over the old words", async () => {
      await renderWith(<Insights now={now} />, fakeApi({ capital: capitalOf(daily("2026-10-28")), insights: jest.fn(async () => null) }));
      expect(await screen.findByTestId("capital-chart")).toBeTruthy();
      expect(screen.getByText("Итоги появятся после обновления сервера.")).toBeTruthy();
    });
  });

  it("is asked for only once «Итоги» are on the screen, and stays when the tab is left", async () => {
    const fake = api(daily("2026-10-28"));
    function Tab() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="tab" onPress={() => setOpen((o) => !o)} />
          <Insights now={now} focused={open} />
        </>
      );
    }
    await renderWith(<Tab />, fake);
    await loaded();
    expect(fake.capital).not.toHaveBeenCalled();
    expect(screen.queryByTestId("capital-chart")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "tab" }));
    expect(await screen.findByTestId("capital-chart")).toBeTruthy();
    expect(fake.capital).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "tab" }));
    expect(screen.getByTestId("capital-chart")).toBeTruthy();
  });

  it("a pull asks for the capital again", async () => {
    const fake = api(daily("2026-10-28"));
    await renderWith(<Insights now={now} />, fake);
    await loaded();
    await screen.findByTestId("capital-chart");
    await act(async () => screen.getByTestId("insights-scroll").props.refreshControl.props.onRefresh());
    await waitFor(() => expect(fake.capital).toHaveBeenCalledTimes(2));
  });

  it("a finger on the chart shows the day's date and sum", async () => {
    await renderWith(<Insights now={now} />, api(daily("2026-10-28")));
    await loaded();
    const canvas = await layCanvas().then(() => screen.getByTestId("capital-canvas"));
    await fireEvent(canvas, "responderGrant", { nativeEvent: { locationX: 10, pageX: 10, pageY: 0 } });
    expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("28 окт");
    expect(screen.getByTestId("capital-tip-sum", HIDDEN)).toHaveTextContent("100\u00A0000\u00A0₴");
  });

  describe("with «Скрыть суммы» (Н5)", () => {
    it("the chart's scale, note and sentence are dots, as on «Сегодня»", async () => {
      await renderWith(<PrivacyProvider store={memoryStore({ [HIDE_AMOUNTS_KEY]: "1" })}><Insights now={now} /></PrivacyProvider>, api(daily("2026-10-28")));
      await screen.findByText("потрачено · в октябре за те же дни •••\u00A0₴");
      const canvas = await layCanvas().then(() => screen.getByTestId("capital-canvas"));
      await fireEvent(canvas, "responderGrant", { nativeEvent: { locationX: 10, pageX: 10, pageY: 0 } });
      expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 28 окт по 16 ноя: было •••\u00A0₴, стало •••\u00A0₴.");
      expect(screen.getByTestId("capital-tip-sum", HIDDEN)).toHaveTextContent("•••\u00A0₴");
      expect(within(screen.getByTestId("capital-scale", HIDDEN)).getAllByText("•••\u00A0₴", HIDDEN)).toHaveLength(3);
      expect(amountsWithDigits()).toEqual([]);
    });
  });
});

describe("Insights in the first days of a month (Н4)", () => {
  const at = (day: string) => new Date(`${day}T10:00:00Z`);
  const one = (category: string, spent: number) => [{ category, spent, previousSpent: 0, count: 1 }];
  const january = (over: Partial<InsightsMonthDto> = {}) =>
    insightsFixture({
      month: "2027-01",
      through: "2027-01-02",
      previous: { from: "2026-12-01", to: "2026-12-02" },
      spent: 124_000,
      previousSpent: 90_000,
      categories: one("cafe", 124_000),
      ...over,
    });
  const december = (over: Partial<InsightsMonthDto> = {}) =>
    insightsFixture({
      month: "2026-12",
      through: "2026-12-31",
      previous: { from: "2026-11-01", to: "2026-11-30" },
      spent: 2_500_000,
      previousSpent: 2_400_000,
      categories: one("groceries", 2_500_000),
      ...over,
    });
  const november = () => insightsFixture({ month: "2026-11", through: "2026-11-30", previous: { from: "2026-10-01", to: "2026-10-31" }, categories: one("health", 700_000), spent: 700_000 });
  const EMPTY = { spent: 0, previousSpent: 0, categories: [] };
  type Answer = InsightsMonthDto | null | Promise<InsightsMonthDto>;
  /** A server in January: the running month is asked for without a month. */
  const months = (running: () => Answer = january, before: () => Answer = december) =>
    jest.fn(async (m?: string) => (m === undefined ? running() : m === "2026-12" ? before() : november()));
  const refuse = (): never => {
    throw new ApiError(500);
  };
  const never = () => new Promise<InsightsMonthDto>(() => undefined);
  const line = () => screen.queryByTestId("insights-running-month");
  const LINE = "Январь: потрачено 1\u00A0240\u00A0₴";
  const settle = () => act(async () => undefined);
  /** Sends the app to the background and back. */
  const watchApp = () => {
    const listeners: ((s: AppStateStatus) => void)[] = [];
    const spy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, l) => {
      listeners.push(l as (s: AppStateStatus) => void);
      return { remove: () => void listeners.splice(listeners.indexOf(l as never), 1) } as never;
    });
    return {
      comeBack: () => act(async () => ["background", "active"].forEach((s) => [...listeners].forEach((l) => l(s as AppStateStatus)))),
      restore: () => spy.mockRestore(),
    };
  };
  /** «Итоги» as a tab, with a clock and a tab bar the test moves. */
  let day = "2027-01-02";
  const clock = () => at(day);
  function Tab({ open = true }: { open?: boolean }) {
    const [focused, setFocused] = useState(open);
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="сменить вкладку" onPress={() => setFocused(!focused)} />
        <Insights now={clock} focused={focused} />
      </>
    );
  }
  const switchTab = () => fireEvent.press(screen.getByRole("button", { name: "сменить вкладку" }));
  beforeEach(() => {
    day = "2027-01-02";
  });

  for (const first of ["2027-01-01", "2027-01-02", "2027-01-03"]) {
    it(`${first}: opens on the month before, the running one is one line over it`, async () => {
      await renderWith(<Insights now={() => at(first)} />, fakeApi({ insights: months() }));
      expect(await screen.findByText("Декабрь 2026")).toBeTruthy();
      expect(await screen.findByRole("button", { name: LINE })).toBe(line());
      expect(rows()).toEqual(["Продукты: 25\u00A0000\u00A0₴"]);
      const t = texts();
      expect(t.indexOf(LINE)).toBeGreaterThan(t.indexOf("Итоги"));
      expect(t.indexOf(LINE)).toBeLessThan(t.indexOf("Декабрь 2026"));
    });
  }

  it("the 4th: opens on the running month, with no line and no other month asked for", async () => {
    const insights = months(() => january({ through: "2027-01-04" }));
    await renderWith(<Insights now={() => at("2027-01-04")} />, fakeApi({ insights }));
    expect(await screen.findByText("Январь, 1–4")).toBeTruthy();
    await screen.findByText("потрачено · в декабре за те же дни 900\u00A0₴");
    expect(line()).toBeNull();
    expect(insights.mock.calls).toEqual([[undefined]]);
  });

  it("the line is text, not a card, and a full touch target", async () => {
    await renderWith(<Insights now={clock} />, fakeApi({ insights: months() }));
    await screen.findByText(LINE);
    const s = StyleSheet.flatten(line()!.props.style) as Record<string, unknown>;
    expect(s.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    expect(s.backgroundColor).toBeUndefined();
    expect(s.borderWidth).toBeUndefined();
    expect((StyleSheet.flatten(screen.getByText(LINE).props.style) as { color?: string }).color).toBe(tokens.color.fg.muted);
  });

  it("the line leads to the running month and goes away there; the arrows go on from the month shown", async () => {
    await renderWith(<Insights now={clock} />, fakeApi({ insights: months() }));
    await fireEvent.press(await screen.findByRole("button", { name: LINE }));
    expect(await screen.findByText("Январь, 1–2")).toBeTruthy();
    expect(rows()).toEqual(["Кафе и рестораны: 1\u00A0240\u00A0₴"]);
    expect(line()).toBeNull();
    expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
    expect(await screen.findByText("Декабрь 2026")).toBeTruthy();
    expect(line()).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
    expect(await screen.findByText("Ноябрь 2026")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
    await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
    expect(await screen.findByText("Январь, 1–2")).toBeTruthy();
  });

  it("the ways to «Операции» carry the days of the month shown", async () => {
    const onOpenCategory = jest.fn();
    const onOpenWanted = jest.fn();
    await renderWith(
      <Insights now={clock} onOpenCategory={onOpenCategory} onOpenWanted={onOpenWanted} />,
      fakeApi({ insights: months(january, () => december({ wanted: 100_000 })) }),
    );
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты: 25\u00A0000\u00A0₴" }));
    expect(onOpenCategory).toHaveBeenCalledWith("groceries", "2026-12-01", "2026-12-31");
    await fireEvent.press(screen.getByTestId("wanted-row"));
    expect(onOpenWanted).toHaveBeenCalledWith("2026-12-01", "2026-12-31");
  });

  it("«Скрыть суммы» covers the line too", async () => {
    await renderWith(<PrivacyProvider store={memoryStore({ [HIDE_AMOUNTS_KEY]: "1" })}><Insights now={clock} /></PrivacyProvider>, fakeApi({ insights: months() }));
    expect(await screen.findByRole("button", { name: "Январь: потрачено •••\u00A0₴" })).toBeTruthy();
    await screen.findByText("Декабрь 2026");
    expect(amountsWithDigits()).toEqual([]);
  });

  describe("what the line says without a sum", () => {
    it("nothing spent yet: in words, not a zero", async () => {
      await renderWith(<Insights now={clock} />, fakeApi({ insights: months(() => january(EMPTY)) }));
      expect(await screen.findByRole("button", { name: "Январь: трат пока нет" })).toBeTruthy();
    });

    it("its request out or failed: the month's name alone, no sum; the month before is whole", async () => {
      const waiting = await renderWith(<Insights now={clock} />, fakeApi({ insights: months(never) }));
      await screen.findByText("потрачено · в ноябре 24\u00A0000\u00A0₴");
      expect(line()!.props.accessibilityLabel).toBe("Январь");
      await waiting.unmount();

      await renderWith(<Insights now={clock} />, fakeApi({ insights: months(refuse) }));
      await screen.findByText("потрачено · в ноябре 24\u00A0000\u00A0₴");
      await settle();
      expect(line()!.props.accessibilityLabel).toBe("Январь");
      expect(screen.queryByText(/Не получилось/)).toBeNull();
      // There the failure is said, with a way to ask again.
      await fireEvent.press(line()!);
      expect(await screen.findByText("Не получилось загрузить итоги. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
      expect(screen.getByText("Январь, 1–2")).toBeTruthy();
    });

    it("the running month kept from December is not January's sum, nor January's screen", async () => {
      const client = makeClient();
      client.setQueryData(["insights", "current"], december({ through: "2026-12-30", spent: 777_700 }));
      await renderWith(<Insights now={clock} />, fakeApi({ insights: months(never) }), client);
      await screen.findByText("потрачено · в ноябре 24\u00A0000\u00A0₴");
      expect(line()!.props.accessibilityLabel).toBe("Январь");
      await fireEvent.press(line()!);
      expect(screen.getByText("Январь, 1–2")).toBeTruthy();
      expect(screen.queryByText("7\u00A0777\u00A0₴")).toBeNull();
    });
  });

  describe("the month before", () => {
    it("nothing in it (a new person): the running month, as on any day; no other month is named on the way", async () => {
      let answer: (d: InsightsMonthDto) => void = () => undefined;
      const insights = months(january, () => new Promise<InsightsMonthDto>((r) => (answer = r)));
      await renderWith(<Insights now={clock} />, fakeApi({ insights }));
      await settle();
      expect(screen.queryByText(/Декабрь|Январь/)).toBeNull();
      await act(async () => answer(december(EMPTY)));
      expect(await screen.findByText("Январь, 1–2")).toBeTruthy();
      expect(rows()).toEqual(["Кафе и рестораны: 1\u00A0240\u00A0₴"]);
      expect(line()).toBeNull();
      // The arrow still leads there, and the empty month is not left by itself.
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByText("Трат не было.")).toBeTruthy();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
    });

    it("did not load: said under its name with «Повторить», and the running month is a tap away", async () => {
      let fails = true;
      await renderWith(<Insights now={clock} />, fakeApi({ insights: months(january, () => (fails ? refuse() : december())) }));
      expect(await screen.findByText("Не получилось загрузить итоги. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
      expect(await screen.findByRole("button", { name: LINE })).toBeTruthy();
      fails = false;
      await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
      expect(await screen.findByText("потрачено · в ноябре 24\u00A0000\u00A0₴")).toBeTruthy();
    });

    it("an older server without «Итоги»: its one calm line, no month and no line over it", async () => {
      await renderWith(<Insights now={clock} />, fakeApi({ insights: jest.fn(async () => null) }));
      expect(await screen.findByText("Итоги появятся после обновления сервера.")).toBeTruthy();
      await settle();
      expect(line()).toBeNull();
    });
  });

  it("today's observation is not over the month before; it is there, and marked shown, on the running one", async () => {
    const o: ObservationDto = { kind: "spike", period: "week", category: "cafe", spent: 214_000, usual: 140_000, amount: null, from: "2026-12-27", to: "2027-01-02" };
    const api = fakeApi({ insights: months(), observation: jest.fn(async () => o), observationShown: jest.fn(async () => o) });
    await renderWith(<Insights now={clock} />, api);
    await screen.findByText(LINE);
    await waitFor(() => expect(api.observation).toHaveBeenCalled());
    await settle();
    expect(screen.queryByTestId("insights-observation")).toBeNull();
    expect(api.observationShown).not.toHaveBeenCalled();
    await fireEvent.press(line()!);
    expect(await screen.findByTestId("insights-observation")).toBeTruthy();
    await waitFor(() => expect(api.observationShown).toHaveBeenCalledTimes(1));
  });

  it("a pull asks for the line's month as well", async () => {
    let spent = 124_000;
    await renderWith(<Insights now={clock} />, fakeApi({ insights: months(() => january({ spent })) }));
    await screen.findByText(LINE);
    spent = 200_000;
    await act(async () => screen.getByTestId("insights-scroll").props.refreshControl.props.onRefresh());
    expect(await screen.findByText("Январь: потрачено 2\u00A0000\u00A0₴")).toBeTruthy();
  });

  describe("led to from the month of «Обзор», which is the running one", () => {
    /** «Итоги» as a tab, with a lead from «Обзор» and a plain touch on the tab, as `MainTabs` has them. */
    function Led({ mountedBy }: { mountedBy?: number }) {
      const [at, setAt] = useState(mountedBy);
      const [focused, setFocused] = useState(mountedBy !== undefined);
      const button = (name: string, onPress: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onPress} />;
      return (
        <>
          {button("месяц", () => {
            setAt((n) => (n ?? 0) + 1);
            setFocused(true);
          })}
          {button("Обзор", () => setFocused(false))}
          {button("вкладка Итоги", () => setFocused(true))}
          <Insights now={clock} focused={focused} runningAt={at} />
        </>
      );
    }
    const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
    const onJanuary = async () => {
      expect(await screen.findByText(/^Январь, 1–\d$/)).toBeTruthy();
      expect(line()).toBeNull();
    };

    it("opens it every time, whatever month «Итоги» stand on", async () => {
      await renderWith(<Led />, fakeApi({ insights: months() }));
      await screen.findByText("Декабрь 2026");
      await press("месяц");
      await onJanuary();
      await press("Предыдущий месяц");
      await press("Предыдущий месяц");
      await screen.findByText("Ноябрь 2026");
      await press("Обзор");
      await press("месяц");
      await onJanuary();
    });

    it("the first thing they are given: straight to it", async () => {
      await renderWith(<Led mountedBy={1} />, fakeApi({ insights: months() }));
      await onJanuary();
    });

    it("a plain touch on the tab still opens the month before", async () => {
      await renderWith(<Led />, fakeApi({ insights: months() }));
      await press("вкладка Итоги");
      expect(await screen.findByText(LINE)).toBeTruthy();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
    });

    it("used once: a month chosen after it stays when the tab or the app comes back", async () => {
      const app = watchApp();
      try {
        await renderWith(<Led />, fakeApi({ insights: months() }));
        await press("месяц");
        await onJanuary();
        await press("Предыдущий месяц");
        await screen.findByText("Декабрь 2026");
        await press("Обзор");
        await press("вкладка Итоги");
        await settle();
        expect(screen.getByText("Декабрь 2026")).toBeTruthy();
        day = "2027-01-03";
        await app.comeBack();
        await settle();
        expect(screen.getByText("Декабрь 2026")).toBeTruthy();
      } finally {
        app.restore();
      }
    });

    it("is the person's own choice of the running month: it stays the next day, and does not hold once that month is over", async () => {
      const app = watchApp();
      try {
        await renderWith(<Led />, fakeApi({ insights: months() }));
        await press("месяц");
        await onJanuary();
        day = "2027-01-03";
        await app.comeBack();
        await onJanuary();
        day = "2027-02-02";
        await press("Обзор");
        await press("вкладка Итоги");
        // The first days of February: the month before with February over it.
        expect(await screen.findByTestId("insights-running-month")).toBeTruthy();
        expect(line()!.props.accessibilityLabel).toMatch(/^Февраль/);
      } finally {
        app.restore();
      }
    });
  });

  describe("the day changes while the app stays open", () => {
    let app: ReturnType<typeof watchApp>;
    beforeEach(() => {
      app = watchApp();
    });
    afterEach(() => app.restore());
    /** A server that goes by the test's own day. */
    const serving = () =>
      jest.fn(async (m?: string) => {
        const running = day.slice(0, 7);
        if ((m ?? running) === "2027-01") return january({ through: day });
        if ((m ?? running) === "2026-12") return december(running === "2026-12" ? { through: day } : {});
        return november();
      });
    const earlier = () => fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));

    it("into the 1st: December stays, now as a finished month, and gets the line over it", async () => {
      day = "2026-12-31";
      await renderWith(<Tab />, fakeApi({ insights: serving() }));
      await screen.findByText("потрачено · в ноябре 24\u00A0000\u00A0₴");
      expect(line()).toBeNull();
      day = "2027-01-01";
      await app.comeBack();
      expect(await screen.findByText(LINE)).toBeTruthy();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(false);
    });

    it("from the 3rd to the 4th in front of the person: nothing moves; opened again, the running month", async () => {
      day = "2027-01-03";
      const { client } = await renderWith(<Tab />, fakeApi({ insights: serving() }));
      await screen.findByText(LINE);
      day = "2027-01-04";
      await act(async () => void client.invalidateQueries({ queryKey: ["insights"] }));
      await settle();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
      expect(line()).toBeTruthy();
      await switchTab();
      await switchTab();
      expect(await screen.findByText("Январь, 1–4")).toBeTruthy();
      expect(line()).toBeNull();
    });

    it("back from the background on the 4th: the running month", async () => {
      day = "2027-01-03";
      await renderWith(<Tab />, fakeApi({ insights: serving() }));
      await screen.findByText(LINE);
      day = "2027-01-04";
      await app.comeBack();
      expect(await screen.findByText("Январь, 1–4")).toBeTruthy();
    });

    it("mounted behind another tab in December, opened on the 2nd: December with the line", async () => {
      day = "2026-12-30";
      await renderWith(<Tab open={false} />, fakeApi({ insights: serving() }));
      await screen.findByText("Декабрь, 1–30");
      day = "2027-01-02";
      await switchTab();
      expect(await screen.findByText(LINE)).toBeTruthy();
      expect(screen.getByText("Декабрь 2026")).toBeTruthy();
    });

    it("a month the person chose stays: the tab left and opened, a new day, a new month", async () => {
      await renderWith(<Tab />, fakeApi({ insights: serving() }));
      await fireEvent.press(await screen.findByText(LINE));
      await screen.findByText("Январь, 1–2");
      await switchTab();
      await switchTab();
      expect(screen.getByText("Январь, 1–2")).toBeTruthy();
      day = "2027-01-03";
      await app.comeBack();
      expect(await screen.findByText(/^Январь, 1–/)).toBeTruthy();

      await earlier();
      await earlier();
      await screen.findByText("Ноябрь 2026");
      day = "2027-02-10";
      await app.comeBack();
      expect(screen.getByText("Ноябрь 2026")).toBeTruthy();
    });
  });
});
