import type { ReactElement } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { BinanceSheet } from "./BinanceBalance";
import { CashSheet } from "./CashSheet";
import { CategoriesSheet } from "./CategoriesSheet";
import { GoalSheet, GoalsSheet } from "./GoalsSection";
import { IncomesSheet } from "./IncomesSheet";
import { InstallmentsSheet } from "./InstallmentsSheet";
import { LoansSheet } from "./LoansSheet";
import { PaymentsSheet } from "./PaymentsSheet";
import { RulesSheet } from "./RulesSheet";
import { TaxSheet } from "./TaxPayments";
import { type Api, NetworkError } from "../api/client";
import { Settings } from "../screens/Settings";
import { balanceFixture, fakeApi, goalFixture, loanFixture, loanHistoryFixture, makeClient, renderWith, settingsFixture, taxFixture } from "../testing";

const noop = () => undefined;
const CHECK = " Проверьте связь и попробуйте ещё раз.";
const rent = { id: 3, kind: "obligation", name: "Квартира", amount: 100_000, currency: "UAH", day_of_month: 26, active: true };
const rule = { id: 4, matchKind: "merchant", title: "Сільпо", direction: "out", type: "spend", category: null, label: null, count: 1 };

type Place = { place: string; ui: ReactElement; asks: keyof Api; answer: unknown; error: string; shows: string | RegExp };

/** Every place of task ЯВ8, and «Займы», which had a button of its own: what it asks the server for, what it says when that fails, what it shows when it comes. */
const PLACES: Place[] = [
  { place: "Настройки", ui: <Settings onClose={noop} />, asks: "settings", answer: settingsFixture(), error: "Не получилось загрузить настройки.", shows: "Сколько тратить в месяц" },
  { place: "Мои правила", ui: <RulesSheet onClose={noop} />, asks: "rules", answer: [rule], error: "Не получилось загрузить правила.", shows: "Сільпо" },
  { place: "Наличные", ui: <CashSheet onClose={noop} />, asks: "cash", answer: { started: true, start: "2026-11-01", balance: 50_000 }, error: `Не получилось загрузить.${CHECK}`, shows: /^Наличных записано 500 ₴/ },
  { place: "Налоги", ui: <TaxSheet onClose={noop} />, asks: "payments", answer: [taxFixture()], error: "Не получилось загрузить платежи.", shows: "Налог за 3 кв." },
  { place: "Платежи", ui: <PaymentsSheet onClose={noop} />, asks: "recurring", answer: [rent], error: "Не получилось загрузить платежи.", shows: "Квартира" },
  { place: "Баланс Binance", ui: <BinanceSheet onClose={noop} />, asks: "manualBalances", answer: [balanceFixture()], error: "Не получилось загрузить баланс.", shows: /2 700/ },
  {
    place: "Доходы",
    ui: <IncomesSheet onClose={noop} />,
    asks: "expectedIncomes",
    answer: [{ id: 1, source: "usdc", amount: 270_000, currency: "USD", window_start_day: 15, window_end_day: 15, name: "Работа" }],
    error: "Не получилось загрузить доходы.",
    shows: "Работа",
  },
  {
    place: "Рассрочки",
    ui: <InstallmentsSheet onClose={noop} />,
    asks: "payments",
    answer: [taxFixture({ kind: "installment", name: "Телефон" })],
    error: "Не получилось загрузить рассрочки.",
    shows: "Телефон",
  },
  { place: "Цели", ui: <GoalsSheet onClose={noop} />, asks: "goals", answer: [goalFixture({ name: "Подушка" })], error: "Не получилось загрузить цели.", shows: "Подушка" },
  // A goal's own sheet carries the goal's name twice, as the title and as the row: the row's detail is there once.
  { place: "Цель", ui: <GoalSheet goalId={goalFixture().id} onClose={noop} />, asks: "goals", answer: [goalFixture()], error: "Не получилось загрузить цель.", shows: / из / },
  {
    place: "Категории",
    ui: <CategoriesSheet onClose={noop} />,
    asks: "categories",
    answer: [{ key: "c_cat", name: "Кот", icon: "paw", system: false }],
    error: `Не получилось загрузить категории.${CHECK}`,
    shows: "Кот",
  },
  { place: "Займы", ui: <LoansSheet onClose={noop} />, asks: "loanHistory", answer: loanHistoryFixture({ open: [loanFixture()] }), error: "Не получилось загрузить займы.", shows: "Друг" },
];

/** These say that the load failed over the data they already have, too; the others only without any. */
const OVER_DATA = PLACES.filter((p) => ["Мои правила", "Наличные", "Налоги", "Платежи", "Баланс Binance"].includes(p.place));

const fail = async (): Promise<unknown> => {
  throw new NetworkError();
};
const retryButton = () => screen.getByRole("button", { name: "Повторить" });

/** A request that stays on its way until the test answers it. */
function held() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("«Повторить» where a load can fail (ЯВ8)", () => {
  it.each(PLACES)("$place: the error, «Повторить», then the data", async ({ ui, asks, answer, error, shows }) => {
    const ask = jest.fn(fail);
    await renderWith(ui, fakeApi({ [asks]: ask }));
    expect(await screen.findByText(error)).toBeTruthy();
    expect(screen.queryByText(shows)).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);

    // On its way: the words and the button stay where they are, and a second press asks for nothing more.
    const again = held();
    ask.mockImplementation(() => again.promise);
    await fireEvent.press(retryButton());
    await waitFor(() => expect(retryButton()).toBeDisabled());
    expect(screen.getByText(error)).toBeTruthy();
    await fireEvent.press(retryButton());
    expect(ask).toHaveBeenCalledTimes(2);

    await act(async () => again.resolve(answer));
    expect(await screen.findByText(shows)).toBeTruthy();
    expect(screen.queryByText(error)).toBeNull();
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it.each(OVER_DATA)("$place: a failed refresh keeps the data on the screen, and «Повторить» clears the error", async ({ ui, asks, answer, error, shows }) => {
    const ask = jest.fn(async () => answer);
    const client = makeClient();
    await renderWith(ui, fakeApi({ [asks]: ask }), client);
    await screen.findByText(shows);
    ask.mockImplementation(fail);
    await act(() => client.refetchQueries());
    expect(await screen.findByText(error)).toBeTruthy();
    expect(screen.getByText(shows)).toBeTruthy();

    ask.mockImplementation(async () => answer);
    await fireEvent.press(retryButton());
    await waitFor(() => expect(screen.queryByText(error)).toBeNull());
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
    expect(screen.getByText(shows)).toBeTruthy();
  });

  it("can be pressed again when the retry fails too", async () => {
    const ask = jest.fn(fail);
    await renderWith(<RulesSheet onClose={noop} />, fakeApi({ rules: ask as never }));
    await screen.findByText("Не получилось загрузить правила.");
    const again = held();
    ask.mockImplementation(() => again.promise);
    await fireEvent.press(retryButton());
    await waitFor(() => expect(retryButton()).toBeDisabled());
    expect(retryButton()).toBeBusy();
    await act(async () => again.reject(new NetworkError()));
    await waitFor(() => expect(retryButton()).toBeEnabled());
    expect(screen.getByText("Не получилось загрузить правила.")).toBeTruthy();
    ask.mockImplementation(async () => [rule]);
    await fireEvent.press(retryButton());
    expect(await screen.findByText("Сільпо")).toBeTruthy();
  });

  it("a sheet opened again after an error starts clean, not with the old error", async () => {
    const client = makeClient();
    const first = await renderWith(<RulesSheet onClose={noop} />, fakeApi({ rules: jest.fn(fail) as never }), client);
    await screen.findByText("Не получилось загрузить правила.");
    await first.unmount();
    const again = held();
    const reopened = jest.fn(() => again.promise);
    await renderWith(<RulesSheet onClose={noop} />, fakeApi({ rules: reopened as never }), client);
    await waitFor(() => expect(reopened).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Не получилось загрузить правила.")).toBeNull();
    await act(async () => again.resolve([rule]));
    expect(await screen.findByText("Сільпо")).toBeTruthy();
  });

  it("«Платежи» asks again only for the list that failed, and for both when both did", async () => {
    const once = taxFixture({ kind: "obligation", name: "Страховка" });
    const payments = jest.fn(fail);
    const recurring = jest.fn(async (): Promise<unknown> => [rent]);
    const client = makeClient();
    await renderWith(<PaymentsSheet onClose={noop} />, fakeApi({ payments: payments as never, recurring: recurring as never }), client);
    expect(await screen.findByText("Не получилось загрузить платежи.")).toBeTruthy();
    expect(await screen.findByText("Квартира")).toBeTruthy();
    payments.mockImplementation(async () => [once]);
    await fireEvent.press(retryButton());
    expect(await screen.findByText("Страховка")).toBeTruthy();
    expect(payments).toHaveBeenCalledTimes(2);
    expect(recurring).toHaveBeenCalledTimes(1);

    payments.mockImplementation(fail);
    recurring.mockImplementation(fail);
    await act(() => client.refetchQueries());
    await screen.findByText("Не получилось загрузить платежи.");
    payments.mockImplementation(async () => [once]);
    recurring.mockImplementation(async () => [rent]);
    await fireEvent.press(retryButton());
    await waitFor(() => expect(screen.queryByText("Не получилось загрузить платежи.")).toBeNull());
    expect(payments).toHaveBeenCalledTimes(4);
    expect(recurring).toHaveBeenCalledTimes(3);
  });

  it("«Настройки» asks again for the settings only, not for the nightly check", async () => {
    const settings = jest.fn(fail);
    const api = fakeApi({ settings: settings as never });
    await renderWith(<Settings onClose={noop} />, api);
    await screen.findByText("Не получилось загрузить настройки.");
    settings.mockImplementation(async () => settingsFixture());
    await fireEvent.press(retryButton());
    expect(await screen.findByText("Сколько тратить в месяц")).toBeTruthy();
    expect(api.ledgerCheck).toHaveBeenCalledTimes(1);
    expect(api.today).toHaveBeenCalledTimes(1);
  });

  it("is a quiet line at least 44 points tall, without a fill to compete with the sheet's main button", async () => {
    await renderWith(<PaymentsSheet onClose={noop} />, fakeApi({ payments: jest.fn(fail) as never }));
    await screen.findByText("Не получилось загрузить платежи.");
    const button = StyleSheet.flatten(retryButton().props.style);
    expect(button.minHeight).toBeGreaterThanOrEqual(44);
    expect(button.backgroundColor).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByText("Повторить").props.style).color).toBe(tokens.color.fg.default);
  });
});
