import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { useState } from "react";
import { StyleSheet } from "react-native";
import type { AccountFilterKind, CategoryDto, TransactionDto, TransactionFilterName, TransactionPatch } from "@hale/contracts";
import { tokens } from "@hale/tokens";
import { Activity } from "./Activity";
import { amountsWithDigits, fakeApi, memoryStore, passTime, pickDate, renderWith, txFixture } from "../testing";
import { HIDE_AMOUNTS_KEY, PrivacyProvider } from "../privacy";
import { NetworkError, type TransactionEdit } from "../api/client";

const page = (items = [txFixture()], nextCursor: string | null = null, dayTotals: Record<string, number> = {}) =>
  jest.fn(async () => ({ items, nextCursor, dayTotals }));
const flat = (style: unknown) => StyleSheet.flatten(style as never) as unknown as { color: string };

describe("Activity list", () => {
  it("shows compact rows with a Russian category, hryvnias and the original currency noted", async () => {
    const items = [
      txFixture({ id: 1, description: "Кофейня", amount: -8500, amountUah: -8500 }),
      txFixture({ id: 2, description: "APPLE.COM", amount: -1000, amountUah: -41250, currency: "USD", category: "subscriptions", fxRate: 41.25 }),
      txFixture({ id: 3, description: "Возврат", amount: 500, amountUah: null, currency: "EUR", type: "income", category: "income" }),
      txFixture({ id: 4, description: "ФОП", amount: -2000, amountUah: -2000, type: "own_transfer", category: "own" }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(await screen.findByText("Кофейня")).toBeTruthy();
    expect(screen.getByText("−85\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Кафе и рестораны")).toBeTruthy();
    expect(screen.getByText("−413\u00A0₴")).toBeTruthy();
    // whole dollars without empty cents (Я3)
    expect(screen.getByText("−10\u00A0$")).toBeTruthy();
    expect(screen.getByText("Подписки")).toBeTruthy();
    // no rate was known: the original amount stands alone, honestly
    expect(screen.getByText("+5\u00A0€")).toBeTruthy();
    expect(screen.getByText("курс неизвестен")).toBeTruthy();
    expect(screen.getByText("Доход")).toBeTruthy();
    expect(screen.getByText("Перевод между своими счетами")).toBeTruthy();
  });

  it("a row with a type this app does not know reads as an undefined type, not as empty or «undefined»", async () => {
    const items = [txFixture({ id: 1, description: "Новое", amount: -500, amountUah: -500, type: "something_new" as never, category: null })];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(await screen.findByText("Новое")).toBeTruthy();
    expect(screen.getByText("Не определён")).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it("spending is plain white, money in is the green accent, own transfers neutral", async () => {
    const items = [
      txFixture({ id: 1, description: "Трата", amount: -8500, amountUah: -8500 }),
      txFixture({ id: 2, description: "Доход", amount: 8600, amountUah: 8600, type: "income", category: "income" }),
      txFixture({ id: 3, description: "Перевод", amount: -8700, amountUah: -8700, type: "own_transfer", category: "own" }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(flat((await screen.findByText("−85\u00A0₴")).props.style).color).toBe(tokens.color.money.neutral);
    expect(flat(screen.getByText("+86\u00A0₴").props.style).color).toBe(tokens.color.accent.signal);
    expect(flat(screen.getByText("−87\u00A0₴").props.style).color).toBe(tokens.color.money.neutral);
  });

  it("groups by day with the server's total, naming today and yesterday", async () => {
    const items = [
      txFixture({ id: 1, description: "Сегодняшняя", localDate: "2026-11-03", amount: -100, amountUah: -100 }),
      txFixture({ id: 2, description: "Вчерашняя", localDate: "2026-11-02", amount: -200, amountUah: -200 }),
      txFixture({ id: 3, description: "Старая", localDate: "2026-10-31", amount: -300, amountUah: -300 }),
    ];
    const dayTotals = { "2026-11-03": -76000, "2026-11-02": -118000, "2026-10-31": 500000 };
    await renderWith(<Activity now={() => new Date("2026-11-03T10:00:00Z")} />, fakeApi({ transactions: page(items, null, dayTotals) }));
    expect(await screen.findByText("Сегодня, 3 ноя")).toBeTruthy();
    expect(screen.getByText("−760\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Вчера, 2 ноя")).toBeTruthy();
    expect(screen.getByText("−1\u00A0180\u00A0₴")).toBeTruthy();
    expect(screen.getByText("31 окт")).toBeTruthy();
    expect(screen.getByText("+5\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("merges one day across pages under a single header, with the total from the page that knows it", async () => {
    const transactions = jest
      .fn()
      .mockResolvedValueOnce({ items: [txFixture({ id: 1, description: "Первая", amount: -1000, amountUah: -1000 })], nextCursor: "c1", dayTotals: { "2026-11-02": -3000 } })
      .mockResolvedValueOnce({ items: [txFixture({ id: 2, description: "Вторая", amount: -2000, amountUah: -2000 })], nextCursor: null, dayTotals: { "2026-11-02": -3000 } });
    await renderWith(<Activity now={() => new Date("2026-11-20T10:00:00Z")} />, fakeApi({ transactions }));
    await screen.findByText("Первая");
    await fireEvent(screen.getByTestId("activity-list"), "endReached");
    await screen.findByText("Вторая");
    expect(screen.getAllByText("2 ноя")).toHaveLength(1);
    expect(screen.getByText("−30\u00A0₴")).toBeTruthy();
  });

  it("an operation still on hold has no caption, only a quieter amount; VoiceOver still hears it (ЯМ2)", async () => {
    const items = [
      txFixture({ id: 1, description: "Сільпо", amount: -48600, amountUah: -48600, hold: true }),
      txFixture({ id: 2, description: "Uklon", amount: -18000, amountUah: -18000, hold: false }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(await screen.findByText("Сільпо")).toBeTruthy();
    expect(screen.queryByText(/в обработке/)).toBeNull();
    expect(flat(screen.getByText("−486\u00A0₴").props.style).color).toBe(tokens.color.fg.muted);
    expect(flat(screen.getByText("−180\u00A0₴").props.style).color).toBe(tokens.color.money.neutral);
    expect(screen.getByRole("button", { name: /^Сільпо.*в обработке$/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Uklon.*в обработке/ })).toBeNull();
  });

  it("an older server that says nothing about hold: the amount in its usual colour", async () => {
    const tx = txFixture({ description: "Старый сервер", amount: -48600, amountUah: -48600 });
    delete (tx as Partial<typeof tx>).hold;
    await renderWith(<Activity />, fakeApi({ transactions: page([tx]) }));
    expect(flat((await screen.findByText("−486\u00A0₴")).props.style).color).toBe(tokens.color.money.neutral);
    expect(screen.queryByRole("button", { name: /в обработке/ })).toBeNull();
  });

  it("under «Траты» a row the limit does not count is marked quietly; one without the field is not", async () => {
    const items = [
      txFixture({ id: 1, description: "Квартплата", type: "obligation", category: "transfer", amount: -800000, amountUah: -800000, inLimit: false }),
      txFixture({ id: 2, description: "Кофейня", inLimit: true }),
      txFixture({ id: 3, description: "Старый сервер", type: "tax", category: "tax", amount: -300000, amountUah: -300000 }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items, null, { "2026-11-02": -12000 }) }));
    expect(await screen.findByText("Квартплата")).toBeTruthy();
    const marks = screen.getAllByText("не тратит лимит");
    expect(marks).toHaveLength(1);
    expect(flat(marks[0]!.props.style).color).toBe(tokens.color.fg.muted);
    // The category line stays as it was: the mark is its own line, not glued to it.
    expect(screen.getByText("Обязательный платёж")).toBeTruthy();
    expect(screen.queryByText(/· не тратит лимит/)).toBeNull();
    // The day header is the server's figure: nothing is added up or taken out here.
    expect(screen.getByText("−120\u00A0₴")).toBeTruthy();
    expect(screen.queryByText("−11\u00A0085\u00A0₴")).toBeNull();
    expect(screen.queryByText("−8\u00A0085\u00A0₴")).toBeNull();
  });

  it("under «Все» and «Доходы» nothing is marked, whatever the server says about the limit", async () => {
    const items = [txFixture({ id: 1, description: "Квартплата", type: "obligation", category: "transfer", inLimit: false })];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(await screen.findByText("не тратит лимит")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Все"));
    await waitFor(() => expect(screen.queryByText("не тратит лимит")).toBeNull());
    expect(screen.getByText("Квартплата")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Доходы"));
    await screen.findByText("Квартплата");
    expect(screen.queryByText("не тратит лимит")).toBeNull();
  });

  it("each row has a round badge of its category; unknown ones a plain circle", async () => {
    const items = [
      txFixture({ id: 1, category: "groceries" }),
      txFixture({ id: 2, category: "who-knows" }),
      txFixture({ id: 3, type: "income", category: "income", amount: 100, amountUah: 100 }),
      txFixture({ id: 4, type: null, category: null }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    expect(await screen.findByTestId("tx-icon-cart")).toBeTruthy();
    expect(screen.getAllByTestId("tx-icon-circle")).toHaveLength(2);
    expect(screen.getByTestId("tx-icon-arrowIn")).toBeTruthy();
  });

  it("an operation that paid a planned payment is named after it", async () => {
    const items = [txFixture({ id: 1, description: "545708****4563", type: "obligation", category: "transfer", paymentName: "Квартплата" })];
    await renderWith(<Activity />, fakeApi({ transactions: page(items) }));
    // A masked card number reads as words, not as a code (Я3).
    expect(await screen.findByText("Перевод на карту ··4563")).toBeTruthy();
    expect(screen.queryByText("545708****4563")).toBeNull();
    expect(screen.getByText("Квартплата")).toBeTruthy();
    expect(screen.queryByText("Обязательный платёж")).toBeNull();
  });

  it("loads the next page by cursor when the end is reached", async () => {
    const transactions = jest
      .fn()
      .mockResolvedValueOnce({ items: [txFixture({ id: 1, description: "Первая" })], nextCursor: "c1", dayTotals: {} })
      .mockResolvedValueOnce({ items: [txFixture({ id: 2, description: "Вторая" })], nextCursor: null, dayTotals: {} });
    await renderWith(<Activity />, fakeApi({ transactions }));
    await screen.findByText("Первая");
    await fireEvent(screen.getByTestId("activity-list"), "endReached");
    expect(await screen.findByText("Вторая")).toBeTruthy();
    expect(transactions).toHaveBeenLastCalledWith({ cursor: "c1", group: "spend" });
    expect(screen.getByText("Первая")).toBeTruthy();
  });

  it("says so at the end of the list when the next page fails, and «Повторить» brings its rows (ЯВ12)", async () => {
    const transactions = jest
      .fn()
      .mockResolvedValueOnce({ items: [txFixture({ id: 1, description: "Первая" })], nextCursor: "c1", dayTotals: {} })
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce({ items: [txFixture({ id: 2, description: "Вторая" })], nextCursor: null, dayTotals: {} });
    await renderWith(<Activity />, fakeApi({ transactions }));
    await screen.findByText("Первая");
    await fireEvent(screen.getByTestId("activity-list"), "endReached");
    expect(await screen.findByText("Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
    // The rows already loaded stay; the line is under them, not in their place.
    expect(screen.getByText("Первая")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Вторая")).toBeTruthy();
    expect(transactions).toHaveBeenCalledTimes(3);
    expect(transactions).toHaveBeenLastCalledWith({ cursor: "c1", group: "spend" });
    expect(screen.queryByText(/Не получилось загрузить операции/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
    expect(screen.getByText("Первая")).toBeTruthy();
  });

  it("starts on spending, and the chips switch to income, everything and questions", async () => {
    const transactions = jest.fn(async (q: { group?: string; needsLabel?: boolean }) => ({
      items: [txFixture({ id: 1, description: q.needsLabel ? "Вопрос" : `Группа ${q.group}` })],
      nextCursor: null,
      dayTotals: {},
    }));
    await renderWith(<Activity />, fakeApi({ transactions }));
    expect(await screen.findByText("Группа spend")).toBeTruthy();
    expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" });
    expect(screen.getByRole("button", { name: "Траты" }).props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
    expect(await screen.findByText("Группа income")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Все" }));
    expect(await screen.findByText("Группа all")).toBeTruthy();
    // Questions live in the bell on Today now.
    expect(screen.queryByRole("button", { name: "Вопросы" })).toBeNull();
  });

  it("limits the search field to what the server accepts", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: page() }));
    await fireEvent.press(await screen.findByRole("button", { name: "Поиск" }));
    expect(screen.getByLabelText("Поиск по операциям").props.maxLength).toBe(100);
  });

  it("searches 300 ms after typing stops and clears when the field is closed", async () => {
    jest.useFakeTimers();
    try {
      const transactions = page();
      await renderWith(<Activity />, fakeApi({ transactions }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
      await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "кафе");
      await act(async () => {
        await jest.advanceTimersByTimeAsync(299);
      });
      expect(transactions).not.toHaveBeenCalledWith(expect.objectContaining({ q: "кафе" }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2);
      });
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", q: "кафе" });
      await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" });
    } finally {
      jest.useRealTimers();
    }
  });

  it("shows a calm retry when loading fails", async () => {
    const transactions = jest.fn().mockRejectedValueOnce(new NetworkError()).mockResolvedValue({ items: [txFixture()], nextCursor: null, dayTotals: {} });
    await renderWith(<Activity />, fakeApi({ transactions }));
    expect(await screen.findByText(/Не получилось загрузить операции/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Кофейня")).toBeTruthy();
  });

  it("says so when there is nothing to show, in the words of the filter", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: page([]) }));
    expect(await screen.findByText("Трат пока нет.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
    expect(await screen.findByText("Доходов пока нет.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Все" }));
    expect(await screen.findByText("Операций пока нет.")).toBeTruthy();
  });
});

describe("Activity filters", () => {
  const summaryPage = (summary: { total: number; count: number } | null) =>
    jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary }));
  const now = () => new Date("2026-11-09T10:00:00Z");

  it("the kinds are one segmented switch; filters hide behind one button by the search", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: summaryPage(null) }));
    expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
    expect(screen.getByTestId("kind-switch")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Период" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Категория" })).toBeNull();
  });

  it("a period and a category chosen in one window narrow the list, say how many on the button, and add up", async () => {
    const transactions = summaryPage({ total: -342000, count: 11 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Неделя" }));
    await fireEvent.press(screen.getByRole("button", { name: "Кафе и рестораны" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await waitFor(() =>
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-03", to: "2026-11-09" }),
    );
    expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
    expect(await screen.findByText("Кафе и рестораны · 3–9 ноя: −3\u00A0420\u00A0₴ · 11 операций")).toBeTruthy();
    // Н6: the number fills its badge and keeps its size with a larger system text; the button's name says it.
    const badge = within(screen.getByRole("button", { name: "Фильтры: 2" })).getByTestId("filters-badge");
    expect(within(badge).getByText("2").props.allowFontScaling).toBe(false);
  });

  it("the window clears everything at once", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Сегодня" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    expect(await screen.findByText("9 ноя: −25\u00A0₴ · 2 операции")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Фильтры: 1" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
    expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
  });

  it("pressing the summary opens the same filters window (Я3)", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} route={{ params: { day: "2026-11-09", at: 1 } }} />, fakeApi({ transactions }));
    const summary = await screen.findByRole("button", { name: "9 ноя: −25\u00A0₴ · 2 операции" });
    expect(summary.props.accessibilityHint).toBe("Открывает фильтры");
    await fireEvent.press(summary);
    expect(await screen.findByRole("button", { name: "С: 9 ноября 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Показать" })).toBeTruthy();
  });

  it("a «×» at the end of the summary takes every filter off in one tap (ЯМ2)", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} route={{ params: { day: "2026-11-09", at: 1 } }} />, fakeApi({ transactions }));
    const reset = await screen.findByRole("button", { name: "Сбросить фильтры" });
    const style = StyleSheet.flatten(reset.props.style) as { minWidth: number; minHeight: number };
    expect(style.minWidth).toBeGreaterThanOrEqual(44);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(reset);
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
    expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Сбросить фильтры" })).toBeNull();
    // It did not open the window on the way.
    expect(screen.queryByRole("button", { name: "Показать" })).toBeNull();
  });

  it("no «×» without filters", async () => {
    await renderWith(<Activity now={now} />, fakeApi({ transactions: summaryPage({ total: -2500, count: 2 }) }));
    await screen.findByRole("button", { name: "Фильтры" });
    expect(screen.queryByRole("button", { name: "Сбросить фильтры" })).toBeNull();
  });

  it("on one day the day's total is said once, in the summary, not again over the list (Я3)", async () => {
    const items = [
      txFixture({ id: 1, description: "Первая", localDate: "2026-11-09", amount: -1000, amountUah: -1000 }),
      txFixture({ id: 2, description: "Вторая", localDate: "2026-11-09", amount: -1500, amountUah: -1500 }),
    ];
    const transactions = jest.fn(async () => ({ items, nextCursor: null, dayTotals: { "2026-11-09": -2500 }, summary: { total: -2500, count: 2 } }));
    await renderWith(<Activity now={now} route={{ params: { day: "2026-11-09", at: 1 } }} />, fakeApi({ transactions }));
    expect(await screen.findByText("9 ноя: −25\u00A0₴ · 2 операции")).toBeTruthy();
    expect(screen.getByText("Сегодня, 9 ноя")).toBeTruthy();
    expect(screen.queryByText("−25\u00A0₴")).toBeNull();
  });

  it("a day total that differs from the summary stays over its day", async () => {
    // A category over one day: the summary counts the category, the heading the whole day.
    const items = [txFixture({ id: 1, description: "Первая", localDate: "2026-11-09", amount: -1000, amountUah: -1000 })];
    const transactions = jest.fn(async () => ({ items, nextCursor: null, dayTotals: { "2026-11-09": -4000 }, summary: { total: -1000, count: 1 } }));
    await renderWith(<Activity now={now} route={{ params: { day: "2026-11-09", at: 1 } }} />, fakeApi({ transactions }));
    expect(await screen.findByText("9 ноя: −10\u00A0₴ · 1 операция")).toBeTruthy();
    expect(screen.getByText("−40\u00A0₴")).toBeTruthy();
  });

  it("no categories in the window for income", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: summaryPage(null) }));
    await fireEvent.press(await screen.findByRole("button", { name: "Доходы" }));
    await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
    expect(await screen.findByRole("button", { name: "Неделя" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Кафе и рестораны" })).toBeNull();
  });

  /** "Показать" and "Сбросить" close the window; nothing under it can be pressed until it is gone. */
  const windowGone = () => waitFor(() => expect(screen.queryByRole("button", { name: "Показать" })).toBeNull());

  it("the dates stay empty until a period is chosen, and empty again once it is taken off", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    expect(await screen.findByRole("button", { name: "С: не выбрана" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: не выбрана" })).toBeTruthy();
    expect(screen.getAllByText("Выбрать")).toHaveLength(2);

    await fireEvent.press(screen.getByRole("button", { name: "Неделя" }));
    expect(screen.getByRole("button", { name: "С: 3 ноября 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: 9 ноября 2026" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Неделя" }));
    expect(screen.getByRole("button", { name: "С: не выбрана" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: не выбрана" })).toBeTruthy();

    // Nothing was chosen, so nothing narrows the list.
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
    expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" });
  });

  it("a start date alone runs to today, and both dates show it", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await screen.findByRole("button", { name: "С: не выбрана" });
    await pickDate("С", "2026-11-05");
    expect(screen.getByRole("button", { name: "С: 5 ноября 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: 9 ноября 2026" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-05", to: "2026-11-09" }));
  });

  it("an end date alone is that one day, and both dates show it", async () => {
    const transactions = summaryPage({ total: -2500, count: 2 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await screen.findByRole("button", { name: "По: не выбрана" });
    await pickDate("По", "2026-11-05");
    expect(screen.getByRole("button", { name: "С: 5 ноября 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: 5 ноября 2026" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-05", to: "2026-11-05" }));
  });

  it("«Месяц» is today and the 29 days before it, so it is not empty at the start of a month", async () => {
    const transactions = summaryPage({ total: -130600, count: 3 });
    await renderWith(<Activity now={() => new Date("2026-11-02T10:00:00Z")} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Месяц" }));
    expect(screen.getByRole("button", { name: "Месяц" }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole("button", { name: "С: 4 октября 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "По: 2 ноября 2026" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-10-04", to: "2026-11-02" }));
    expect(await screen.findByText("4 окт – 2 ноя: −1\u00A0306\u00A0₴ · 3 операции")).toBeTruthy();
  });

  it("a category chosen for spending stays on under «Все», in sight, until it is taken off in the window", async () => {
    const transactions = summaryPage({ total: -342000, count: 11 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Кафе и рестораны" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe" }));

    await fireEvent.press(screen.getByRole("button", { name: "Все" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all", category: "cafe" }));
    expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    expect(await screen.findByText("Кафе и рестораны: −3\u00A0420\u00A0₴ · 11 операций")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Фильтры: 1" }));
    const chosen = await screen.findByRole("button", { name: "Кафе и рестораны" });
    expect(chosen.props.accessibilityState.selected).toBe(true);
    await fireEvent.press(chosen);
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all" }));
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
    expect(screen.queryByText(/Кафе и рестораны: /)).toBeNull();
  });

  describe("arriving from a day of the limit calendar", () => {
    /** The tab screen as the navigator gives it: each arrival is a new `at` beside the day. */
    let arrive: (day: string) => Promise<void>;
    function Arriving() {
      const [params, setParams] = useState<{ day: string; at: number }>();
      arrive = (day) => act(async () => setParams((p) => ({ day, at: (p?.at ?? 0) + 1 })));
      return <Activity now={now} route={{ params }} />;
    }

    it("shows that one day's spending, with the period in sight as any filter is", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Activity now={now} route={{ params: { day: "2026-11-02", at: 1 } }} />, fakeApi({ transactions }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
      expect(await screen.findByText("2 ноя: −3\u00A0120\u00A0₴ · 4 операции")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Фильтры: 1" }));
      expect(await screen.findByRole("button", { name: "С: 2 ноября 2026" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "По: 2 ноября 2026" })).toBeTruthy();
    });

    it("puts aside what was chosen before: the kind, the category and the search", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Кафе и рестораны" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      await fireEvent.press(screen.getByRole("button", { name: "Все" }));
      await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
      await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "кофе");
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all", category: "cafe", q: "кофе" }));

      await arrive("2026-11-02");
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(screen.getByRole("button", { name: "Траты" }).props.accessibilityState.selected).toBe(true);
      expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
      expect(await screen.findByText("2 ноя: −3\u00A0120\u00A0₴ · 4 операции")).toBeTruthy();
      // The search that was typed does not come back later.
      await act(async () => new Promise<void>((r) => void setTimeout(r, 400)));
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" });
    });

    it("the same day again, after the filter was taken off, is applied again", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive("2026-11-02");
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 1" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();

      await arrive("2026-11-02");
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("a filters window left open does not stay over the day", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
      await screen.findByRole("button", { name: "Показать" });
      await arrive("2026-11-02");
      await windowGone();
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });
  });

  describe("arriving from a category of «Итоги» (В2)", () => {
    type Params = { day?: string; category?: string; from?: string; to?: string; at: number };
    let arrive: (p: Omit<Params, "at">) => Promise<void>;
    function Arriving() {
      const [params, setParams] = useState<Params>();
      arrive = (next) => act(async () => setParams((p) => ({ ...next, at: (p?.at ?? 0) + 1 })));
      return <Activity now={now} route={{ params }} />;
    }

    it("shows that category's spending over the month's days, both filters in sight", async () => {
      const transactions = summaryPage({ total: -880000, count: 12 });
      await renderWith(
        <Activity now={now} route={{ params: { category: "groceries", from: "2026-11-01", to: "2026-11-16", at: 1 } }} />,
        fakeApi({ transactions }),
      );
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "groceries", from: "2026-11-01", to: "2026-11-16" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
      expect(await screen.findByText("Продукты · 1–16 ноя: −8\u00A0800\u00A0₴ · 12 операций")).toBeTruthy();
    });

    it("«Без категории» is asked for as the filters window asks for it", async () => {
      const transactions = summaryPage({ total: -10000, count: 1 });
      await renderWith(
        <Activity now={now} route={{ params: { category: "uncategorized", from: "2026-10-01", to: "2026-10-31", at: 1 } }} />,
        fakeApi({ transactions }),
      );
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "uncategorized", from: "2026-10-01", to: "2026-10-31" }),
      );
      expect(await screen.findByText("Без категории · 1–31 окт: −100\u00A0₴ · 1 операция")).toBeTruthy();
    });

    it("puts aside what was chosen before, and a day arriving later takes the category off", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await fireEvent.press(await screen.findByRole("button", { name: "Все" }));
      await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
      await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "кофе");
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all", q: "кофе" }));

      await arrive({ category: "cafe", from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-01", to: "2026-11-16" }),
      );
      expect(screen.getByRole("button", { name: "Траты" }).props.accessibilityState.selected).toBe(true);
      expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();

      await arrive({ day: "2026-11-02" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("the same category again, after the filters were taken off, is applied again", async () => {
      const transactions = summaryPage({ total: -312000, count: 4 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ category: "cafe", from: "2026-11-01", to: "2026-11-16" });
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));

      await arrive({ category: "cafe", from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-01", to: "2026-11-16" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
    });

    // Я1: the audit pulled the list, went to «Итоги» while it refreshed and came back with a category; the spinner
    // stayed over the list for minutes, through tab changes too.
    it("a pull still under way when a category arrives does not stay over the new list (Я1)", async () => {
      const pulls: (() => void)[] = [];
      const asked = new Set<string | undefined>();
      const transactions = jest.fn(async (q: { category?: string }) => {
        // The first load of each list answers at once; a pull waits until the test answers it.
        if (asked.has(q.category)) await new Promise<void>((r) => pulls.push(r));
        asked.add(q.category);
        return { items: [txFixture({ id: q.category ? 2 : 1, description: q.category ? "Сильпо" : "Кофейня" })], nextCursor: null, dayTotals: {} };
      });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByText("Кофейня");
      const list = () => screen.getByTestId("activity-list");
      const control = () => list().props.refreshControl as { key: string | null; props: { refreshing: boolean; onRefresh: () => void } };
      await act(async () => control().props.onRefresh());
      expect(control().props.refreshing).toBe(true);
      const pulled = control().key;

      await arrive({ category: "groceries", from: "2026-11-01", to: "2026-11-16" });
      expect(await screen.findByText("Сильпо")).toBeTruthy();
      expect(pulls).toHaveLength(1);
      // The pull was for the list that is gone: its spinner is not carried over, and the new list gets a control of
      // its own, so a native one stuck from before (iOS ends it badly while the tab is out of sight) goes with it.
      expect(control().props.refreshing).toBe(false);
      expect(control().key).not.toBe(pulled);

      // A new pull here is not ended by the old one answering late.
      await act(async () => control().props.onRefresh());
      expect(control().props.refreshing).toBe(true);
      await act(async () => pulls[0]!());
      expect(control().props.refreshing).toBe(true);
      await act(async () => pulls[1]!());
      await waitFor(() => expect(control().props.refreshing).toBe(false));
    });
  });

  describe("arriving from the row «Желаемое» of «Итоги» (В6)", () => {
    type Params = { day?: string; category?: string; want?: boolean; from?: string; to?: string; at: number };
    let arrive: (p: Omit<Params, "at">) => Promise<void>;
    function Arriving() {
      const [params, setParams] = useState<Params>();
      arrive = (next) => act(async () => setParams((p) => ({ ...next, at: (p?.at ?? 0) + 1 })));
      return <Activity now={now} route={{ params }} />;
    }
    const wanted = { cursor: undefined, group: "spend", want: true, from: "2026-11-01", to: "2026-11-16" };

    it("shows the purchases of «желаемое» over the month's days, named in the summary and counted on the button", async () => {
      const transactions = summaryPage({ total: -360000, count: 9 });
      await renderWith(<Activity now={now} route={{ params: { want: true, from: "2026-11-01", to: "2026-11-16", at: 1 } }} />, fakeApi({ transactions }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
      expect(await screen.findByText("Для себя · 1–16 ноя: −3\u00A0600\u00A0₴ · 9 операций")).toBeTruthy();
    });

    it("«Сбросить» takes it off with the rest", async () => {
      const transactions = summaryPage({ total: -360000, count: 9 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
      expect(screen.queryByText(/Для себя/)).toBeNull();

      // The same again is applied again.
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
    });

    it("the summary's «×» takes it off too, as «Сбросить» does (ЯМ2)", async () => {
      const transactions = summaryPage({ total: -360000, count: 9 });
      await renderWith(<Activity now={now} route={{ params: { want: true, from: "2026-11-01", to: "2026-11-16", at: 1 } }} />, fakeApi({ transactions }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить фильтры" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
      expect(screen.queryByText(/Для себя/)).toBeNull();
    });

    it("«Показать» with another period keeps it", async () => {
      const transactions = summaryPage({ total: -120000, count: 3 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-16" });
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Неделя" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ ...wanted, from: "2026-11-03", to: "2026-11-09" }));
      expect(await screen.findByText("Для себя · 3–9 ноя: −1\u00A0200\u00A0₴ · 3 операции")).toBeTruthy();
    });

    it("a category or a day arriving later takes it off", async () => {
      const transactions = summaryPage({ total: -360000, count: 9 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      await arrive({ category: "cafe", from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-01", to: "2026-11-16" }),
      );
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      await arrive({ day: "2026-11-02" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("income is not narrowed by it and does not count it", async () => {
      const transactions = summaryPage({ total: -360000, count: 9 });
      await renderWith(<Activity now={now} route={{ params: { want: true, from: "2026-11-01", to: "2026-11-16", at: 1 } }} />, fakeApi({ transactions }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(wanted));
      await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income", from: "2026-11-01", to: "2026-11-16" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });
  });

  describe("arriving from «Платежи, налоги и платежи по долгам» or a subscription of «Итоги» (Я8)", () => {
    type Params = { day?: string; other?: boolean; place?: string; placeName?: string; from?: string; to?: string; at: number };
    let arrive: (p: Omit<Params, "at">) => Promise<void>;
    function Arriving() {
      const [params, setParams] = useState<Params>();
      arrive = (next) => act(async () => setParams((p) => ({ ...next, at: (p?.at ?? 0) + 1 })));
      return <Activity now={now} route={{ params }} />;
    }
    // A server that takes the new filters names them on the first page; an older one does not, and refuses them.
    const newPage = (summary: { total: number; count: number } | null, filters?: TransactionFilterName[]) =>
      jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary, ...(filters ? { filters } : {}) }));
    const other = { cursor: undefined, group: "spend", other: true, from: "2026-11-01", to: "2026-11-16" };
    const apple = { cursor: undefined, group: "spend", place: "00000000000000b2" };

    it("shows the payments outside the limit over the month's days, named in the summary and counted on the button", async () => {
      const transactions = newPage({ total: -1870500, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ other: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(other));
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
      expect(await screen.findByText("Платежи, налоги и платежи по долгам · 1–16 ноя: −18\u00A0705\u00A0₴ · 3 операции")).toBeTruthy();
    });

    it("the summary's «×» and «Сбросить» take it off", async () => {
      const transactions = newPage({ total: -1870500, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ other: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(other));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить фильтры" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
      expect(screen.queryByText(/Платежи, налоги и платежи по долгам/)).toBeNull();

      await arrive({ other: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(other));
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(screen.queryByText(/Платежи, налоги и платежи по долгам/)).toBeNull();
    });

    it("«Показать» with another period keeps it; income is not narrowed by it", async () => {
      const transactions = newPage({ total: -500000, count: 1 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ other: true, from: "2026-11-01", to: "2026-11-16" });
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Неделя" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ ...other, from: "2026-11-03", to: "2026-11-09" }));
      expect(await screen.findByText("Платежи, налоги и платежи по долгам · 3–9 ноя: −5\u00A0000\u00A0₴ · 1 операция")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income", from: "2026-11-03", to: "2026-11-09" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("shows every operation of a subscription's place, named in the summary", async () => {
      const transactions = newPage({ total: -129700, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ place: "00000000000000b2", placeName: "Apple" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(apple));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
      expect(await screen.findByText("Apple: −1\u00A0297\u00A0₴ · 3 операции")).toBeTruthy();

      // Under «Все» too: a place narrows every tab.
      await fireEvent.press(screen.getByRole("button", { name: "Все" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ ...apple, group: "all" }));

      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить фильтры" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all" }));
      expect(screen.queryByText(/Apple/)).toBeNull();
    });

    it("shows a place of «Места» over the month's days, and a subscription's place after it for all time (ЯВ23а)", async () => {
      const transactions = newPage({ total: -129700, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ place: "00000000000000b2", placeName: "Apple", from: "2026-10-01", to: "2026-10-31" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ ...apple, from: "2026-10-01", to: "2026-10-31" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
      expect(await screen.findByText("Apple · 1–31 окт: −1\u00A0297\u00A0₴ · 3 операции")).toBeTruthy();

      await arrive({ place: "00000000000000b2", placeName: "Apple" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(apple));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("a place with only one of the two dates is shown for all time (ЯВ23а)", async () => {
      const transactions = newPage({ total: -129700, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ place: "00000000000000b2", placeName: "Apple", from: "2026-10-01" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(apple));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("a day of the calendar arriving later takes the place off", async () => {
      const transactions = newPage({ total: -129700, count: 3 }, ["other", "place"]);
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ place: "00000000000000b2", placeName: "Apple" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(apple));
      await arrive({ day: "2026-11-02" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });

    it("an older server is never asked for them: the period alone, with no error", async () => {
      const transactions = newPage({ total: -2500, count: 2 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ other: true, from: "2026-11-01", to: "2026-11-16" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-01", to: "2026-11-16" }));
      expect(await screen.findByText("1–16 ноя: −25\u00A0₴ · 2 операции")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
      await arrive({ place: "00000000000000b2", placeName: "Apple" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(screen.queryByText(/Apple|Платежи, налоги и платежи по долгам|Не получилось/)).toBeNull();
      for (const [filter] of transactions.mock.calls as unknown as [Record<string, unknown>][]) {
        expect(filter).not.toHaveProperty("other");
        expect(filter).not.toHaveProperty("place");
      }
    });
  });

  describe("arriving from the phrase of the day's observation (В7)", () => {
    const spike = { kind: "spike" as const, period: "month" as const, category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-09" };
    const TEXT = "Кафе и рестораны с начала ноября 4\u00A0820\u00A0₴. Обычно к этому дню около 3\u00A0100\u00A0₴.";
    const CAPTION = "Обычно — середина трёх прошлых месяцев за те же дни";
    const fromObservation = { params: { category: "cafe", from: "2026-11-01", to: "2026-11-09", at: 1, observation: true } };

    it("says the same sentence above the list, with what «обычно» means, on that category and those days", async () => {
      const transactions = summaryPage({ total: -482000, count: 9 });
      await renderWith(<Activity now={now} route={fromObservation} />, fakeApi({ transactions, observation: jest.fn(async () => spike) }));
      expect(await screen.findByText(TEXT)).toBeTruthy();
      expect(screen.getByText(CAPTION)).toBeTruthy();
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-01", to: "2026-11-09" }),
      );
      expect(screen.getByRole("button", { name: "Не показывать такое" })).toBeTruthy();
    });

    it("the same filters from «Итоги» carry no observation", async () => {
      const observation = jest.fn(async () => spike);
      const { category, from, to, at } = fromObservation.params;
      await renderWith(<Activity now={now} route={{ params: { category, from, to, at } }} />, fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation }));
      await screen.findByText("Кафе и рестораны · 1–9 ноя: −4\u00A0820\u00A0₴ · 9 операций");
      expect(screen.queryByText(TEXT)).toBeNull();
      expect(observation).not.toHaveBeenCalled();
    });

    it("«Не показывать такое» tells the server, hides the card and asks for today's observation again", async () => {
      const observation = jest.fn().mockResolvedValueOnce(spike).mockResolvedValue(null);
      const dismissObservation = jest.fn(async () => undefined);
      await renderWith(<Activity now={now} route={fromObservation} />, fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation, dismissObservation }));
      await fireEvent.press(await screen.findByRole("button", { name: "Не показывать такое" }));
      expect(dismissObservation).toHaveBeenCalledWith({ kind: "spike", category: "cafe" });
      await waitFor(() => expect(screen.queryByText(TEXT)).toBeNull());
      await waitFor(() => expect(observation).toHaveBeenCalledTimes(2));
      expect(screen.queryByText(CAPTION)).toBeNull();
    });

    it("comes back when «Не показывать такое» did not reach the server", async () => {
      const dismissObservation = jest.fn(async () => {
        throw new NetworkError();
      });
      await renderWith(
        <Activity now={now} route={fromObservation} />,
        fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation: jest.fn(async () => spike), dismissObservation }),
      );
      await fireEvent.press(await screen.findByRole("button", { name: "Не показывать такое" }));
      await waitFor(() => expect(dismissObservation).toHaveBeenCalled());
      expect(await screen.findByText(TEXT)).toBeTruthy();
      // Task ЯВ11: and says so in a short floating line, as «Итоги» do after a failed «Не подписка».
      expect(await screen.findByText("Не получилось скрыть. Попробуйте ещё раз.")).toBeTruthy();
      expect(screen.getByTestId("activity-notice")).toBeTruthy();
    });

    it("says nothing more when «Не показывать такое» reached the server", async () => {
      const dismissObservation = jest.fn(async () => undefined);
      await renderWith(
        <Activity now={now} route={fromObservation} />,
        fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation: jest.fn(async () => spike), dismissObservation }),
      );
      await fireEvent.press(await screen.findByRole("button", { name: "Не показывать такое" }));
      await waitFor(() => expect(dismissObservation).toHaveBeenCalled());
      await act(async () => undefined);
      expect(screen.queryByTestId("activity-notice")).toBeNull();
    });

    it("goes away once the filters are changed", async () => {
      await renderWith(<Activity now={now} route={fromObservation} />, fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation: jest.fn(async () => spike) }));
      await screen.findByText(TEXT);
      await fireEvent.press(screen.getByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
      await windowGone();
      expect(screen.queryByText(TEXT)).toBeNull();
    });

    it("says nothing when today's observation is another one by now", async () => {
      await renderWith(
        <Activity now={now} route={fromObservation} />,
        fakeApi({ transactions: summaryPage({ total: -482000, count: 9 }), observation: jest.fn(async () => ({ ...spike, category: "groceries" })) }),
      );
      await screen.findByText("Кафе и рестораны · 1–9 ноя: −4\u00A0820\u00A0₴ · 9 операций");
      expect(screen.queryByText(CAPTION)).toBeNull();
    });
  });

  it("income has no categories: one chosen for spending does not narrow it and is not counted there", async () => {
    const transactions = summaryPage({ total: -342000, count: 11 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Кафе и рестораны" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await screen.findByRole("button", { name: "Фильтры: 1" });
    await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income" }));
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
  });

  describe("the window under «Доходы», with a category remembered from spending", () => {
    /** «Кафе и рестораны» chosen under «Траты», then over to «Доходы» with the window open there. */
    const openUnderIncome = async (transactions: ReturnType<typeof summaryPage>) => {
      await renderWith(<Activity now={now} />, fakeApi({ transactions }));
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Кафе и рестораны" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income" }));
      await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
      await screen.findByRole("button", { name: "Показать" });
      expect(screen.queryByRole("button", { name: "Кафе и рестораны" })).toBeNull();
    };

    it("«Показать» there keeps the category: it is back on «Траты» and on «Все»", async () => {
      const transactions = summaryPage({ total: -342000, count: 11 });
      await openUnderIncome(transactions);
      await fireEvent.press(screen.getByRole("button", { name: "Неделя" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      // Income itself is narrowed by the period only.
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income", from: "2026-11-03", to: "2026-11-09" }));
      expect(screen.getByRole("button", { name: "Фильтры: 1" })).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: "Траты" }));
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "cafe", from: "2026-11-03", to: "2026-11-09" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: "Все" }));
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all", category: "cafe", from: "2026-11-03", to: "2026-11-09" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Фильтры: 2" }));
      expect((await screen.findByRole("button", { name: "Кафе и рестораны" })).props.accessibilityState.selected).toBe(true);
    });

    it("«Сбросить» there clears everything, the category too", async () => {
      const transactions = summaryPage({ total: -342000, count: 11 });
      await openUnderIncome(transactions);
      await fireEvent.press(screen.getByRole("button", { name: "Сбросить" }));
      await windowGone();

      await fireEvent.press(screen.getByRole("button", { name: "Траты" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
      expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: "Все" }));
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "all" }));
      expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
      expect((await screen.findByRole("button", { name: "Кафе и рестораны" })).props.accessibilityState.selected).toBe(false);
    });
  });
});

describe("Activity: filter by account (Д1)", () => {
  const now = () => new Date("2026-11-09T10:00:00Z");
  const accountsPage = (accountKinds: AccountFilterKind[] | undefined, summary: { total: number; count: number } | null = { total: -342000, count: 11 }) =>
    jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary, ...(accountKinds ? { accountKinds } : {}) }));
  const windowGone = () => waitFor(() => expect(screen.queryByRole("button", { name: "Показать" })).toBeNull());

  it("offers only the person's accounts, and narrows the list with the period and the category, named first in the summary", async () => {
    const transactions = accountsPage(["black", "white", "cash"]);
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    expect(await screen.findByText("Счёт")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Чёрная карта" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Наличные" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Счёт ФОП" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Белая карта" }));
    expect(screen.getByRole("button", { name: "Белая карта" }).props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Неделя" }));
    await fireEvent.press(screen.getByRole("button", { name: "Кафе и рестораны" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() =>
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", account: "white", category: "cafe", from: "2026-11-03", to: "2026-11-09" }),
    );
    expect(await screen.findByRole("button", { name: "Фильтры: 3" })).toBeTruthy();
    expect(await screen.findByText("Белая карта · Кафе и рестораны · 3–9 ноя: −3\u00A0420\u00A0₴ · 11 операций")).toBeTruthy();
  });

  it("an account alone has a summary of its own", async () => {
    const transactions = accountsPage(["black", "white"], { total: -2500, count: 2 });
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Чёрная карта" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", account: "black" }));
    expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    expect(await screen.findByText("Чёрная карта: −25\u00A0₴ · 2 операции")).toBeTruthy();
  });

  it("without the list from the server there is no «Счёт», and no account is ever asked for", async () => {
    const transactions = accountsPage(undefined);
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await screen.findByRole("button", { name: "Неделя" });
    expect(screen.queryByText("Счёт")).toBeNull();
    expect(screen.queryByRole("button", { name: "Чёрная карта" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Неделя" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-03", to: "2026-11-09" }));
    for (const [filter] of transactions.mock.calls as unknown as [Record<string, unknown>][]) expect(filter).not.toHaveProperty("account");
  });

  it("narrows income as well, and «Сбросить» takes it off with the rest", async () => {
    const transactions = accountsPage(["black", "white"]);
    await renderWith(<Activity now={now} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Доходы" }));
    await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Белая карта" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income", account: "white" }));
    await fireEvent.press(screen.getByRole("button", { name: "Траты" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", account: "white" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 1" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Сбросить" }));
    await windowGone();
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend" }));
    expect(await screen.findByRole("button", { name: "Фильтры" })).toBeTruthy();
  });

  describe("with an arrival from elsewhere", () => {
    type Params = { day?: string; want?: boolean; from?: string; to?: string; at: number };
    let arrive: (p: Omit<Params, "at">) => Promise<void>;
    function Arriving() {
      const [params, setParams] = useState<Params>();
      arrive = (next) => act(async () => setParams((p) => ({ ...next, at: (p?.at ?? 0) + 1 })));
      return <Activity now={now} route={{ params }} />;
    }

    it("goes together with «желаемое», and a day of the calendar puts it aside", async () => {
      const transactions = accountsPage(["black", "white"], { total: -360000, count: 9 });
      await renderWith(<Arriving />, fakeApi({ transactions }));
      await screen.findByRole("button", { name: "Фильтры" });
      await arrive({ want: true, from: "2026-11-01", to: "2026-11-09" });
      await fireEvent.press(await screen.findByRole("button", { name: "Фильтры: 2" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Белая карта" }));
      await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
      await windowGone();
      await waitFor(() =>
        expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", account: "white", want: true, from: "2026-11-01", to: "2026-11-09" }),
      );
      expect(await screen.findByRole("button", { name: "Фильтры: 3" })).toBeTruthy();
      expect(await screen.findByText("Белая карта · Для себя · 1–9 ноя: −3\u00A0600\u00A0₴ · 9 операций")).toBeTruthy();

      await arrive({ day: "2026-11-02" });
      await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
      expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    });
  });
});

describe("Activity edit sheet", () => {
  it("changes the category in one tap for this operation, then «Да, всегда» takes it to the similar ones (В5)", async () => {
    const api = fakeApi();
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Кофейня"));
    // The category list waits behind «Изменить» (ЯМ3).
    await fireEvent.press(await screen.findByRole("button", { name: "Изменить" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(1, { category: "groceries", applyToSimilar: false }));
    expect(await screen.findByText("Всегда так для «Кофейня»?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Да, всегда" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenLastCalledWith(1, { category: "groceries", applyToSimilar: true }));
    await waitFor(() => expect(screen.queryByText("Ещё: тип операции")).toBeNull());
  });

  it("changes the type in one tap; «Только эта» leaves the similar ones as they are (В5)", async () => {
    const api = fakeApi();
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Кофейня"));
    // The types wait behind their row (ЯМ3).
    await fireEvent.press(await screen.findByRole("button", { name: "Ещё: тип операции" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Обязательный платёж" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(1, { type: "obligation", applyToSimilar: false }));
    await fireEvent.press(await screen.findByRole("button", { name: "Только эта" }));
    expect(screen.queryByText(/Всегда так/)).toBeNull();
    expect(api.editTransaction).toHaveBeenCalledTimes(1);
  });

  it("refreshes the list after an edit", async () => {
    const api = fakeApi();
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Кофейня"));
    await fireEvent.press(await screen.findByRole("button", { name: "Изменить" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Транспорт" }));
    await waitFor(() => expect(api.transactions.mock.calls.length).toBeGreaterThan(1));
  });

  it("keeps the sheet open with a message when saving fails", async () => {
    const editTransaction = jest.fn(async () => {
      throw new NetworkError();
    });
    await renderWith(<Activity />, fakeApi({ editTransaction }));
    await fireEvent.press(await screen.findByText("Кофейня"));
    await fireEvent.press(await screen.findByRole("button", { name: "Изменить" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Транспорт" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(screen.getByText("Ещё: тип операции")).toBeTruthy();
  });
});

describe("Activity recipient label", () => {
  const person = txFixture({ id: 5, description: "Перевод на карту", counterName: "Иван", type: "person_transfer", category: "transfer", needsLabel: true, counterKey: "fedcba9876543210" });

  it("a transfer waiting for an answer can be answered «Обмен», for itself alone; the list then shows the exchange (О1)", async () => {
    const waiting = { ...person, amount: -400_000, amountUah: -400_000, exchangeTo: null };
    const to = { target: "cash" as const, balanceId: null, name: "Наличные", received: 400_000, currency: "UAH", counted: true };
    const exchanged = { ...waiting, type: "own_transfer" as const, category: "own", needsLabel: false, exchangeTo: to };
    let saved = false;
    const api = fakeApi({
      transactions: jest.fn(async () => ({ items: [saved ? exchanged : waiting], nextCursor: null, dayTotals: {} })),
      cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 0 })),
      setExchange: jest.fn(async () => {
        saved = true;
        return exchanged;
      }),
    });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    await fireEvent.press(await screen.findByRole("button", { name: "Обмен" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Наличные" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, ₴"), "4000");
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "cash", received: 400_000 }));
    await waitFor(() => expect(screen.queryByText("Что это за перевод?")).toBeNull());
    expect(await screen.findByText("Обмен · Наличные")).toBeTruthy();
    expect(screen.getByText("→ 4 000 ₴ наличными")).toBeTruthy();
    expect(api.labelRecipient).not.toHaveBeenCalled();
  });

  it("asks what the transfer is, says what each answer does, and takes one tap", async () => {
    const api = fakeApi({ transactions: page([person]) });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    expect(await screen.findByText("Что это за перевод?")).toBeTruthy();
    expect(await screen.findByText("Иван · 5 переводов, 1\u00A0000\u00A0₴")).toBeTruthy();
    expect(api.recipient).toHaveBeenCalledWith("fedcba9876543210");
    for (const t of ["Близкий человек, регулярно", "Оплата услуги или покупка", "Мой счёт"]) {
      expect(screen.getByRole("button", { name: t })).toBeTruthy();
    }
    expect(screen.getByText("Тратит лимит дня. Платёж из плана лимит не тратит")).toBeTruthy();
    // The rare answers wait behind «Ещё».
    expect(screen.queryByRole("button", { name: "Даю в долг" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Ещё" }));
    for (const t of ["Разовая помощь или подарок", "Возвращаю долг", "Даю в долг", "Не спрашивать"]) {
      expect(screen.getByRole("button", { name: t })).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole("button", { name: "Даю в долг" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith("fedcba9876543210", "lend"));
    await waitFor(() => expect(screen.queryByText("Что это за перевод?")).toBeNull());
  });

  it("can still be answered when the totals did not load", async () => {
    const api = fakeApi({
      transactions: page([person]),
      recipient: jest.fn(async () => {
        throw new Error("boom");
      }),
    });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    await fireEvent.press(await screen.findByRole("button", { name: "Ещё" }));
    await fireEvent.press(screen.getByRole("button", { name: "Не спрашивать" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith("fedcba9876543210", "skip"));
  });

  it("an answer given before can be changed from the operation", async () => {
    const answered = { ...person, needsLabel: false, recipientLabel: "lend" as const, type: "loan_out" as const };
    const api = fakeApi({
      transactions: page([answered]),
      recipient: jest.fn(async () => ({ name: "Иван", count: 5, total: 100_000, lastOn: "2026-11-02", label: "lend" as const })),
    });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    await fireEvent.press(await screen.findByRole("button", { name: "Что это за перевод: Даю в долг" }));
    expect(await screen.findByText("Что это за перевод?")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Даю в долг" }).props.accessibilityState.selected).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Мой счёт" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith("fedcba9876543210", "own_account"));
  });

  it("a person transfer with no answer yet can get one from the operation; a purchase cannot", async () => {
    const plain = { ...person, needsLabel: false };
    const api = fakeApi({ transactions: page([plain, txFixture({ id: 6, description: "Кофейня" })]) });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    expect(await screen.findByRole("button", { name: "Что это за перевод: не указано" })).toBeTruthy();
    const closes = screen.getAllByRole("button", { name: "Закрыть" });
    await fireEvent.press(closes[closes.length - 1]!);
    // The window closes with an animation and covers the list until it is gone: a person cannot tap a row before that.
    await waitFor(() => expect(screen.queryByRole("button", { name: /Что это за перевод/ })).toBeNull());
    await fireEvent.press(await screen.findByText("Кофейня"));
    await screen.findByText("Ещё: тип операции");
    expect(screen.queryByRole("button", { name: /Что это за перевод/ })).toBeNull();
  });

  it("still lets the type be changed from the label sheet", async () => {
    const api = fakeApi({ transactions: page([person]) });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Иван"));
    await fireEvent.press(await screen.findByRole("button", { name: "Изменить тип" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Ещё: тип операции" }));
    await fireEvent.press(screen.getByRole("button", { name: "Обязательный платёж" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(5, { type: "obligation", applyToSimilar: false }));
  });

  it("marks rows that need an answer", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: page([person]) }));
    expect(await screen.findByText("Есть вопрос")).toBeTruthy();
  });
});

describe("Activity: the card after a change shows the saved row (ЯВ3)", () => {
  const LINE = /^Что это за перевод: /;
  const NOT_SAID = "Что это за перевод: не указано";
  /** The list keeps the row it opened with; the server answers an edit with the row as it is now, a new type or category ending the question. */
  const opened = (tx: TransactionDto, after: (patch: TransactionEdit) => Partial<TransactionDto> = () => ({})) => {
    let now = tx;
    const editTransaction = jest.fn(async (_id: number, patch: TransactionEdit) => {
      const { type, category }: Partial<TransactionPatch> = patch;
      now = { ...now, ...(type ? { type } : {}), ...(category ? { category } : {}), ...(type || category ? { needsLabel: false } : {}), ...after(patch) };
      return { transaction: now, updated: 1 };
    });
    return { transactions: page([tx]), editTransaction };
  };
  const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
  const openTypes = () => press("Ещё: тип операции");
  const typeNow = () => screen.getByRole("button", { name: "Ещё: тип операции" }).props.accessibilityValue.text;
  const transfer = txFixture({ id: 5, description: "Перевод на карту", counterName: "Иван", type: "person_transfer", category: "transfer" });

  it("a purchase made a transfer to a person gets the line, and loses it when it is a purchase again", async () => {
    await renderWith(<Activity />, fakeApi(opened(txFixture())));
    await fireEvent.press(await screen.findByText("Кофейня"));
    await openTypes();
    expect(screen.queryByRole("button", { name: LINE })).toBeNull();
    await press("Перевод человеку");
    expect(await screen.findByRole("button", { name: NOT_SAID })).toBeTruthy();
    await press("Трата");
    await waitFor(() => expect(screen.queryByRole("button", { name: LINE })).toBeNull());
    expect(typeNow()).toBe("Трата");
  });

  it("a transfer to a person made a purchase loses the line; a new category alone keeps it", async () => {
    await renderWith(<Activity />, fakeApi(opened(transfer)));
    await fireEvent.press(await screen.findByText("Иван"));
    expect(await screen.findByRole("button", { name: NOT_SAID })).toBeTruthy();
    await press("Изменить");
    await press("Продукты");
    expect(await screen.findByText("Всегда так для «Иван»?")).toBeTruthy();
    expect(screen.getByRole("button", { name: NOT_SAID })).toBeTruthy();
    await openTypes();
    await press("Трата");
    await waitFor(() => expect(screen.queryByRole("button", { name: LINE })).toBeNull());
  });

  it("an answer about the recipient stays with any type: it is about the person, not this row", async () => {
    await renderWith(<Activity />, fakeApi(opened({ ...transfer, type: "loan_out", recipientLabel: "lend" })));
    await fireEvent.press(await screen.findByText("Иван"));
    await openTypes();
    await press("Трата");
    await waitFor(() => expect(typeNow()).toBe("Трата"));
    expect(screen.getByRole("button", { name: "Что это за перевод: Даю в долг" })).toBeTruthy();
  });

  it("the side of a purchase saved alone keeps the line", async () => {
    const paid = { ...transfer, type: "spend" as const, category: "cafe", recipientLabel: "service" as const, want: true, wantOverride: null };
    const categories = jest.fn(async (): Promise<CategoryDto[]> => [{ key: "cafe", name: "Кафе", icon: "coffee", system: false, want: true }]);
    await renderWith(<Activity />, fakeApi({ ...opened(paid, () => ({ want: false, wantOverride: false })), categories }));
    await fireEvent.press(await screen.findByText("Иван"));
    await press("Нужное");
    await waitFor(() => expect(screen.getByRole("button", { name: "Нужное" }).props.accessibilityState.selected).toBe(true));
    expect(screen.getByRole("button", { name: "Что это за перевод: Оплата услуги или покупка" })).toBeTruthy();
  });

  it("a change does not throw the person out of the card opened from the question; back by «Изменить тип» it shows the saved type", async () => {
    await renderWith(<Activity />, fakeApi(opened({ ...transfer, needsLabel: true })));
    await fireEvent.press(await screen.findByText("Иван"));
    await press("Изменить тип");
    await openTypes();
    await press("Трата");
    await waitFor(() => expect(screen.queryByRole("button", { name: LINE })).toBeNull());
    expect(typeNow()).toBe("Трата");
    expect(screen.queryByText("Что это за перевод?")).toBeNull();
    await press("Перевод человеку");
    await press(NOT_SAID);
    expect(await screen.findByText("Что это за перевод?")).toBeTruthy();
    await press("Изменить тип");
    await screen.findByText("Ещё: тип операции");
    expect(typeNow()).toBe("Перевод человеку");
  });

  it("through the question and back the card keeps the cash amount and the type saved in it", async () => {
    const own = { ...transfer, type: "own_transfer" as const, category: "own", recipientLabel: "own_account" as const, cashOut: 8500, cashOutAnswered: true };
    await renderWith(<Activity />, fakeApi(opened(own, (p) => ("type" in p && p.type ? { cashOut: null, cashOutAnswered: null } : {}))));
    await fireEvent.press(await screen.findByText("Иван"));
    expect(await screen.findByText("Снято наличными: 85\u00A0₴")).toBeTruthy();
    await press("Не снимались");
    expect(await screen.findByText("Наличные не снимались")).toBeTruthy();
    await press(LINE);
    await press("Изменить тип");
    expect(await screen.findByText("Наличные не снимались")).toBeTruthy();
    await openTypes();
    await press("Трата");
    await waitFor(() => expect(typeNow()).toBe("Трата"));
    await press(LINE);
    await press("Изменить тип");
    await screen.findByText("Ещё: тип операции");
    expect(typeNow()).toBe("Трата");
    expect(screen.queryByText("Наличные не снимались")).toBeNull();
  });

  it("a saved row that waits for an answer by now leaves the person in the card", async () => {
    await renderWith(<Activity />, fakeApi(opened(txFixture(), () => ({ needsLabel: true }))));
    await fireEvent.press(await screen.findByText("Кофейня"));
    await openTypes();
    await press("Перевод человеку");
    expect(await screen.findByRole("button", { name: NOT_SAID })).toBeTruthy();
    expect(typeNow()).toBe("Перевод человеку");
    expect(screen.queryByText("Что это за перевод?")).toBeNull();
  });

  it("while a change is being saved the line does not lead away, so what was saved is not missed", async () => {
    let finish: () => void = () => undefined;
    const saved = { transaction: { ...transfer, type: "spend" as const }, updated: 1 };
    const editTransaction = jest.fn(() => new Promise<typeof saved>((resolve) => (finish = () => resolve(saved))));
    await renderWith(<Activity />, fakeApi({ transactions: page([transfer]), editTransaction }));
    await fireEvent.press(await screen.findByText("Иван"));
    await openTypes();
    await press("Трата");
    await waitFor(() => expect(editTransaction).toHaveBeenCalled());
    await press(NOT_SAID);
    expect(screen.queryByText("Что это за перевод?")).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(typeNow()).toBe("Трата"));
    expect(screen.queryByRole("button", { name: LINE })).toBeNull();
  });
});

describe("Activity: own categories (В5)", () => {
  const LIST = [
    { key: "cafe", name: "Кофе", icon: "coffee" as const, system: false },
    { key: "c_cat", name: "Кот", icon: "paw" as const, system: false },
    { key: "uncategorized", name: "Без категории", icon: "circle" as const, system: true },
  ];

  it("rows carry the server's name and icon; type-level keys keep today's words", async () => {
    const items = [
      txFixture({ id: 1, description: "Зоомагазин", category: "c_cat" }),
      txFixture({ id: 2, description: "ФОП", type: "tax", category: "tax", amount: -2000, amountUah: -2000 }),
    ];
    await renderWith(<Activity />, fakeApi({ transactions: page(items), categories: jest.fn(async () => LIST) }));
    expect(await screen.findByText("Кот")).toBeTruthy();
    expect(screen.getByTestId("tx-icon-paw")).toBeTruthy();
    expect(screen.getByText("Налог")).toBeTruthy();
  });

  it("the filters offer the server's categories, and the summary names the chosen one as the server does", async () => {
    const transactions = jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary: { total: -2500, count: 2 } }));
    await renderWith(<Activity />, fakeApi({ transactions, categories: jest.fn(async () => LIST) }));
    await screen.findByText("Кофейня");
    await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
    expect(await screen.findByRole("button", { name: "Кот" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Продукты" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Кот" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "c_cat" }));
    expect(await screen.findByText("Кот: −25\u00A0₴ · 2 операции")).toBeTruthy();
  });

  it("a chosen category that has since been deleted drops out of the filters instead of showing its key", async () => {
    const transactions = jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary: { total: -2500, count: 2 } }));
    await renderWith(
      <Activity route={{ params: { category: "c_gone", from: "2026-11-01", to: "2026-11-16", at: 1 } }} />,
      fakeApi({ transactions, categories: jest.fn(async () => LIST) }),
    );
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-01", to: "2026-11-16" }));
    expect(await screen.findByRole("button", { name: "Фильтры: 1" })).toBeTruthy();
    expect(screen.queryByText(/c_gone/)).toBeNull();
  });

  it("a type-level key from «Итоги» («Переводы») stays chosen though the list of purchase categories lacks it", async () => {
    const transactions = jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary: { total: -2500, count: 2 } }));
    const categories = jest.fn(async () => LIST);
    await renderWith(
      <Activity route={{ params: { category: "transfer", from: "2026-11-01", to: "2026-11-16", at: 1 } }} />,
      fakeApi({ transactions, categories }),
    );
    await waitFor(() => expect(categories).toHaveBeenCalled());
    expect(await screen.findByText("Переводы · 1–16 ноя: −25\u00A0₴ · 2 операции")).toBeTruthy();
    expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "transfer", from: "2026-11-01", to: "2026-11-16" });
    expect(screen.getByRole("button", { name: "Фильтры: 2" })).toBeTruthy();
  });
});

describe("Activity: arriving from a question the app cannot ask (ЯВ6)", () => {
  const now = () => new Date("2026-11-09T10:00:00Z");
  const accountsPage = (summary: { total: number; count: number } | null = { total: -342000, count: 11 }) =>
    jest.fn(async () => ({ items: [txFixture()], nextCursor: null, dayTotals: {}, summary, accountKinds: ["black", "white"] as AccountFilterKind[] }));
  const windowGone = () => waitFor(() => expect(screen.queryByRole("button", { name: "Показать" })).toBeNull());
  const everything = { cursor: undefined, group: "all" };

  /** The tab screen as the navigator gives it: each arrival is a new `at`. */
  type Params = { all?: boolean; day?: string; want?: boolean; from?: string; to?: string; at: number };
  let arrive: (p: Omit<Params, "at">) => Promise<void>;
  function Arriving() {
    const [params, setParams] = useState<Params>();
    arrive = (next) => act(async () => setParams((p) => ({ ...next, at: (p?.at ?? 0) + 1 })));
    return <Activity now={now} route={{ params }} />;
  }
  const allChosen = () => expect(screen.getByRole("button", { name: "Все" }).props.accessibilityState.selected).toBe(true);

  it("opens «Все» with nothing left of last time: the kind, the account, the category and the search", async () => {
    const transactions = accountsPage();
    await renderWith(<Arriving />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Белая карта" }));
    await fireEvent.press(screen.getByRole("button", { name: "Кафе и рестораны" }));
    await fireEvent.press(screen.getByRole("button", { name: "Показать" }));
    await windowGone();
    await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
    await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "кофе");
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", account: "white", category: "cafe", q: "кофе" }));
    expect(screen.getByRole("button", { name: "Фильтры: 2" })).toBeTruthy();

    await arrive({ all: true });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(everything));
    allChosen();
    expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Сбросить фильтры" })).toBeNull();
    // The search that was typed does not come back later.
    await act(async () => new Promise<void>((r) => void setTimeout(r, 400)));
    expect(transactions).toHaveBeenLastCalledWith(everything);
    // Nothing is left chosen in the window either.
    await fireEvent.press(screen.getByRole("button", { name: "Фильтры" }));
    expect(await screen.findByRole("button", { name: "С: не выбрана" })).toBeTruthy();
  });

  it("puts aside what another arrival chose: a day of the calendar, «желаемое» of «Итоги»", async () => {
    const transactions = accountsPage();
    await renderWith(<Arriving />, fakeApi({ transactions }));
    await screen.findByRole("button", { name: "Фильтры" });
    await arrive({ day: "2026-11-02" });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", from: "2026-11-02", to: "2026-11-02" }));
    await arrive({ all: true });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(everything));
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();

    await arrive({ want: true, from: "2026-11-01", to: "2026-11-09" });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", want: true, from: "2026-11-01", to: "2026-11-09" }));
    await arrive({ all: true });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(everything));
    allChosen();
    expect(screen.getByRole("button", { name: "Фильтры" })).toBeTruthy();
  });

  it("the same arrival again, after something was chosen since, is applied again", async () => {
    const transactions = accountsPage();
    await renderWith(<Arriving />, fakeApi({ transactions }));
    await screen.findByRole("button", { name: "Фильтры" });
    await arrive({ all: true });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(everything));
    await fireEvent.press(screen.getByRole("button", { name: "Доходы" }));
    await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
    await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "кофе");
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income", q: "кофе" }));

    await arrive({ all: true });
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith(everything));
    allChosen();
    expect(screen.queryByLabelText("Поиск по операциям")).toBeNull();
  });

  it("a filters window left open does not stay over the list", async () => {
    const transactions = accountsPage();
    await renderWith(<Arriving />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Фильтры" }));
    await screen.findByRole("button", { name: "Показать" });
    await arrive({ all: true });
    await windowGone();
    allChosen();
  });

  it("the tab opened with nothing asked keeps what was left", async () => {
    const transactions = accountsPage();
    await renderWith(<Arriving />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Доходы" }));
    await waitFor(() => expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income" }));
    await arrive({});
    expect(screen.getByRole("button", { name: "Доходы" }).props.accessibilityState.selected).toBe(true);
    expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "income" });
  });
});

describe("Activity: sorting the operations with no category (Н2)", () => {
  const params = { category: "uncategorized", from: "2026-10-01", to: "2026-10-31", at: 1 };
  const one = (id: number) => txFixture({ id, description: `Покупка ${id}`, counterKey: `k${id}`, category: null, localDate: "2026-10-05" });
  const answer = (items: TransactionDto[], nextCursor: string | null = null) => ({ items, nextCursor, dayTotals: {}, summary: { total: -100, count: items.length } });

  it("above the list with «Без категории» stands «Разобрать N операций», and opens them one by one", async () => {
    const api = fakeApi({ transactions: jest.fn(async () => answer([one(1), one(2)])) });
    await renderWith(<Activity route={{ params }} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Разобрать 2 операции" }));
    expect(await screen.findByText("Разбор · 1 из 2")).toBeTruthy();
  });

  it("a list of more pages is counted and sorted whole", async () => {
    const transactions = jest.fn(async ({ cursor }: { cursor?: string }) => (cursor === undefined ? answer([one(1), one(2)], "next") : answer([one(3), one(4), one(5)])));
    await renderWith(<Activity route={{ params }} />, fakeApi({ transactions }));
    await fireEvent.press(await screen.findByRole("button", { name: "Разобрать 5 операций" }));
    expect(await screen.findByText("Разбор · 1 из 5")).toBeTruthy();
  });

  it("a search narrows it to the rows of the list", async () => {
    const transactions = jest.fn(async ({ q }: { q?: string }) => answer(q ? [one(1)] : [one(1), one(2)]));
    await renderWith(<Activity route={{ params }} />, fakeApi({ transactions }));
    await screen.findByRole("button", { name: "Разобрать 2 операции" });
    await fireEvent.press(screen.getByRole("button", { name: "Поиск" }));
    await fireEvent.changeText(screen.getByLabelText("Поиск по операциям"), "Покупка 1");
    await fireEvent.press(await screen.findByRole("button", { name: "Разобрать 1 операцию" }));
    expect(await screen.findByText("Разбор · 1 из 1")).toBeTruthy();
    await waitFor(() =>
      expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, group: "spend", category: "uncategorized", from: "2026-10-01", to: "2026-10-31", q: "Покупка 1" }),
    );
  });

  it.each([
    // «Все» lists income and transfers with no category too: not only spending, so not for sorting.
    ["Все", { group: "all", category: "uncategorized", from: "2026-10-01", to: "2026-10-31" }],
    ["Доходы", { group: "income", from: "2026-10-01", to: "2026-10-31" }],
  ])("no line under «%s», once its list has loaded", async (tab, asked) => {
    const transactions = jest.fn(async ({ group }: { group?: string }) => answer(group === "spend" ? [one(1)] : [one(2)]));
    await renderWith(<Activity route={{ params }} />, fakeApi({ transactions }));
    await screen.findByTestId("triage-row");
    await fireEvent.press(screen.getByRole("button", { name: tab }));
    expect(await screen.findByText("Покупка 2")).toBeTruthy();
    expect(transactions).toHaveBeenLastCalledWith({ cursor: undefined, ...asked });
    expect(screen.queryByTestId("triage-row")).toBeNull();
  });

  it("no line with another category, or with nothing to sort", async () => {
    const other = await renderWith(<Activity route={{ params: { ...params, category: "cafe" } }} />, fakeApi({ transactions: jest.fn(async () => answer([one(1)])) }));
    await screen.findByText("Покупка 1");
    expect(screen.queryByTestId("triage-row")).toBeNull();
    await other.unmount();
    await renderWith(<Activity route={{ params }} />, fakeApi({ transactions: jest.fn(async () => answer([])) }));
    await screen.findByText("Ничего не нашлось.");
    expect(screen.queryByTestId("triage-row")).toBeNull();
  });

  it("tapped while the list is being asked for again, it opens on what the server has now", async () => {
    let rows = [one(1), one(2)];
    let hold: Promise<void> | null = null;
    const transactions = jest.fn(async () => {
      await hold;
      return answer(rows);
    });
    const { client } = await renderWith(<Activity route={{ params }} />, fakeApi({ transactions }));
    await screen.findByRole("button", { name: "Разобрать 2 операции" });
    let release: () => void = () => undefined;
    hold = new Promise((r) => (release = r));
    rows = [one(2)];
    await act(async () => void client.invalidateQueries({ queryKey: ["transactions"] }));
    await passTime(1);
    await fireEvent.press(screen.getByRole("button", { name: "Разобрать 2 операции" }));
    expect(screen.queryByTestId("triage-operation")).toBeNull();
    await act(async () => release());
    expect(await screen.findByText("Разбор · 1 из 1")).toBeTruthy();
    expect(within(screen.getByTestId("triage-operation")).getByText("Покупка 2")).toBeTruthy();
  });

  it("the rest of the list not loading is said above it with «Повторить»", async () => {
    let broken = true;
    const transactions = jest.fn(async ({ cursor }: { cursor?: string }) => {
      if (cursor === undefined) return answer([one(1)], "next");
      if (broken) throw new NetworkError();
      return answer([one(2)]);
    });
    await renderWith(<Activity route={{ params }} />, fakeApi({ transactions }));
    expect(await screen.findByText("Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
    expect(screen.queryByTestId("triage-row")).toBeNull();
    broken = false;
    await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("button", { name: "Разобрать 2 операции" })).toBeTruthy();
  });

  it("the months behind the frequent categories are asked for only when a row has none", async () => {
    const plain = fakeApi();
    const first = await renderWith(<Activity />, plain);
    await screen.findByText("Кофейня");
    expect(plain.insights).not.toHaveBeenCalled();
    await first.unmount();
    const api = fakeApi({ transactions: page([one(1)]) });
    await renderWith(<Activity />, api);
    await waitFor(() => expect(api.insights).toHaveBeenCalledTimes(2));
    expect(api.insights).toHaveBeenCalledWith(undefined);
    expect(api.insights).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/));
  });
});

describe("Activity with «Скрыть суммы» (Н5)", () => {
  it("writes every amount as dots: the rows, their own currencies and the day totals", async () => {
    const items = [
      txFixture({ id: 1, description: "Кофейня", amount: -8500, amountUah: -8500 }),
      txFixture({ id: 2, description: "APPLE.COM", amount: -1000, amountUah: -41250, currency: "USD", category: "subscriptions", fxRate: 41.25 }),
      txFixture({ id: 3, description: "Возврат", amount: 500, amountUah: null, currency: "EUR", type: "income", category: "income" }),
    ];
    const store = memoryStore({ [HIDE_AMOUNTS_KEY]: "1" });
    await renderWith(<PrivacyProvider store={store}><Activity /></PrivacyProvider>, fakeApi({ transactions: page(items, null, { "2026-11-02": -49_750 }) }));
    expect(await screen.findByText("Кофейня")).toBeTruthy();
    expect(screen.getByText(/2 ноя/)).toBeTruthy();
    expect(screen.getAllByText("•••\u00A0₴").length).toBeGreaterThan(2);
    expect(screen.getByText("•••\u00A0€")).toBeTruthy();
    expect(amountsWithDigits()).toEqual([]);
  });
});
