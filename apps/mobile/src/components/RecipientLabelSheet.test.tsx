import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { RecipientLabelName } from "@hale/contracts";
import { RecipientLabelSheet } from "./RecipientLabelSheet";
import { balanceFixture, fakeApi, renderWith, txFixture } from "../testing";

const noop = () => undefined;
const KEY = "0123456789abcdef";
const answer = (name: string) => screen.queryByRole("button", { name });
const selected = (name: string) => screen.getByRole("button", { name }).props.accessibilityState.selected;
const sent = (over: { count?: number; total?: number; label?: RecipientLabelName | null } = {}) =>
  jest.fn(async () => ({ name: "Олена К.", count: 3, total: 450_000, lastOn: "2026-11-09", label: null, ...over }));

const FREQUENT = ["Близкий человек, регулярно", "Оплата услуги или покупка", "Это мой счёт"];
const OTHER = ["Разовая помощь или подарок", "Возвращаю долг", "Даю в долг", "Не спрашивать"];
const NOTE = "Ответ относится ко всем переводам этому получателю.";

describe("RecipientLabelSheet: three answers and «Другое»", () => {
  it("shows three answers with what each does to the limit; the other four are hidden", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByText("Олена К. · 3 перевода, 4\u00A0500\u00A0₴");
    for (const name of FREQUENT) expect(answer(name)).toBeTruthy();
    for (const name of OTHER) expect(answer(name)).toBeNull();
    expect(screen.getByText("Считается в дневном лимите. Платёж из плана лимит не тратит")).toBeTruthy();
    expect(screen.getByText("Считается в дневном лимите как трата")).toBeTruthy();
    expect(screen.getByText("Не расход: деньги остаются у вас")).toBeTruthy();
    expect(answer("Другое")).toBeTruthy();
  });

  it("«Другое» opens the other four in place and goes away", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent() }));
    await fireEvent.press(await screen.findByRole("button", { name: "Другое" }));
    for (const name of [...FREQUENT, ...OTHER]) expect(screen.getAllByRole("button", { name })).toHaveLength(1);
    expect(screen.getByText("Считается в дневном лимите, вопроса больше не будет")).toBeTruthy();
    expect(answer("Другое")).toBeNull();
  });

  it("an answer from behind «Другое» is saved with one tap", async () => {
    const api = fakeApi({ recipient: sent() });
    const onClose = jest.fn();
    const onLabeled = jest.fn();
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={onClose} onLabeled={onLabeled} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Другое" }));
    await fireEvent.press(screen.getByRole("button", { name: "Возвращаю долг" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith(KEY, "debt_repayment"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onLabeled).toHaveBeenCalled();
  });

  it("a rare answer given before is in sight at once, chosen, without «Другое»", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent({ label: "lend" }) }));
    await waitFor(() => expect(answer("Даю в долг")).toBeTruthy());
    expect(selected("Даю в долг")).toBe(true);
    for (const name of FREQUENT) expect(selected(name)).toBe(false);
    for (const name of ["Разовая помощь или подарок", "Возвращаю долг", "Не спрашивать"]) expect(answer(name)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Другое" }));
    for (const name of [...FREQUENT, ...OTHER]) expect(screen.getAllByRole("button", { name })).toHaveLength(1);
  });

  it("a frequent answer given before is marked, and nothing is added to the three", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent({ label: "service" }) }));
    await waitFor(() => expect(selected("Оплата услуги или покупка")).toBe(true));
    for (const name of OTHER) expect(answer(name)).toBeNull();
  });
});

describe("RecipientLabelSheet: who and how much", () => {
  it("puts the name and the total on one line under the title, without the old two lines", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent() }));
    expect(await screen.findByText("Олена К. · 3 перевода, 4\u00A0500\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/^Переводов:/)).toBeNull();
    expect(screen.queryByText(/последний/)).toBeNull();
    expect(screen.queryByText("Олена К.")).toBeNull();
  });

  it("the word after the count follows the number", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Иван" onClose={noop} />, fakeApi({ recipient: sent({ count: 1, total: 50_000 }) }));
    expect(await screen.findByText("Иван · 1 перевод, 500\u00A0₴")).toBeTruthy();
  });

  it("shows the name alone while the totals are not there, and can be answered", async () => {
    const api = fakeApi({
      recipient: jest.fn(async () => {
        throw new Error("boom");
      }),
    });
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, api);
    expect(await screen.findByText("Олена К.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Это мой счёт" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith(KEY, "own_account"));
  });

  it("says once, under the answers, that the answer is for every transfer", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByText("Олена К. · 3 перевода, 4\u00A0500\u00A0₴");
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    const texts = screen.getAllByText(/./).map((t) => t.props.children as unknown);
    expect(texts.indexOf("Другое")).toBeGreaterThan(-1);
    expect(texts.indexOf(NOTE)).toBeGreaterThan(texts.indexOf("Другое"));
    expect(texts.indexOf(NOTE)).toBeGreaterThan(texts.indexOf("Это мой счёт"));
  });

  it("keeps the sheet open with a message when saving fails", async () => {
    const onClose = jest.fn();
    const api = fakeApi({
      recipient: sent(),
      labelRecipient: jest.fn(async () => {
        throw new Error("boom");
      }),
    });
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олена К." onClose={onClose} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Это мой счёт" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("RecipientLabelSheet: «Обмен» for the one transfer it was opened from (О1)", () => {
  const transfer = txFixture({
    id: 5, description: "Перевод на карту", counterName: "Олег К.", counterKey: KEY, amount: -400_000, amountUah: -400_000,
    type: "person_transfer", category: "transfer", needsLabel: true, exchangeTo: null,
  });
  const SOLANA = balanceFixture({ id: 9, name: "Solana", amount: 50_000, currency: "USD", counts_as_own: false });
  const EFFECT = "Не расход: получили взамен наличные или валюту. Только для этого перевода";

  it("is offered in sight, after the frequent answers, and says it is about this transfer alone", async () => {
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={transfer} onClose={noop} />, fakeApi({ recipient: sent() }));
    expect(await screen.findByRole("button", { name: "Обмен" })).toBeTruthy();
    expect(screen.getByText(EFFECT)).toBeTruthy();
    const texts = screen.getAllByText(/./).map((t) => t.props.children as unknown);
    expect(texts.indexOf("Обмен")).toBeGreaterThan(texts.indexOf("Это мой счёт"));
    expect(texts.indexOf("Обмен")).toBeLessThan(texts.indexOf("Другое"));
    expect(selected("Обмен")).toBe(false);
  });

  it("opens «Что получили взамен?»; saved, the question closes and the recipient is not answered", async () => {
    const row = { ...transfer, type: "own_transfer" as const, needsLabel: false };
    const api = fakeApi({
      recipient: sent(),
      manualBalances: jest.fn(async () => [SOLANA]),
      setExchange: jest.fn(async () => row),
    });
    const onClose = jest.fn();
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={transfer} onClose={onClose} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Обмен" }));
    expect(await screen.findByText("Что получили взамен?")).toBeTruthy();
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000 }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.labelRecipient).not.toHaveBeenCalled();
  });

  it("closing «Что получили взамен?» without saving returns to the question", async () => {
    const onClose = jest.fn();
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={transfer} onClose={onClose} />, fakeApi({ recipient: sent() }));
    await fireEvent.press(await screen.findByRole("button", { name: "Обмен" }));
    await screen.findByText("Что получили взамен?");
    await fireEvent.press(screen.getAllByRole("button", { name: "Закрыть" }).at(-1)!);
    await waitFor(() => expect(screen.queryByText("Что получили взамен?")).toBeNull());
    expect(screen.getByText("Что это за перевод?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a transfer that is an exchange already has the answer marked", async () => {
    const to = { target: "manual" as const, balanceId: 9, name: "Solana", received: 10_000, currency: "USD", counted: true };
    const tx = { ...transfer, type: "own_transfer" as const, needsLabel: false, exchangeTo: to };
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={tx} onClose={noop} />, fakeApi({ recipient: sent() }));
    await waitFor(() => expect(selected("Обмен")).toBe(true));
  });

  // The server refuses a transfer between the person's own accounts here (422): the answer would be a dead end.
  it("for a transfer between own accounts: offered once the recipient is answered «Это мой счёт», not before", async () => {
    const own = { ...transfer, type: "own_transfer" as const, category: "own", needsLabel: false };
    const first = await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={own} onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByRole("button", { name: "Это мой счёт" });
    expect(answer("Обмен")).toBeNull();
    await first.unmount();
    const mine = { ...own, recipientLabel: "own_account" as const };
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={mine} onClose={noop} />, fakeApi({ recipient: sent() }));
    expect(await screen.findByRole("button", { name: "Обмен" })).toBeTruthy();
  });

  it("is not offered by an older server, for money coming in, or where no single transfer is known", async () => {
    const old = { ...transfer };
    delete (old as Partial<typeof old>).exchangeTo;
    const first = await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={old} onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByRole("button", { name: "Это мой счёт" });
    expect(answer("Обмен")).toBeNull();
    await first.unmount();
    const incoming = { ...transfer, amount: 400_000, amountUah: 400_000, type: "person_in" as const };
    const second = await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." tx={incoming} onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByRole("button", { name: "Это мой счёт" });
    expect(answer("Обмен")).toBeNull();
    await second.unmount();
    // From «Осталось разобрать» the question is about the recipient, with no transfer of its own.
    await renderWith(<RecipientLabelSheet counterKey={KEY} name="Олег К." onClose={noop} />, fakeApi({ recipient: sent() }));
    await screen.findByRole("button", { name: "Это мой счёт" });
    expect(answer("Обмен")).toBeNull();
  });
});
