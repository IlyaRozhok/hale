import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { type ReactElement, useState } from "react";
import { Alert, Text } from "react-native";
import type { CategoryDto, OwnMoneyItemDto, TransactionDto } from "@hale/contracts";
import { AccountSheet, NewAccountSheet } from "./AccountSheet";
import { BinanceSheet } from "./BinanceBalance";
import { CategoryFormSheet } from "./CategoryFormSheet";
import { ExchangeSheet } from "./ExchangeSheet";
import { GoalsSheet } from "./GoalsSection";
import { InstallmentsSheet } from "./InstallmentsSheet";
import { ManualLoanSheet } from "./ManualLoan";
import { PaymentsSheet } from "./PaymentsSheet";
import { RepayLoanSheet } from "./RepayLoanSheet";
import { SetAsideSheet } from "./SetAsideSheet";
import { TaxSheet } from "./TaxPayments";
import { UsdcArrivedSheet } from "./UsdcArrivedSheet";
import { balanceFixture, fakeApi, goalFixture, renderWith, taxFixture, txFixture } from "../testing";

const noop = () => undefined;
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const type = async (label: string, text: string) => fireEvent.changeText(await screen.findByLabelText(label), text);

/** A window opened on its own: «Закрыть» takes it off the screen, as the screen that opened it does. */
function Shown({ sheet }: { sheet: (close: () => void) => ReactElement }) {
  const [open, setOpen] = useState(true);
  return open ? sheet(() => setOpen(false)) : <Text>Закрыто</Text>;
}

const card: OwnMoneyItemDto = { kind: "other", name: "Детская карта", own: 210_000, id: 5, source: "account", countsAsOwn: true };
const deposit: OwnMoneyItemDto = {
  kind: "manual", name: "Депозит Приват", own: 5_000_000, currency: "UAH", amount: 5_000_000, id: 9, source: "manual", countsAsOwn: false,
};
const SOLANA = balanceFixture({ id: 9, name: "Solana", amount: 50_000, currency: "USD", counts_as_own: false });
const transfer: TransactionDto = txFixture({
  id: 5, description: "Перевод на карту", counterName: "Олег К.", amount: -400_000, amountUah: -400_000, type: "person_transfer",
  category: "transfer", needsLabel: true, exchangeTo: null,
});
const exchanged: TransactionDto = {
  ...transfer, type: "own_transfer", category: "own", needsLabel: false,
  exchangeTo: { target: "manual", balanceId: 9, name: "Solana", received: 10_000, currency: "USD", counted: true, alreadyCounted: false },
};
const cat: CategoryDto = { key: "c_cat", name: "Кот", icon: "paw", system: false, want: false };
const categories = jest.fn(async () => [cat]);
const flat = { id: 3, kind: "obligation" as const, name: "Квартира", amount: 1_700_000, currency: "UAH", day_of_month: 26, active: true };
const phone = [
  taxFixture({ id: 2, kind: "installment", name: "Телефон", amount: 200_000, due_on: "2999-12-02" }),
  taxFixture({ id: 6, kind: "installment", name: "Телефон", amount: 200_000, due_on: "2999-01-02" }),
];

type Form = {
  /** The window, ready to render. */
  ui: ReactElement;
  api?: Parameters<typeof fakeApi>[0];
  /** Opens the form from its list, when it lives under one. */
  open?: () => Promise<unknown>;
  /** Shown while the form is open, gone once it is closed. */
  marker: string;
  /** Changes one thing in the form. */
  touch: () => Promise<unknown>;
};

const forms: [string, Form][] = [
  ["a bank account", { ui: <Shown sheet={(c) => <AccountSheet item={card} amount="2 100 ₴" onClose={c} />} />, marker: "Название", touch: () => type("Название", "Карта") }],
  ["an account kept by hand", { ui: <Shown sheet={(c) => <AccountSheet item={deposit} amount="" onClose={c} />} />, marker: "Остаток, ₴", touch: () => type("Остаток, ₴", "1") }],
  ["a new account", { ui: <Shown sheet={(c) => <NewAccountSheet onClose={c} />} />, marker: "Остаток", touch: () => type("Остаток", "1000") }],
  ["a new goal", { ui: <GoalsSheet onClose={noop} />, open: () => press("Новая цель"), marker: "Название цели", touch: () => type("Название цели", "Отпуск") }],
  [
    "a goal",
    {
      ui: <GoalsSheet onClose={noop} />,
      api: { goals: jest.fn(async () => [goalFixture({ currency: "USD", place: null })]) },
      open: () => press("Изменить: Подушка"),
      marker: "Название цели",
      touch: () => type("Сумма цели, $", "6000"),
    },
  ],
  [
    "a goal of an older server",
    {
      ui: <GoalsSheet onClose={noop} />,
      api: { goals: jest.fn(async () => [goalFixture()]) },
      open: () => press("Изменить: Подушка"),
      marker: "Накоплено, $",
      touch: () => type("Накоплено, $", "600"),
    },
  ],
  ["a new installment", { ui: <InstallmentsSheet onClose={noop} />, open: () => press("Новая рассрочка"), marker: "Платёж в месяц", touch: () => type("Платёж в месяц", "2000") }],
  [
    "an installment",
    {
      ui: <InstallmentsSheet onClose={noop} />,
      api: { payments: jest.fn(async () => phone) },
      open: () => press("Изменить: Телефон"),
      marker: "Платёж в месяц",
      touch: () => type("Название", "Ноутбук"),
    },
  ],
  ["a new payment", { ui: <PaymentsSheet onClose={noop} />, open: () => press("Новый платёж"), marker: "Сумма", touch: () => type("Название", "Садик") }],
  [
    "a monthly payment",
    {
      ui: <PaymentsSheet onClose={noop} />,
      api: { recurring: jest.fn(async () => [flat]) },
      open: () => press("Изменить: Квартира"),
      marker: "Сумма",
      touch: () => type("Какого числа", "27"),
    },
  ],
  ["a new tax", { ui: <TaxSheet onClose={noop} />, open: () => press("Новый налог"), marker: "Сумма платежа", touch: () => type("Сумма платежа", "1500") }],
  ["a new loan", { ui: <Shown sheet={(c) => <ManualLoanSheet onClose={c} />} />, marker: "Сумма займа", touch: () => type("Заметка к займу", "Друг") }],
  [
    "a loan's repayment",
    {
      ui: <Shown sheet={(c) => <RepayLoanSheet loanId={7} remaining={500_000} receivedOn="2026-11-01" name="Друг" onClose={c} />} />,
      marker: "Сумма",
      touch: () => type("Сумма", "1000"),
    },
  ],
  ["a new set-aside", { ui: <Shown sheet={(c) => <SetAsideSheet onClose={c} />} />, marker: "Название", touch: () => type("Сколько стоит сейчас, $", "750") }],
  ["a set-aside", { ui: <Shown sheet={(c) => <SetAsideSheet balance={balanceFixture({ name: "Монета" })} onClose={c} />} />, marker: "Название", touch: () => type("Название", "Слиток") }],
  ["the Binance balance", { ui: <Shown sheet={(c) => <BinanceSheet onClose={c} />} />, marker: "Новый баланс Binance, $", touch: () => type("Новый баланс Binance, $", "120") }],
  [
    "what came to Binance",
    {
      ui: <Shown sheet={(c) => <UsdcArrivedSheet eventId={6} expectedAmount={270_000} onClose={c} onSaved={noop} />} />,
      marker: "Пришло, $",
      touch: () => type("Пришло, $", "2600"),
    },
  ],
  [
    "a new category",
    { ui: <Shown sheet={(c) => <CategoryFormSheet onClose={c} />} />, api: { categories }, marker: "Название", touch: () => type("Название", "Хобби") },
  ],
  [
    "a category",
    {
      ui: <Shown sheet={(c) => <CategoryFormSheet category={cat} onClose={c} />} />,
      api: { categories },
      marker: "Название",
      // An icon chosen alone counts as a change.
      touch: async () => fireEvent.press(await screen.findByRole("radio", { name: "Значок: чашка" })),
    },
  ],
  [
    "a new exchange",
    {
      ui: <Shown sheet={(c) => <ExchangeSheet tx={transfer} onClose={c} onSaved={noop} />} />,
      api: { manualBalances: jest.fn(async () => [SOLANA]) },
      marker: "Что получили взамен?",
      touch: async () => fireEvent.press(await screen.findByRole("radio", { name: "Solana" })),
    },
  ],
  [
    "an exchange made",
    {
      ui: <Shown sheet={(c) => <ExchangeSheet tx={exchanged} onClose={c} onSaved={noop} />} />,
      api: { manualBalances: jest.fn(async () => [SOLANA]) },
      marker: "Что получили взамен?",
      touch: () => type("Сколько пришло, $", "120"),
    },
  ],
];

/** The form's own «Закрыть»: a form under a list is a sheet over the list's sheet, so it is the last one. */
const closeForm = () => fireEvent.press(screen.getAllByRole("button", { name: "Закрыть" }).at(-1)!);
const shown = (marker: string) => screen.queryByLabelText(marker) ?? screen.queryByText(marker);

describe("a started form of «План» is not lost silently (ЯВ15а)", () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
  });
  afterEach(() => alert.mockRestore());
  const answer = (label: string) =>
    act(async () => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((b) => b.text === label)!.onPress?.());
  const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));

  const opened = async ({ ui, api, open, marker }: Form) => {
    await renderWith(ui, fakeApi(api));
    await open?.();
    await waitFor(() => expect(shown(marker)).toBeTruthy());
  };

  it.each(forms)("%s, opened and left as it was, closes at once", async (_, form) => {
    await opened(form);
    await closeForm();
    await waitFor(() => expect(shown(form.marker)).toBeNull());
    expect(alert).not.toHaveBeenCalled();
  });

  it.each(forms)("%s, once changed, asks first; «Остаться» keeps it, «Закрыть» drops it", async (_, form) => {
    await opened(form);
    await form.touch();
    await closeForm();
    expect(alert).toHaveBeenCalledWith("Закрыть без сохранения?", undefined, expect.any(Array));
    await answer("Остаться");
    await outlast();
    expect(shown(form.marker)).toBeTruthy();
    await closeForm();
    expect(alert).toHaveBeenCalledTimes(2);
    await answer("Закрыть");
    await waitFor(() => expect(shown(form.marker)).toBeNull());
  });

  it("a saved form closes without asking", async () => {
    const api = fakeApi();
    await renderWith(<PaymentsSheet onClose={noop} />, api);
    await press("Новый платёж");
    await type("Название", "Садик");
    await type("Сумма", "1500");
    await type("Какого числа", "5");
    await press("Сохранить платёж");
    await waitFor(() => expect(api.createRecurring).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByLabelText("Какого числа")).toBeNull());
    expect(alert).not.toHaveBeenCalled();
  });

  it("a new account added closes without asking", async () => {
    await renderWith(<Shown sheet={(c) => <NewAccountSheet onClose={c} />} />, fakeApi());
    await type("Название", "Конверт");
    await type("Остаток", "1000");
    await press("Добавить счёт");
    expect(await screen.findByText("Закрыто")).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });
});
