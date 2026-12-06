import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { TransactionDto, TransferExchangeDto } from "@hale/contracts";
import { ExchangeSheet } from "./ExchangeSheet";
import { ApiError } from "../api/client";
import { CALENDAR_KEY, CAPITAL_KEY, GOALS_KEY, MANUAL_BALANCES_KEY, TODAY_KEY, TRANSACTIONS_KEY } from "../api/queries";
import { balanceFixture, fakeApi, makeClient, renderWith, txFixture } from "../testing";

const noop = () => undefined;
const transfer = txFixture({
  id: 5,
  description: "Перевод на карту",
  counterName: "Олег К.",
  amount: -400_000,
  amountUah: -400_000,
  type: "person_transfer",
  category: "transfer",
  needsLabel: true,
  exchangeTo: null,
});
const SOLANA = balanceFixture({ id: 9, name: "Solana", amount: 50_000, currency: "USD", counts_as_own: false });
const USDC = balanceFixture({ id: 10, name: "USDC", amount: 0, currency: "USD", counts_as_own: false });
const DEPOSIT = balanceFixture({ id: 11, name: "Депозит", amount: 0, currency: "UAH", counts_as_own: false });
const balances = (...list: (typeof SOLANA)[]) => jest.fn(async () => list);
const wallet = jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 0 }));
const toSolana = (over: Partial<TransferExchangeDto> = {}): TransferExchangeDto => ({
  target: "manual", balanceId: 9, name: "Solana", received: 10_000, currency: "USD", counted: true, alreadyCounted: false, ...over,
});
const exchanged = (to: TransferExchangeDto): TransactionDto => ({ ...transfer, type: "own_transfer", category: "own", needsLabel: false, exchangeTo: to });
const target = (name: string) => screen.queryByRole("radio", { name });
const chosen = (name: string) => screen.getByRole("radio", { name }).props.accessibilityState.selected;
const done = () => screen.getByRole("button", { name: "Готово" });
const disabled = (button: { props: { accessibilityState?: { disabled?: boolean } } }) => button.props.accessibilityState?.disabled === true;
const MARK = "Уже учтено в остатке";
const FAILED = "Не удалось сохранить. Попробуйте ещё раз.";

describe("ExchangeSheet: a new exchange", () => {
  it("asks what came back for this one transfer: where to and how much", async () => {
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA, USDC), cash: wallet }));
    expect(await screen.findByText("Что получили взамен?")).toBeTruthy();
    expect(screen.getByText("Отдали 4 000 ₴ · Олег К.")).toBeTruthy();
    // The accounts and the wallet arrive apart: each is waited for.
    await waitFor(() => expect(target("Solana")).toBeTruthy());
    await waitFor(() => expect(target("Наличные")).toBeTruthy());
    expect(target("USDC")).toBeTruthy();
    expect(screen.getByText("Куда пришло")).toBeTruthy();
    // Nothing is chosen for the person, and nothing can be saved yet.
    for (const name of ["Наличные", "Solana", "USDC"]) expect(chosen(name)).toBe(false);
    expect(disabled(done())).toBe(true);
  });

  it("an account kept by hand: the amount is in its currency, and the request names the account without the mark", async () => {
    const row = exchanged(toSolana());
    const api = fakeApi({ manualBalances: balances(SOLANA, USDC), cash: wallet, setExchange: jest.fn(async () => row) });
    const onSaved = jest.fn();
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    expect(chosen("Solana")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    expect(screen.getByText("Счёт «Solana» вырастет на 100 $.")).toBeTruthy();
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000 }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(row));
  });

  it("cash: hryvnias with a decimal comma, no account and no mark offered", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "Наличные" }));
    expect(screen.queryByLabelText(MARK)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, ₴"), "1 500,50");
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "cash", received: 150_050 }));
  });

  it("«уже учтено»: a quiet switch for an account, off at first; on, the request carries the mark and the balance is said to stay", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    const mark = screen.getByLabelText(MARK);
    expect(mark.props.value).toBe(false);
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent(mark, "valueChange", true);
    expect(screen.getByText("Остаток счёта «Solana» не изменится.")).toBeTruthy();
    expect(screen.queryByText(/вырастет/)).toBeNull();
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true }));
  });

  it("the mark set for an account does not travel to cash", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent(screen.getByLabelText(MARK), "valueChange", true);
    await fireEvent.press(screen.getByRole("radio", { name: "Наличные" }));
    expect(screen.queryByLabelText(MARK)).toBeNull();
    expect(screen.queryByText(/не изменится/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, ₴"), "1500");
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "cash", received: 150_000 }));
  });

  it("an amount that is zero, below zero or not a number cannot be saved", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    const field = screen.getByLabelText("Сколько пришло, $");
    expect(field.props.keyboardType).toBe("decimal-pad");
    for (const text of ["", "0", "-5", "сто", "1,2,3"]) {
      await fireEvent.changeText(field, text);
      expect(disabled(done())).toBe(true);
    }
    await fireEvent.press(done());
    expect(api.setExchange).not.toHaveBeenCalled();
    await fireEvent.changeText(field, "99,5");
    expect(disabled(done())).toBe(false);
  });

  it("the amount typed stays when another account in another currency is chosen, under that currency's name", async () => {
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA, DEPOSIT), cash: wallet }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent.press(screen.getByRole("radio", { name: "Депозит" }));
    expect(screen.getByLabelText("Сколько пришло, ₴").props.value).toBe("100");
    expect(screen.getByText("Счёт «Депозит» вырастет на 100 ₴.")).toBeTruthy();
  });

  it("a wallet that is not started is not offered: the server would refuse cash", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA) });
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await waitFor(() => expect(target("Solana")).toBeTruthy());
    // The wallet has answered «not started» by now, not merely not answered yet.
    await waitFor(() => expect(api.cash).toHaveBeenCalled());
    await act(async () => void (await api.cash.mock.results[0]!.value));
    expect(target("Наличные")).toBeNull();
  });

  it("no accounts kept by hand yet: cash alone, and «Другой счёт» says where an account is added", async () => {
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, fakeApi({ cash: wallet }));
    await waitFor(() => expect(target("Наличные")).toBeTruthy());
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.queryByText(/Счёт можно добавить/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Другой счёт" }));
    expect(screen.getByText("Счёт можно добавить во «Впереди» — после этого он появится здесь.")).toBeTruthy();
  });

  it("neither a wallet nor an account: one calm line instead of an empty choice, and nothing to save", async () => {
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, fakeApi());
    expect(await screen.findByText("Пока некуда записать обмен. Добавьте счёт во «Впереди» или начните учёт наличных.")).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Другой счёт" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Готово" })).toBeNull();
  });

  it("a new exchange has nothing to undo", async () => {
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA), cash: wallet }));
    await waitFor(() => expect(target("Solana")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Отменить обмен" })).toBeNull();
  });
});

describe("ExchangeSheet: failures are calm", () => {
  const failing = (status: number) =>
    fakeApi({ manualBalances: balances(SOLANA), cash: wallet, setExchange: jest.fn(async () => Promise.reject(new ApiError(status))) });
  const save = async () => {
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent.press(done());
  };

  // 404: a server without the action; 400: one from before «уже учтено»; 409: the bank rewrote the row meanwhile;
  // 422: a transfer the server does not take an exchange for (between own accounts here).
  it.each([400, 404, 409, 422, 500])("a refusal with %i keeps the sheet open with the usual words, and what was typed", async (status) => {
    const onSaved = jest.fn();
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={onSaved} />, failing(status));
    await save();
    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Сколько пришло, $").props.value).toBe("100");
    expect(chosen("Solana")).toBe(true);
  });

  it("the words go away with the next try", async () => {
    const api = failing(409);
    await renderWith(<ExchangeSheet tx={transfer} onClose={noop} onSaved={noop} />, api);
    await save();
    await screen.findByText(FAILED);
    api.setExchange.mockImplementation(() => new Promise(() => undefined));
    await fireEvent.press(done());
    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
  });

  // Offline the accounts are unknown, not absent: «Пока некуда записать обмен…» would be untrue for an exchange that has one.
  it("accounts that failed to load: a kept exchange is not told there is nowhere to write it, and can still be undone", async () => {
    const api = fakeApi({ manualBalances: jest.fn(async () => Promise.reject(new ApiError(500))) });
    const client = makeClient();
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, api, client);
    // Both answers are in, the failure among them: the sheet is in its settled state, not still loading.
    await waitFor(() => expect(client.getQueryState(MANUAL_BALANCES_KEY)?.status).toBe("error"));
    await waitFor(() => expect(client.getQueryState(["cash"])?.status).toBe("success"));
    // React Query hands the result to the sheet on a timer; nothing drawn marks that moment, so it is waited out.
    await act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 50))));
    expect(screen.queryByText(/некуда записать/)).toBeNull();
    expect(screen.getByRole("button", { name: "Отменить обмен" })).toBeTruthy();
  });

  it("an undo that fails says the same", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet, undoExchange: jest.fn(async () => Promise.reject(new ApiError(409))) });
    const onSaved = jest.fn();
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Отменить обмен" }));
    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("ExchangeSheet: an exchange already made", () => {
  it("shows what is kept — the account, the amount, the mark — and sends nothing while nothing is changed", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA, USDC), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana({ received: 9_950, alreadyCounted: true }))} onClose={noop} onSaved={noop} />, api);
    await waitFor(() => expect(chosen("Solana")).toBe(true));
    expect(screen.getByLabelText("Сколько пришло, $").props.value).toBe("99,50");
    expect(screen.getByLabelText(MARK).props.value).toBe(true);
    expect(disabled(done())).toBe(true);
    await fireEvent.press(done());
    expect(api.setExchange).not.toHaveBeenCalled();
  });

  it("an exchange kept without the mark shows it off, and one from a server that does not say — off too", async () => {
    const first = await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA) }));
    expect((await screen.findByLabelText(MARK)).props.value).toBe(false);
    await first.unmount();
    const old = toSolana();
    delete old.alreadyCounted;
    await renderWith(<ExchangeSheet tx={exchanged(old)} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA) }));
    expect((await screen.findByLabelText(MARK)).props.value).toBe(false);
  });

  it("the mark turned on and back off is no change: nothing is sent", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, api);
    const mark = await screen.findByLabelText(MARK);
    await fireEvent(mark, "valueChange", true);
    expect(disabled(done())).toBe(false);
    await fireEvent(screen.getByLabelText(MARK), "valueChange", false);
    expect(disabled(done())).toBe(true);
    await fireEvent.press(done());
    expect(api.setExchange).not.toHaveBeenCalled();
  });

  it("another amount keeps the mark as it is shown: on stays on, off stays unnamed", async () => {
    const marked = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    const first = await renderWith(<ExchangeSheet tx={exchanged(toSolana({ alreadyCounted: true }))} onClose={noop} onSaved={noop} />, marked);
    await fireEvent.changeText(await screen.findByLabelText("Сколько пришло, $"), "90");
    await fireEvent.press(done());
    await waitFor(() => expect(marked.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 9_000, alreadyCounted: true }));
    await first.unmount();
    const plain = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, plain);
    await fireEvent.changeText(await screen.findByLabelText("Сколько пришло, $"), "90");
    await fireEvent.press(done());
    await waitFor(() => expect(plain.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 9_000 }));
  });

  it("the mark turned off by the person is sent as a request without it", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana({ alreadyCounted: true }))} onClose={noop} onSaved={noop} />, api);
    await fireEvent(await screen.findByLabelText(MARK), "valueChange", false);
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000 }));
  });

  it("does not promise that the account will grow by the whole amount again", async () => {
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA) }));
    await fireEvent.changeText(await screen.findByLabelText("Сколько пришло, $"), "90");
    expect(screen.queryByText(/вырастет/)).toBeNull();
  });

  // Turning the mark on for an exchange that raised the balance makes the server take the amount back: «не изменится»
  // would be false there. Neither sentence is true for every change of a kept exchange, so neither is shown.
  it("the mark turned on for a kept exchange without it promises nothing about the balance, and is still sent", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, api);
    await waitFor(() => expect(chosen("Solana")).toBe(true));
    await fireEvent(screen.getByLabelText(MARK), "valueChange", true);
    expect(screen.getByLabelText(MARK).props.value).toBe(true);
    expect(screen.queryByText(/не изменится/)).toBeNull();
    expect(screen.queryByText(/вырастет/)).toBeNull();
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true }));
  });

  it("a kept exchange says nothing about the balance in any state of the mark, another account included", async () => {
    await renderWith(<ExchangeSheet tx={exchanged(toSolana({ alreadyCounted: true }))} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA, USDC) }));
    await waitFor(() => expect(chosen("Solana")).toBe(true));
    expect(screen.getByLabelText(MARK).props.value).toBe(true);
    expect(screen.queryByText(/не изменится/)).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: "USDC" }));
    expect(screen.queryByText(/не изменится/)).toBeNull();
    await fireEvent(screen.getByLabelText(MARK), "valueChange", false);
    expect(screen.queryByText(/вырастет/)).toBeNull();
  });

  it("another target moves the exchange there", async () => {
    const api = fakeApi({ manualBalances: balances(SOLANA, USDC), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={noop} />, api);
    await fireEvent.press(await screen.findByRole("radio", { name: "USDC" }));
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 10, received: 10_000 }));
  });

  it("an exchange into cash keeps «Наличные» chosen", async () => {
    const kept: TransferExchangeDto = { target: "cash", balanceId: null, name: "Наличные", received: 150_000, currency: "UAH", counted: true };
    await renderWith(<ExchangeSheet tx={exchanged(kept)} onClose={noop} onSaved={noop} />, fakeApi({ manualBalances: balances(SOLANA), cash: wallet }));
    await waitFor(() => expect(chosen("Наличные")).toBe(true));
    expect(screen.getByLabelText("Сколько пришло, ₴").props.value).toBe("1500");
    expect(disabled(done())).toBe(true);
  });

  it("«Отменить обмен» undoes it and hands back the row as the server has it now", async () => {
    const back = { ...transfer, needsLabel: true };
    const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet, undoExchange: jest.fn(async () => back) });
    const onSaved = jest.fn();
    await renderWith(<ExchangeSheet tx={exchanged(toSolana())} onClose={noop} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Отменить обмен" }));
    await waitFor(() => expect(api.undoExchange).toHaveBeenCalledWith(5));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(back));
    expect(api.setExchange).not.toHaveBeenCalled();
  });

  it("an account deleted since: it is said, nothing is chosen, another target or an undo is still possible", async () => {
    const api = fakeApi({ manualBalances: balances(USDC), cash: wallet });
    await renderWith(<ExchangeSheet tx={exchanged(toSolana({ balanceId: null, counted: false }))} onClose={noop} onSaved={noop} />, api);
    expect(await screen.findByText("Счёт «Solana» удалён. Выберите, куда пришло, или отмените обмен.")).toBeTruthy();
    await waitFor(() => expect(target("USDC")).toBeTruthy());
    expect(target("Solana")).toBeNull();
    expect(chosen("USDC")).toBe(false);
    expect(disabled(done())).toBe(true);
    expect(screen.getByRole("button", { name: "Отменить обмен" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "USDC" }));
    await fireEvent.press(done());
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 10, received: 10_000 }));
  });
});

describe("ExchangeSheet: what a saved exchange reloads", () => {
  it.each(["set", "change", "undo"] as const)(
    "after a %s: the operations, the day, the capital, the plan's balances, the limit calendar and the goals",
    async (what) => {
      const client = makeClient();
      const invalidated = jest.spyOn(client, "invalidateQueries");
      const api = fakeApi({ manualBalances: balances(SOLANA), cash: wallet });
      const onSaved = jest.fn();
      await renderWith(<ExchangeSheet tx={what === "set" ? transfer : exchanged(toSolana())} onClose={noop} onSaved={onSaved} />, api, client);
      if (what === "set") {
        await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
        await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
        await fireEvent.press(done());
      } else if (what === "change") {
        await fireEvent.changeText(await screen.findByLabelText("Сколько пришло, $"), "90");
        await fireEvent.press(done());
      } else {
        await fireEvent.press(await screen.findByRole("button", { name: "Отменить обмен" }));
      }
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const keys = invalidated.mock.calls.map(([filter]) => filter?.queryKey);
      // Everything an edit of a row's type reloads, and the limit calendar (a day's spending) and the goals (a place's balance).
      for (const key of [TRANSACTIONS_KEY, TODAY_KEY, CAPITAL_KEY, MANUAL_BALANCES_KEY, ["cash"], ["insights"], CALENDAR_KEY, GOALS_KEY]) {
        expect(keys).toContainEqual(key);
      }
    },
  );
});
