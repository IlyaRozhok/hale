import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Alert } from "react-native";
import * as Haptics from "expo-haptics";
import { AddSheet } from "./AddSheet";
import { balanceFixture, fakeApi, renderWith, todayFixture, txFixture } from "../testing";
import { kyivDate } from "../format";

const noop = () => undefined;
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const started = () => ({ cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 250_000 })) });
const notStarted = () => ({ cash: jest.fn(async () => ({ started: false, start: null, balance: 0 })) });
/** The person keeps USDC on Binance (a balance kept by hand named so): only then is an exchange of USDC offered (Н6). */
const withBinance = () => ({ manualBalances: jest.fn(async () => [balanceFixture()]) });
const rent = { id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-12-06", kind: "obligation", currency: "UAH" };
const internet = { id: "2", name: "Интернет", amount: 30_000, dueOn: "2026-12-10", kind: "obligation", currency: "UAH" };
const withUpcoming = (upcoming: (typeof rent)[]) => ({ today: jest.fn(async () => todayFixture({ date: "2026-11-22", upcoming })) });
/** Presses a button of the last native question asked. */
const answer = (alert: jest.SpyInstance, label: string) =>
  act(async () => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((b) => b.text === label)!.onPress?.());

describe("AddSheet: one window for everything entered by hand (Д5)", () => {
  it("is a short menu of four actions, each with one quiet line", async () => {
    await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), ...withUpcoming([rent, internet]) }));
    expect(await screen.findByText("Добавить")).toBeTruthy();
    // The nearest unpaid payment is the hint, once «Сегодня» has come.
    expect(await screen.findByText("Квартплата · 6 дек")).toBeTruthy();
    for (const name of ["Трата", "Поступление", "Отметить оплату", "Перевод между своими счетами"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.getByText("доход или вернули долг")).toBeTruthy();
    // The subtitle names the kind as it is now called, «На свой счёт» (Я5); without Binance it says nothing of USDC (Н6).
    expect(await screen.findByText("на свой счёт · не тратит лимит")).toBeTruthy();
    expect(screen.queryByText(/USDC/)).toBeNull();
    expect(screen.queryByText(/отдал/i)).toBeNull();
    // No form yet: the action comes first.
    expect(screen.queryByLabelText("Сумма")).toBeNull();
  });

  describe("USDC only for those who keep it (Н6)", () => {
    it("with a Binance balance the transfer's line names the exchange of USDC", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), ...withBinance() }));
      expect(await screen.findByText("на свой счёт или обмен USDC · не тратит лимит")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Перевод между своими счетами" }).props.accessibilityHint).toBe("на свой счёт или обмен USDC · не тратит лимит");
    });

    it("without one, nothing in «+» speaks of USDC, aloud either", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), manualBalances: jest.fn(async () => [balanceFixture({ name: "Монобанка", currency: "UAH" })]) }));
      expect(await screen.findByText("на свой счёт · не тратит лимит")).toBeTruthy();
      expect(screen.queryByText(/USDC/)).toBeNull();
      expect(screen.getByRole("button", { name: "Перевод между своими счетами" }).props.accessibilityHint).toBe("на свой счёт · не тратит лимит");
    });

    it("while the balances load USDC is not named; it is once they say Binance", async () => {
      let answer: (b: ReturnType<typeof balanceFixture>[]) => void = () => undefined;
      const api = fakeApi({ ...started(), manualBalances: jest.fn(() => new Promise((r) => (answer = r))) });
      await renderWith(<AddSheet onClose={noop} />, api);
      expect(await screen.findByText("на свой счёт · не тратит лимит")).toBeTruthy();
      await act(async () => answer([balanceFixture()]));
      expect(await screen.findByText("на свой счёт или обмен USDC · не тратит лимит")).toBeTruthy();
    });

    it("a failed load of the balances names no USDC either", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), manualBalances: jest.fn(async () => Promise.reject(new Error("offline"))) }));
      expect(await screen.findByText("на свой счёт · не тратит лимит")).toBeTruthy();
      await waitFor(() => expect(screen.queryByText(/USDC/)).toBeNull());
    });

    it("without Binance the transfer is only «На свой счёт»: no exchange, nothing to switch", async () => {
      const api = fakeApi(started());
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Перевод между своими счетами");
      expect(await screen.findByLabelText("Сумма")).toBeTruthy();
      expect(screen.queryByText(/USDC/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Обмен USDC" })).toBeNull();
      expect(screen.queryByTestId("cash-kind")).toBeNull();
      await fireEvent.changeText(screen.getByLabelText("Сумма"), "500");
      await press("Сохранить");
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "own_out", amount: 50_000, date: kyivDate() }));
    });
  });

  it("has no «Отметить оплату» when nothing is due", async () => {
    await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), ...withUpcoming([]) }));
    expect(await screen.findByRole("button", { name: "Трата" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Перевод между своими счетами" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Отметить оплату" })).toBeNull();
  });

  describe("«Трата»", () => {
    it("is spent from cash: amount, category, save", async () => {
      const api = fakeApi(started());
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Трата");
      expect(await screen.findByLabelText("Сумма")).toBeTruthy();
      // Cash is the only source, so there is no choice of it (Я7).
      expect(screen.queryByText("С чего")).toBeNull();
      expect(screen.queryByRole("radio", { name: "Наличные" })).toBeNull();
      expect(screen.queryByText("Сколько наличных сейчас?")).toBeNull();
      // The cash sheet's other kinds live elsewhere now.
      expect(screen.queryByRole("button", { name: "Поступление" })).toBeNull();
      expect(screen.getByText("Тратит лимит дня.")).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Сумма"), "240");
      await press("Кафе и рестораны");
      await press("Сохранить");
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 24_000, category: "cafe", date: kyivDate() }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      // A save answers with one light tap (Н6).
      expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
    });

    it("shows each category with its icon, as the operation's card does, and the chosen one says so (Я7)", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi(started()));
      await press("Трата");
      const cafe = await screen.findByRole("button", { name: "Кафе и рестораны" });
      expect(within(cafe).getByTestId("icon-coffee")).toBeTruthy();
      expect(within(screen.getByRole("button", { name: "Продукты" })).getByTestId("icon-cart")).toBeTruthy();
      expect(cafe.props.accessibilityState.selected).toBe(false);
      await fireEvent.press(cafe);
      expect(screen.getByRole("button", { name: "Кафе и рестораны" }).props.accessibilityState.selected).toBe(true);
    });

    it("the first time, asks once how much cash there is after this purchase: the wallet starts with it plus the purchase", async () => {
      const api = fakeApi(notStarted());
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Трата");
      expect(await screen.findByText("Сколько наличных сейчас?")).toBeTruthy();
      expect(screen.getByText("Уже без этой траты. Спросим один раз.")).toBeTruthy();
      expect(screen.getByText("С сегодняшнего дня снятие в банкомате не тратит лимит: его тратят покупки за наличные.")).toBeTruthy();
      // The wallet starts today, so the purchase is today's.
      expect(screen.queryByRole("button", { name: /^Дата:/ })).toBeNull();
      await fireEvent.changeText(screen.getByLabelText("Сколько наличных осталось?"), "3260");
      await fireEvent.changeText(screen.getByLabelText("Сумма"), "240");
      await press("Кафе и рестораны");
      await press("Сохранить");
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 24_000, category: "cafe", date: kyivDate() }));
      // 3,260 after the purchase: started at 3,500, minus the 240 spent, the wallet ends at the answer.
      expect(api.startCash).toHaveBeenCalledWith({ amount: 350_000 });
      expect(api.startCash.mock.invocationCallOrder[0]).toBeLessThan(api.addCashOperation.mock.invocationCallOrder[0]!);
    });

    it("a start refused because the wallet is already started reads the wallet again, and a second try only saves", async () => {
      const api = fakeApi(notStarted());
      api.startCash.mockImplementationOnce(async () => {
        api.cash.mockResolvedValue({ started: true, start: kyivDate(), balance: 100_000 });
        throw new Error("409");
      });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Трата");
      await fireEvent.changeText(await screen.findByLabelText("Сколько наличных осталось?"), "3260");
      await fireEvent.changeText(screen.getByLabelText("Сумма"), "240");
      await press("Кафе и рестораны");
      await press("Сохранить");
      expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
      await waitFor(() => expect(screen.queryByText("Сколько наличных сейчас?")).toBeNull());
      await press("Сохранить");
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 24_000, category: "cafe", date: kyivDate() }));
      expect(api.startCash).toHaveBeenCalledTimes(1);
    });

    for (const action of ["Поступление", "Перевод между своими счетами"]) {
      it(`«${action}» without a wallet starts it as a step of its own, never with the operation`, async () => {
        const api = fakeApi(notStarted());
        await renderWith(<AddSheet onClose={noop} />, api);
        await press(action);
        expect(await screen.findByText(/Сколько наличных сейчас/)).toBeTruthy();
        expect(screen.queryByText("Уже без этой траты. Спросим один раз.")).toBeNull();
        expect(screen.queryByLabelText("Сколько наличных осталось?")).toBeNull();
        expect(screen.queryByLabelText("Сумма")).toBeNull();
        await fireEvent.changeText(screen.getByLabelText("Наличных сейчас"), "5000");
        api.cash.mockResolvedValue({ started: true, start: kyivDate(), balance: 500_000 });
        await press("Начать учёт");
        await waitFor(() => expect(api.startCash).toHaveBeenCalledWith({ amount: 500_000 }));
        expect(await screen.findByLabelText("Сумма")).toBeTruthy();
        expect(api.addCashOperation).not.toHaveBeenCalled();
      });
    }

    it("the first time, needs the cash in the pocket too, 0 allowed", async () => {
      const api = fakeApi(notStarted());
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Трата");
      await fireEvent.changeText(await screen.findByLabelText("Сумма"), "240");
      await press("Кафе и рестораны");
      await press("Сохранить");
      expect(await screen.findByText("Введите, сколько наличных осталось, можно 0.")).toBeTruthy();
      expect(api.startCash).not.toHaveBeenCalled();
      expect(api.addCashOperation).not.toHaveBeenCalled();
    });

    it("keeps the wallet started when the purchase fails, so a second try only saves it", async () => {
      const api = fakeApi(notStarted());
      api.addCashOperation.mockRejectedValueOnce(new Error("offline"));
      api.startCash.mockImplementation(async () => {
        api.cash.mockResolvedValue({ started: true, start: kyivDate(), balance: 350_000 });
        return { started: true, start: kyivDate(), balance: 350_000 };
      });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Трата");
      await fireEvent.changeText(await screen.findByLabelText("Сколько наличных осталось?"), "3260");
      await fireEvent.changeText(screen.getByLabelText("Сумма"), "240");
      await press("Кафе и рестораны");
      await press("Сохранить");
      expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
      await waitFor(() => expect(screen.queryByText("Сколько наличных сейчас?")).toBeNull());
      await press("Сохранить");
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledTimes(2));
      expect(api.startCash).toHaveBeenCalledTimes(1);
    });
  });

  it("«Поступление»: cash in, no category, with a note", async () => {
    const api = fakeApi(started());
    await renderWith(<AddSheet onClose={noop} />, api);
    await press("Поступление");
    expect(await screen.findByText("Наличных больше, не тратит лимит.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Кафе и рестораны" })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Сумма"), "1000");
    await fireEvent.changeText(screen.getByLabelText("Заметка"), "Вернули долг");
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "received", amount: 100_000, date: kyivDate(), note: "Вернули долг" }));
  });

  it("«Перевод между своими счетами» holds «На свой счёт» and «Обмен USDC» for a person with Binance", async () => {
    const api = fakeApi({ ...started(), ...withBinance() });
    await renderWith(<AddSheet onClose={noop} />, api);
    await press("Перевод между своими счетами");
    expect(await screen.findByRole("button", { name: "На свой счёт" })).toBeTruthy();
    // Task Я5: its own hint, which also covers buying USDC for cash.
    expect(screen.getByText("Наличные на карту или на Binance. Наличных меньше, не тратит лимит.")).toBeTruthy();
    expect(screen.queryByText(/Например, купил USDC/)).toBeNull();
    expect(screen.getByRole("button", { name: "Обмен USDC" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Трата" })).toBeNull();
    // The two kinds are the native switch, «На свой счёт» first and chosen.
    const kinds = within(screen.getByTestId("cash-kind")).getAllByRole("button");
    expect(kinds.map((k) => k.props.accessibilityLabel as string)).toEqual(["На свой счёт", "Обмен USDC"]);
    expect(kinds[0]!.props.accessibilityState.selected).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Сумма"), "500");
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "own_out", amount: 50_000, date: kyivDate() }));
  });

  describe("«Отметить оплату»", () => {
    it("with one payment due, opens its «Оплачено» window", async () => {
      const api = fakeApi({ ...started(), ...withUpcoming([rent]) });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Отметить оплату");
      expect(await screen.findByText("Квартплата")).toBeTruthy();
      await press("Оплачено");
      await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(1));
    });

    it("with several, lets you pick one, nearest first", async () => {
      const api = fakeApi({ ...started(), ...withUpcoming([rent, internet]) });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Отметить оплату");
      const rows = await screen.findAllByRole("button", { name: /Квартплата|Интернет/ });
      expect(rows.map((r) => r.props.accessibilityLabel)).toEqual(["Квартплата, 6 дек, 17\u00A0000\u00A0₴", "Интернет, 10 дек, 300\u00A0₴"]);
      await press(/^Интернет/);
      await press("Оплачено");
      await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(2));
    });
  });

  describe("a step back (ЯВ14)", () => {
    const backToMenu = async () => {
      await press("Назад");
      expect(await screen.findByText("Добавить")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Трата" })).toBeTruthy();
      expect(screen.queryByLabelText("Сумма")).toBeNull();
    };

    it("the menu itself has no «Назад»", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi(started()));
      expect(await screen.findByRole("button", { name: "Трата" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
    });

    for (const action of ["Трата", "Поступление", "Перевод между своими счетами"]) {
      it(`from the form of «${action}» goes back to the menu, without closing or saving`, async () => {
        const api = fakeApi(started());
        const onClose = jest.fn();
        await renderWith(<AddSheet onClose={onClose} />, api);
        await press(action);
        await fireEvent.changeText(await screen.findByLabelText("Сумма"), "240");
        // What was typed is dropped only after the question (ЯВ15).
        const alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
        await press("Назад");
        await answer(alert, "Закрыть");
        alert.mockRestore();
        expect(await screen.findByText("Добавить")).toBeTruthy();
        expect(screen.queryByLabelText("Сумма")).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        expect(api.addCashOperation).not.toHaveBeenCalled();
        // The way forward is open again.
        await press("Поступление");
        expect(await screen.findByText("Наличных больше, не тратит лимит.")).toBeTruthy();
      });
    }

    it("from the start of the wallet goes back to the menu too", async () => {
      const api = fakeApi(notStarted());
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Поступление");
      expect(await screen.findByText(/Сколько наличных сейчас/)).toBeTruthy();
      await backToMenu();
      expect(api.startCash).not.toHaveBeenCalled();
    });

    it("from the list of payments goes back to the menu", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi({ ...started(), ...withUpcoming([rent, internet]) }));
      await press("Отметить оплату");
      expect(await screen.findByRole("button", { name: /^Интернет/ })).toBeTruthy();
      await backToMenu();
    });

    it("from «Оплачено» goes back to the list of payments when there were several", async () => {
      const api = fakeApi({ ...started(), ...withUpcoming([rent, internet]) });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Отметить оплату");
      await press(/^Интернет/);
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      await press("Назад");
      expect(await screen.findByRole("button", { name: /^Квартплата/ })).toBeTruthy();
      expect(screen.getByRole("button", { name: /^Интернет/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Оплачено" })).toBeNull();
      expect(api.markPaid).not.toHaveBeenCalled();
      // And from the list, one more step reaches the menu.
      await backToMenu();
    });

    it("from «Оплачено» goes back to the menu when the one payment due opened it straight away", async () => {
      const api = fakeApi({ ...started(), ...withUpcoming([rent]) });
      await renderWith(<AddSheet onClose={noop} />, api);
      await press("Отметить оплату");
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      await backToMenu();
      expect(api.markPaid).not.toHaveBeenCalled();
    });
  });

  describe("while saving, «Назад» and «Закрыть» wait for the answer (ЯВ24)", () => {
    /** The server's answer, held until the test gives it: a mock that answers at once never shows the saving. */
    const held = <T,>() => {
      let answer!: (value: T) => void;
      let fail!: (error: Error) => void;
      const promise = new Promise<T>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      });
      return { promise, answer, fail };
    };
    // Closing slides out for 200 ms before it calls onClose: wait past it before saying it did not close.
    const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));
    // The saving is on screen a moment after the request is sent: wait for it, then try both ways out.
    const tryToLeave = async () => {
      await waitFor(() => expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: true }));
      expect(screen.getByRole("button", { name: "Назад" }).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole("button", { name: "Назад" }));
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await outlast();
    };
    const fill = async (action: string) => {
      await fireEvent.changeText(await screen.findByLabelText("Сумма"), "240");
      if (action === "Трата") await press("Кафе и рестораны");
    };

    for (const action of ["Трата", "Поступление", "Перевод между своими счетами"]) {
      it(`«${action}»: the form stays until the operation is saved, then closes`, async () => {
        const api = fakeApi(started());
        const saving = held<ReturnType<typeof txFixture>>();
        api.addCashOperation.mockReturnValueOnce(saving.promise);
        const onClose = jest.fn();
        await renderWith(<AddSheet onClose={onClose} />, api);
        await press(action);
        await fill(action);
        await press("Сохранить");
        await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledTimes(1));
        await tryToLeave();
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Сумма")).toBeTruthy();
        expect(screen.queryByText("Добавить")).toBeNull();
        await act(async () => saving.answer(txFixture({ manual: true, accountKind: "cash" })));
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      });
    }

    it("after a failed save the form says so and «Назад» works again", async () => {
      const api = fakeApi(started());
      const saving = held<ReturnType<typeof txFixture>>();
      api.addCashOperation.mockReturnValueOnce(saving.promise);
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Поступление");
      await fill("Поступление");
      await press("Сохранить");
      await tryToLeave();
      expect(screen.getByLabelText("Сумма")).toBeTruthy();
      await act(async () => saving.fail(new Error("offline")));
      expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      // The form still holds the unsaved amount, so «Назад» asks first (ЯВ15).
      const alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
      await press("Назад");
      await answer(alert, "Закрыть");
      alert.mockRestore();
      expect(await screen.findByRole("button", { name: "Трата" })).toBeTruthy();
    });

    it("the first purchase waits through both steps, the start of the wallet and the purchase", async () => {
      const api = fakeApi(notStarted());
      const starting = held<{ started: boolean; start: string; balance: number }>();
      const saving = held<ReturnType<typeof txFixture>>();
      api.startCash.mockReturnValueOnce(starting.promise);
      api.addCashOperation.mockReturnValueOnce(saving.promise);
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Трата");
      await fireEvent.changeText(await screen.findByLabelText("Сколько наличных осталось?"), "3260");
      await fill("Трата");
      await press("Сохранить");
      await waitFor(() => expect(api.startCash).toHaveBeenCalledTimes(1));
      await tryToLeave();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => starting.answer({ started: true, start: kyivDate(), balance: 350_000 }));
      await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledTimes(1));
      await tryToLeave();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Сумма")).toBeTruthy();
      await act(async () => saving.answer(txFixture({ manual: true, accountKind: "cash" })));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it("starting the wallet inside «+» holds the sheet until the answer, then the form opens and «Назад» works", async () => {
      const api = fakeApi(notStarted());
      const starting = held<{ started: boolean; start: string; balance: number }>();
      api.startCash.mockReturnValueOnce(starting.promise);
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Поступление");
      await fireEvent.changeText(await screen.findByLabelText("Наличных сейчас"), "5000");
      await press("Начать учёт");
      await waitFor(() => expect(api.startCash).toHaveBeenCalledTimes(1));
      await tryToLeave();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Наличных сейчас")).toBeTruthy();
      api.cash.mockResolvedValue({ started: true, start: kyivDate(), balance: 500_000 });
      await act(async () => starting.answer({ started: true, start: kyivDate(), balance: 500_000 }));
      expect(await screen.findByLabelText("Сумма")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Назад" }).props.accessibilityState).toMatchObject({ disabled: false });
      await press("Назад");
      expect(await screen.findByRole("button", { name: "Трата" })).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("«Оплачено» from «+» stays until the payment is marked, then closes", async () => {
      const api = fakeApi({ ...started(), ...withUpcoming([rent]) });
      const marking = held<undefined>();
      api.markPaid.mockReturnValueOnce(marking.promise);
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Отметить оплату");
      await press("Оплачено");
      await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(1));
      await tryToLeave();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Оплачено" })).toBeTruthy();
      await act(async () => marking.answer(undefined));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
  });

  describe("a started form is not lost silently (ЯВ15)", () => {
    let alert: jest.SpyInstance;
    beforeEach(() => {
      alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
    });
    afterEach(() => alert.mockRestore());
    const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));

    it("an untouched «Трата» closes at once, as before", async () => {
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, fakeApi(started()));
      await press("Трата");
      await screen.findByLabelText("Сумма");
      await press("Закрыть");
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(alert).not.toHaveBeenCalled();
    });

    it("a «Трата» with an amount asks before «Закрыть»; «Остаться» keeps the amount, «Закрыть» drops it", async () => {
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, fakeApi(started()));
      await press("Трата");
      await fireEvent.changeText(await screen.findByLabelText("Сумма"), "240");
      await press("Закрыть");
      expect(alert).toHaveBeenCalledWith("Закрыть без сохранения?", undefined, expect.any(Array));
      await answer(alert, "Остаться");
      await outlast();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Сумма").props.value).toBe("240");
      await fireEvent.press(screen.getByTestId("sheet-scrim"));
      expect(alert).toHaveBeenCalledTimes(2);
      await answer(alert, "Закрыть");
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it("a chosen category alone counts as started", async () => {
      await renderWith(<AddSheet onClose={noop} />, fakeApi(started()));
      await press("Трата");
      await press("Кафе и рестораны");
      await press("Закрыть");
      expect(alert).toHaveBeenCalledTimes(1);
    });

    it("a saved operation closes the sheet without asking", async () => {
      const api = fakeApi(started());
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, api);
      await press("Поступление");
      await fireEvent.changeText(await screen.findByLabelText("Сумма"), "240");
      await press("Сохранить");
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(alert).not.toHaveBeenCalled();
    });

    it("the start of the wallet, untouched, closes at once", async () => {
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, fakeApi(notStarted()));
      await press("Поступление");
      await screen.findByLabelText("Наличных сейчас");
      await press("Закрыть");
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(alert).not.toHaveBeenCalled();
    });

    it("the start of the wallet, once an amount is typed, asks before closing", async () => {
      const onClose = jest.fn();
      await renderWith(<AddSheet onClose={onClose} />, fakeApi(notStarted()));
      await press("Поступление");
      await fireEvent.changeText(await screen.findByLabelText("Наличных сейчас"), "5000");
      await press("Закрыть");
      expect(alert).toHaveBeenCalledTimes(1);
      await answer(alert, "Остаться");
      await outlast();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Наличных сейчас").props.value).toBe("5000");
    });
  });
});
