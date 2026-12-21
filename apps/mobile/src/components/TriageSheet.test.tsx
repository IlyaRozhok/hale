import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { CashOperationPatch, CategoryDto, TransactionDto } from "@hale/contracts";
import { TriageSheet } from "./TriageSheet";
import { amountsWithDigits, fakeApi, insightsFixture, makeClient, memoryStore, passTime, renderWith, txFixture } from "../testing";
import { type Api, ApiError, type TransactionEdit } from "../api/client";
import { HIDE_AMOUNTS_KEY, PrivacyProvider } from "../privacy";

const LIST: CategoryDto[] = [
  { key: "groceries", name: "Продукты", icon: "cart", system: false },
  { key: "cafe", name: "Кафе", icon: "coffee", system: false },
  { key: "transport", name: "Транспорт", icon: "car", system: false },
  { key: "health", name: "Здоровье", icon: "heart", system: false },
  { key: "leisure", name: "Досуг", icon: "ticket", system: false },
  { key: "c_cat", name: "Кот", icon: "paw", system: false },
  { key: "refund", name: "Возвраты", icon: "arrowIn", system: true },
  { key: "uncategorized", name: "Без категории", icon: "circle", system: true },
];
const FILTER = { group: "spend", category: "uncategorized", from: "2026-11-01", to: "2026-11-16" } as const;
const FAILED = "Не удалось сохранить. Попробуйте ещё раз.";
const op = (id: number, name: string, over: Partial<TransactionDto> = {}) =>
  txFixture({ id, description: name, counterKey: name, category: id % 2 ? null : "uncategorized", occurredAt: "2026-11-13T06:42:00.000Z", ...over });

/** A server that keeps the rows: an edit changes them, «для похожих» those of the same counterparty, two a page. */
function server(rows: TransactionDto[], over: Partial<Api> = {}) {
  const db = new Map(rows.map((r) => [r.id, r]));
  const open = () => [...db.values()].filter((r) => r.category === null || r.category === "uncategorized");
  const api = fakeApi({
    categories: jest.fn(async () => LIST),
    transactions: jest.fn(async ({ cursor }: { cursor?: string }) => {
      const start = Number(cursor ?? 0);
      const all = open();
      return { items: all.slice(start, start + 2), nextCursor: start + 2 < all.length ? String(start + 2) : null, dayTotals: {} };
    }),
    editTransaction: jest.fn(async (id: number, patch: TransactionEdit) => {
      const { applyToSimilar, category } = patch as { applyToSimilar: boolean; category: string };
      const base = db.get(id)!;
      for (const r of [...db.values()]) {
        if (r.id === id || (applyToSimilar && r.counterKey === base.counterKey && r.paymentName === null)) db.set(r.id, { ...r, category });
      }
      return { transaction: db.get(id)!, updated: 1 };
    }),
    patchCashOperation: jest.fn(async (id: number, patch: CashOperationPatch) => {
      db.set(id, { ...db.get(id)!, category: patch.category! });
      return db.get(id)!;
    }),
    similarCount: jest.fn(async () => 6),
    ...over,
  });
  return { api, db };
}
const show = async (rows: TransactionDto[], api: ReturnType<typeof fakeApi>, onClose: () => void = () => undefined) => {
  const client = makeClient();
  client.setQueryData(["categories"], LIST);
  client.setQueryData(["insights", "current"], insightsFixture());
  return renderWith(<TriageSheet rows={rows} filter={FILTER} refreshing={false} onClose={onClose} />, api, client);
};
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const button = (name: string) => screen.queryByRole("button", { name });
const at = (title: string) => screen.findByText(title);

describe("TriageSheet (Н2)", () => {
  it("shows one operation with its facts, the frequent categories and «Все»", async () => {
    const rows = [op(1, "Uklon", { amount: -18_000, amountUah: -18_000 }), op(2, "SILPO")];
    await show(rows, server(rows).api);
    expect(await at("Разбор · 1 из 2")).toBeTruthy();
    expect(screen.getByText("Можно закрыть в любой момент — разобранное сохранено.")).toBeTruthy();
    expect(screen.getByText("Uklon")).toBeTruthy();
    expect(screen.getByText("−180\u00A0₴ · 13 ноя, 08:42 · Чёрная карта")).toBeTruthy();
    for (const name of ["Кафе", "Продукты", "Транспорт", "Досуг", "Здоровье", "Все", "Пропустить"]) expect(button(name)).toBeTruthy();
    expect(button("Кот")).toBeNull();
    expect(screen.queryByText("SILPO")).toBeNull();
  });

  it("goes one by one, one tap each, and ends; «Готово» closes", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO"), op(3, "Аптека")];
    const { api, db } = server(rows);
    const onClose = jest.fn();
    await show(rows, api, onClose);
    await press("Транспорт");
    expect(await at("Разбор · 2 из 3")).toBeTruthy();
    expect(screen.getByText("SILPO")).toBeTruthy();
    await press("Продукты");
    expect(await at("Разбор · 3 из 3")).toBeTruthy();
    await press("Здоровье");
    expect(await at("Всё разобрано")).toBeTruthy();
    expect(screen.getByText("Категории уже в «Итогах».")).toBeTruthy();
    expect([...db.values()].map((r) => r.category)).toEqual(["transport", "groceries", "health"]);
    expect(api.editTransaction.mock.calls.every(([, p]) => p.applyToSimilar === false)).toBe(true);
    // Nothing like them was left, so nothing was asked.
    expect(api.similarCount).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await press("Готово");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("«Пропустить» saves nothing, and the end does not say everything is sorted", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO")];
    const { api } = server(rows);
    await show(rows, api);
    await press("Пропустить");
    expect(await at("Разбор · 2 из 2")).toBeTruthy();
    await press("Кафе");
    expect(await at("Разбор закончен")).toBeTruthy();
    expect(screen.getByText("Пропущенные операции остались «Без категории». К ним можно вернуться в любой момент.")).toBeTruthy();
    expect(screen.queryByText("Всё разобрано")).toBeNull();
    expect(api.editTransaction).toHaveBeenCalledTimes(1);
    expect(button("Готово")).toBeTruthy();
  });

  it("a refused save is said and the operation stays; pressed again it goes on", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO")];
    const { api } = server(rows);
    api.editTransaction.mockRejectedValueOnce(new ApiError(500));
    await show(rows, api);
    await press("Транспорт");
    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.getByText("Разбор · 1 из 2")).toBeTruthy();
    expect(screen.getByText("Uklon")).toBeTruthy();
    await press("Транспорт");
    expect(await at("Разбор · 2 из 2")).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("while a save runs a second tap sends nothing more and the sheet does not close", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO")];
    const { api } = server(rows);
    let answer: () => void = () => undefined;
    api.editTransaction.mockImplementationOnce(() => new Promise((r) => (answer = () => r({ transaction: rows[0], updated: 1 }))));
    const onClose = jest.fn();
    await show(rows, api, onClose);
    const chip = screen.getByRole("button", { name: "Транспорт" });
    await act(async () => {
      fireEvent.press(chip);
      fireEvent.press(chip);
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState.disabled).toBe(true));
    await press("Кафе");
    await press("Пропустить");
    await fireEvent.press(screen.getByTestId("sheet-scrim", { includeHiddenElements: true }));
    await passTime(300);
    expect(onClose).not.toHaveBeenCalled();
    expect(api.editTransaction).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(await at("Разбор · 2 из 2")).toBeTruthy();
    await press("Закрыть");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  describe("«Всегда так для …?»", () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO"), op(3, "Uklon"), op(4, "Uklon", { paymentName: "Поездки" }), op(5, "Аптека")];

    it("is asked while a similar one is ahead, with the server's count; «Да, всегда» leaves out what the server changed", async () => {
      const { api, db } = server(rows);
      await show(rows, api);
      await press("Транспорт");
      expect(await screen.findByText("Всегда так для «Uklon»?")).toBeTruthy();
      expect(await screen.findByText("Ещё 5 операций станут «Транспорт»")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Транспорт" }).props.accessibilityState.selected).toBe(true);
      // Saved already and gone from the server's list, it still stands here until answered.
      expect(screen.getByText("Разбор · 1 из 5")).toBeTruthy();
      await press("Да, всегда");
      expect(await at("Разбор · 2 из 5")).toBeTruthy();
      expect(api.editTransaction).toHaveBeenLastCalledWith(1, { category: "transport", applyToSimilar: true });
      await press("Продукты");
      // The third went with the first; the one that pays a planned payment was left by the server, so it comes.
      expect(await at("Разбор · 4 из 5")).toBeTruthy();
      expect(db.get(3)!.category).toBe("transport");
      expect(screen.getByText("Uklon")).toBeTruthy();
    });

    it("«Только эта» goes on, and the last of its kind is not asked about", async () => {
      const two = [op(1, "Uklon"), op(2, "Uklon")];
      const { api } = server(two);
      await show(two, api);
      await press("Транспорт");
      await fireEvent.press(await screen.findByRole("button", { name: "Только эта" }));
      expect(await at("Разбор · 2 из 2")).toBeTruthy();
      await press("Транспорт");
      expect(await at("Всё разобрано")).toBeTruthy();
      expect(api.editTransaction).toHaveBeenCalledTimes(2);
    });

    it("«Пропустить» under the question leaves the operation saved, not skipped", async () => {
      const two = [op(1, "Uklon"), op(2, "Uklon")];
      const { api } = server(two);
      await show(two, api);
      await press("Транспорт");
      await screen.findByText("Всегда так для «Uklon»?");
      await press("Пропустить");
      await at("Разбор · 2 из 2");
      await press("Кафе");
      expect(await at("Всё разобрано")).toBeTruthy();
    });

    it("one skipped and then sorted by a later «Да, всегда» is not left over", async () => {
      const three = [op(1, "Uklon"), op(2, "Uklon"), op(3, "Uklon")];
      const { api } = server(three);
      await show(three, api);
      await press("Пропустить");
      await at("Разбор · 2 из 3");
      await press("Транспорт");
      await fireEvent.press(await screen.findByRole("button", { name: "Да, всегда" }));
      expect(await at("Всё разобрано")).toBeTruthy();
    });

    it("a refused «Да, всегда» is said, and the question stays", async () => {
      const { api } = server(rows);
      await show(rows, api);
      await press("Транспорт");
      await screen.findByText("Всегда так для «Uklon»?");
      api.editTransaction.mockRejectedValueOnce(new ApiError(500));
      await press("Да, всегда");
      expect(await screen.findByText(FAILED)).toBeTruthy();
      expect(button("Да, всегда")).toBeTruthy();
      expect(screen.getByText("Разбор · 1 из 5")).toBeTruthy();
    });

    it("the list not loading after «Да, всегда» is said with «Повторить», not guessed over", async () => {
      const { api } = server(rows);
      const real = api.transactions.getMockImplementation()!;
      await show(rows, api);
      await press("Транспорт");
      await screen.findByText("Всегда так для «Uklon»?");
      api.transactions.mockRejectedValue(new ApiError(500));
      await press("Да, всегда");
      expect(await screen.findByText("Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.")).toBeTruthy();
      expect(screen.queryByTestId("triage-operation")).toBeNull();
      api.transactions.mockImplementation(real);
      await press("Повторить");
      expect(await at("Разбор · 2 из 5")).toBeTruthy();
      expect(screen.getByText("SILPO")).toBeTruthy();
    });
  });

  it("a wallet row changes in the wallet, by its category alone, with no question", async () => {
    const cash = { manual: true, accountKind: "cash", inLimit: false, counterKey: "same" };
    const rows = [op(1, "Пересчёт наличных", cash), op(2, "Пересчёт наличных", cash)];
    const { api } = server(rows);
    await show(rows, api);
    await press("Все");
    expect(button("Возвраты")).toBeNull();
    await press("Кот");
    expect(await at("Разбор · 2 из 2")).toBeTruthy();
    expect(api.patchCashOperation).toHaveBeenCalledWith(1, { category: "c_cat" });
    expect(api.editTransaction).not.toHaveBeenCalled();
    api.patchCashOperation.mockRejectedValueOnce(new ApiError(422));
    await press("Кафе");
    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it("«Все» has every category but «Без категории», with «Новая»; the next operation starts folded", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO")];
    await show(rows, server(rows).api);
    await press("Все");
    for (const name of ["Кот", "Возвраты", "Новая"]) expect(button(name)).toBeTruthy();
    expect(button("Без категории")).toBeNull();
    await press("Кот");
    expect(await at("Разбор · 2 из 2")).toBeTruthy();
    expect(button("Все")).toBeTruthy();
    expect(button("Кот")).toBeNull();
  });

  it("a list loading again in another order, or with new rows, moves nothing", async () => {
    const rows = [op(1, "Uklon"), op(2, "SILPO"), op(3, "Аптека")];
    const { api } = server(rows);
    const { client } = await show(rows, api);
    await press("Транспорт");
    await at("Разбор · 2 из 3");
    api.transactions.mockImplementation(async () => ({ items: [op(9, "Новая покупка"), rows[2], rows[1]], nextCursor: null, dayTotals: {} }));
    await act(async () => void (await client.invalidateQueries({ queryKey: ["transactions"] })));
    expect(screen.getByText("Разбор · 2 из 3")).toBeTruthy();
    expect(screen.getByText("SILPO")).toBeTruthy();
    // Sorted elsewhere while it is on the screen: it is not taken from under the finger.
    api.transactions.mockImplementation(async () => ({ items: [rows[2]], nextCursor: null, dayTotals: {} }));
    await act(async () => void (await client.invalidateQueries({ queryKey: ["transactions"] })));
    expect(screen.getByText("SILPO")).toBeTruthy();
    await press("Пропустить");
    expect(await at("Разбор · 3 из 3")).toBeTruthy();
    expect(screen.getByText("Аптека")).toBeTruthy();
  });

  it("with «Скрыть суммы» shows no amount", async () => {
    const rows = [op(1, "Uklon")];
    const client = makeClient();
    client.setQueryData(["categories"], LIST);
    await renderWith(
      <PrivacyProvider store={memoryStore({ [HIDE_AMOUNTS_KEY]: "1" })}>
        <TriageSheet rows={rows} filter={FILTER} refreshing={false} onClose={() => undefined} />
      </PrivacyProvider>,
      server(rows).api,
      client,
    );
    expect(await at("Разбор · 1 из 1")).toBeTruthy();
    expect(amountsWithDigits()).toEqual([]);
  });
});
