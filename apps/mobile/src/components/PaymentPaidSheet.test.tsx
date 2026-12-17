import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import * as Haptics from "expo-haptics";
import { PaymentPaidSheet } from "./PaymentPaidSheet";
import { fakeApi, renderWith, txFixture } from "../testing";

const noop = () => undefined;
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const tick = async (name: RegExp) => fireEvent.press(await screen.findByRole("checkbox", { name }));

// A newer server sends `paid` on every open payment (task Б9); an older one leaves it out.
const payment = { id: "11", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-06", kind: "obligation", currency: "UAH", paid: 0 };
const out = (id: number, description: string, amount: number) =>
  txFixture({ id, description, amount: -amount, amountUah: -amount, localDate: "2026-11-08", type: "person_transfer" });
const silpo = out(1, "Видача готівки Сільпо", 310_500);
const card = out(2, "545708****4563", 1_560_000);
const almost = out(3, "Переказ Олені", 1_698_000);
const rest = out(4, "Переказ решти", 700_000);
const SHORT = /^Платёж останется открытым/;
const CLOSES = "Платёж закроется, выбранные операции станут им и не потратят лимит.";

describe("dates in the sheet (Я4)", () => {
  it("shows the due date and the operations' dates as «6 ноя»", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    expect(await screen.findByText("8 ноя")).toBeTruthy();
    expect(screen.getByText("17\u00A0000\u00A0₴ · ждёт с 6 ноя")).toBeTruthy();
  });

  it("an upcoming payment reads «до 6 ноя»", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-02" onClose={noop} />, api);
    expect(await screen.findByText("17\u00A0000\u00A0₴ · до 6 ноя")).toBeTruthy();
  });
});

describe("a payment paid in parts (Б9)", () => {
  it("says the payment stays open only while the chosen operations do not cover it", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [card, silpo, almost]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await screen.findByText("Чем оплачено");
    expect(screen.queryByText(SHORT)).toBeNull();

    await tick(/Видача готівки Сільпо/);
    expect(screen.getByText("Платёж останется открытым: не хватает 13\u00A0895\u00A0₴. Остальное можно отметить потом.")).toBeTruthy();
    expect(screen.queryByText(CLOSES)).toBeNull();

    await tick(/545708/);
    expect(screen.queryByText(SHORT)).toBeNull();
    expect(screen.getByText(CLOSES)).toBeTruthy();

    // 20 ₴ short still closes it, as on the server.
    await tick(/Видача готівки Сільпо/);
    await tick(/545708/);
    await tick(/Переказ Олені/);
    expect(screen.queryByText(SHORT)).toBeNull();
    expect(screen.getByText(CLOSES)).toBeTruthy();
  });

  it("a partial payment is saved and the sheet closes as before", async () => {
    const onClose = jest.fn();
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={onClose} />, api);
    await tick(/Видача готівки Сільпо/);
    await press("Оплачено");
    await waitFor(() => expect(api.payWith).toHaveBeenCalledWith(11, [1]));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("a partly paid payment shows what is paid, counts it toward the rest, and offers no cash once an operation is chosen", async () => {
    const api = fakeApi({
      paymentCandidates: jest.fn(async () => [rest, silpo]),
      cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 5_000_000 })),
    });
    await renderWith(<PaymentPaidSheet payment={{ ...payment, paid: 1_000_000 }} today="2026-11-09" onClose={noop} />, api);
    expect(await screen.findByText("Уже оплачено 10\u00A0000\u00A0₴ из 17\u00A0000\u00A0₴")).toBeTruthy();
    await screen.findByLabelText("Из моих наличных");

    await tick(/Видача готівки Сільпо/);
    expect(screen.queryByLabelText("Из моих наличных")).toBeNull();
    expect(screen.getByText("Платёж останется открытым: не хватает 3\u00A0895\u00A0₴. Остальное можно отметить потом.")).toBeTruthy();
    await tick(/Видача готівки Сільпо/);
    await tick(/Переказ решти/);
    expect(screen.queryByText(SHORT)).toBeNull();
    expect(screen.getByText(CLOSES)).toBeTruthy();
  });

  it("an older server sends no `paid`: nothing new, the sheet reads as before", async () => {
    const older: Omit<typeof payment, "paid"> & { paid?: number } = { ...payment };
    delete older.paid;
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    await renderWith(<PaymentPaidSheet payment={older} today="2026-11-09" onClose={noop} />, api);
    await tick(/Видача готівки Сільпо/);
    expect(screen.queryByText(SHORT)).toBeNull();
    expect(screen.queryByText(/^Уже оплачено/)).toBeNull();
    expect(screen.getByText(CLOSES)).toBeTruthy();
  });

  describe("the rest in cash from the wallet (Б54)", () => {
    // 36 000 ₴ a month: 27 000 ₴ sent from the card, the rest handed over in cash.
    const partly = { ...payment, name: "Ежемесячно", amount: 3_600_000, paid: 2_700_000 };
    const wallet = (balance: number) => ({ cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance })) });

    it("offers cash for the rest and pays it from the wallet", async () => {
      const onClose = jest.fn();
      const api = fakeApi(wallet(2_000_000));
      await renderWith(<PaymentPaidSheet payment={partly} today="2026-11-09" onClose={onClose} />, api);
      await fireEvent(await screen.findByLabelText("Из моих наличных"), "valueChange", true);
      expect(screen.getByText("Наличные уменьшатся на 9\u00A0000\u00A0₴ — остаток платежа.")).toBeTruthy();
      await press("Оплачено");
      await waitFor(() => expect(api.payFromWallet).toHaveBeenCalledWith(11));
      expect(api.markPaid).not.toHaveBeenCalled();
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it("a wallet with less than the rest cannot pay it, and says what it has against the rest", async () => {
      const api = fakeApi(wallet(500_000));
      await renderWith(<PaymentPaidSheet payment={partly} today="2026-11-09" onClose={noop} />, api);
      expect((await screen.findByLabelText("Из моих наличных")).props.disabled).toBe(true);
      expect(
        screen.getByText("Наличных записано 5\u00A0000\u00A0₴, остаток платежа — 9\u00A0000\u00A0₴. Если их было больше — просто отметьте оплату."),
      ).toBeTruthy();
      await press("Оплачено");
      await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(11));
      expect(api.payFromWallet).not.toHaveBeenCalled();
    });

    it("a wallet with exactly the rest can pay it", async () => {
      const api = fakeApi(wallet(900_000));
      await renderWith(<PaymentPaidSheet payment={partly} today="2026-11-09" onClose={noop} />, api);
      expect((await screen.findByLabelText("Из моих наличных")).props.disabled).toBe(false);
    });
  });

  it("nothing paid yet: no «Уже оплачено» line", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await screen.findByText("Чем оплачено");
    expect(screen.queryByText(/^Уже оплачено/)).toBeNull();
  });
});

describe("a step back (ЯВ14)", () => {
  it("has no «Назад» when it is not given one, as on «Сегодня»", async () => {
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-02" onClose={noop} />, fakeApi({ paymentCandidates: jest.fn(async () => []) }));
    expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
  });

  it("«Назад» goes back, saving nothing", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    const onBack = jest.fn();
    const onClose = jest.fn();
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-02" onClose={onClose} onBack={onBack} />, api);
    await press("Назад");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(api.markPaid).not.toHaveBeenCalled();
  });
});

describe("while saving (ЯВ24)", () => {
  /** The server's answer, held until the test gives it: a mock that answers at once never shows the saving. */
  const held = () => {
    let answer!: () => void;
    let fail!: (error: Error) => void;
    const promise = new Promise<never>((resolve, reject) => {
      answer = () => resolve(undefined as never);
      fail = reject;
    });
    return { promise, answer, fail };
  };
  // Closing slides out for 200 ms before it calls onClose: wait past it before saying it did not close.
  const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));
  const open = async (api: ReturnType<typeof fakeApi>, over: Partial<typeof payment> = {}) => {
    const onBack = jest.fn();
    const onClose = jest.fn();
    await renderWith(<PaymentPaidSheet payment={{ ...payment, ...over }} today="2026-11-09" onClose={onClose} onBack={onBack} />, api);
    return { onBack, onClose };
  };
  // The saving is on screen a moment after the request is sent: wait for it, then try both ways out.
  const tryToLeave = async () => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: true }));
    expect(screen.getByRole("button", { name: "Назад" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByRole("button", { name: "Назад" }));
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await outlast();
  };

  it("just paid: «Назад» and «Закрыть» wait for the answer, then the sheet closes", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    const marking = held();
    api.markPaid.mockReturnValueOnce(marking.promise);
    const { onBack, onClose } = await open(api);
    await press("Оплачено");
    await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(11));
    await tryToLeave();
    expect(onBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => marking.answer());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onBack).not.toHaveBeenCalled();
  });

  it("paid with chosen operations: the same", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    const paying = held();
    api.payWith.mockReturnValueOnce(paying.promise);
    const { onBack, onClose } = await open(api);
    await tick(/Видача готівки Сільпо/);
    await press("Оплачено");
    await waitFor(() => expect(api.payWith).toHaveBeenCalledWith(11, [1]));
    await tryToLeave();
    expect(onBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => paying.answer());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("paid from the wallet: the same", async () => {
    const api = fakeApi({
      paymentCandidates: jest.fn(async () => []),
      cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 2_000_000 })),
    });
    const paying = held();
    api.payFromWallet.mockReturnValueOnce(paying.promise);
    const { onBack, onClose } = await open(api);
    await fireEvent(await screen.findByLabelText("Из моих наличных"), "valueChange", true);
    await press("Оплачено");
    await waitFor(() => expect(api.payFromWallet).toHaveBeenCalledWith(11));
    await tryToLeave();
    expect(onBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => paying.answer());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("after a failed save, «Назад» works again", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    const marking = held();
    api.markPaid.mockReturnValueOnce(marking.promise);
    const { onBack, onClose } = await open(api);
    await press("Оплачено");
    await tryToLeave();
    await act(async () => marking.fail(new Error("offline")));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    await press("Назад");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a light tap when it is saved (Н6)", () => {
  const impact = Haptics.impactAsync as jest.Mock;
  beforeEach(() => impact.mockClear());

  it("«Оплачено» taps once the server has taken it", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    let answer!: () => void;
    api.markPaid.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)));
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await press("Оплачено");
    await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(11));
    expect(impact).not.toHaveBeenCalled();
    await act(async () => answer());
    await waitFor(() => expect(impact).toHaveBeenCalledTimes(1));
  });

  it("a failed save is quiet", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => []) });
    api.markPaid.mockRejectedValueOnce(new Error("offline"));
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await press("Оплачено");
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(impact).not.toHaveBeenCalled();
  });
});

describe("a started choice is not lost silently (ЯВ15)", () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
  });
  afterEach(() => alert.mockRestore());
  const answer = (label: string) =>
    act(async () => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((b) => b.text === label)!.onPress?.());
  const open = async () => {
    const onBack = jest.fn();
    const onClose = jest.fn();
    await renderWith(
      <PaymentPaidSheet payment={payment} today="2026-11-09" onClose={onClose} onBack={onBack} />,
      fakeApi({ paymentCandidates: jest.fn(async () => [silpo, card]) }),
    );
    return { onBack, onClose };
  };

  it("nothing chosen: «Закрыть» closes at once", async () => {
    const { onClose } = await open();
    await screen.findByRole("checkbox", { name: /^Видача/ });
    await press("Закрыть");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(alert).not.toHaveBeenCalled();
  });

  it("an operation ticked: «Назад» asks, «Остаться» keeps the tick, «Закрыть» steps back", async () => {
    const { onBack, onClose } = await open();
    await tick(/^Видача/);
    await press("Назад");
    expect(alert).toHaveBeenCalledWith("Закрыть без сохранения?", undefined, expect.any(Array));
    await answer("Остаться");
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /^Видача/ }).props.accessibilityState).toMatchObject({ checked: true });
    await press("Назад");
    await answer("Закрыть");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("an operation ticked and unticked again closes at once", async () => {
    const { onClose } = await open();
    await tick(/^Видача/);
    await tick(/^Видача/);
    await press("Закрыть");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(alert).not.toHaveBeenCalled();
  });
});
