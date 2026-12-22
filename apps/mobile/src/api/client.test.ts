import { describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError, UnauthorizedError, createApi } from "./client";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function setup(fetchImpl: typeof fetch, token: string | null = "tok") {
  const onUnauthorized = vi.fn();
  const api = createApi({ baseUrl: "https://api.example.test/", getToken: async () => token, onUnauthorized, fetchImpl });
  return { api, onUnauthorized };
}

describe("api client", () => {
  it("sends the bearer token and parses the Today response", async () => {
    const fetchImpl = vi.fn(async () => json({ date: "2026-11-02" }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.today()).resolves.toEqual({ date: "2026-11-02" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/today");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("posts JSON bodies", async () => {
    const fetchImpl = vi.fn(async () => json({ dailyAmount: 45000, creditNeeded: 1, shortfall: 0 }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.previewBridge(45000);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/bridge/preview");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ dailyAmount: 45000 }));
  });

  it("sends the USDC answers and the manual balance calls to their routes", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.confirmIncome(12);
    await api.confirmIncome(12, 260_000);
    await api.matchUsdc(12, 34);
    await api.dismissUsdcMatch(34);
    await api.manualBalances();
    await api.patchManualBalance(7, { amount: 0 });
    await api.createManualBalance({ name: "Binance", amount: 1, currency: "USD" });
    await api.patchManualBalance(8, { name: "Solana", amount: 75_000 });
    await api.deleteManualBalance(8);
    const calls = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url.replace("https://api.example.test", ""), init.body]);
    expect(calls).toEqual([
      ["POST", "/plan/incomes/12/confirm", undefined], // «Да, 2 700 $»: no body, as an older app sends it
      ["POST", "/plan/incomes/12/confirm", JSON.stringify({ amount: 260_000 })],
      ["POST", "/plan/incomes/12/match-transaction", JSON.stringify({ transactionId: 34 })],
      ["POST", "/plan/transactions/34/not-usdc", undefined],
      ["GET", "/plan/manual-balances", undefined],
      ["PATCH", "/plan/manual-balances/7", JSON.stringify({ amount: 0 })],
      ["POST", "/plan/manual-balances", JSON.stringify({ name: "Binance", amount: 1, currency: "USD" })],
      ["PATCH", "/plan/manual-balances/8", JSON.stringify({ name: "Solana", amount: 75_000 })],
      ["DELETE", "/plan/manual-balances/8", undefined],
    ]);
  });

  it("changes a bank account's mark and name, and a hand-kept account's mark (Д2б)", async () => {
    const fetchImpl = vi.fn(async () => json({ id: 5, kind: "other", name: "Детская карта", countsAsOwn: false }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.patchAccount(5, { countsAsOwn: false })).resolves.toEqual({ id: 5, kind: "other", name: "Детская карта", countsAsOwn: false });
    await api.patchAccount(5, { name: null });
    await api.patchManualBalance(9, { name: "Депозит", amount: 5_000_000, counts_as_own: true });
    await api.createManualBalance({ name: "Депозит", amount: 5_000_000, currency: "UAH", counts_as_own: false });
    const calls = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url.replace("https://api.example.test", ""), init.body]);
    expect(calls).toEqual([
      ["PATCH", "/plan/accounts/5", JSON.stringify({ countsAsOwn: false })],
      ["PATCH", "/plan/accounts/5", JSON.stringify({ name: null })],
      ["PATCH", "/plan/manual-balances/9", JSON.stringify({ name: "Депозит", amount: 5_000_000, counts_as_own: true })],
      ["POST", "/plan/manual-balances", JSON.stringify({ name: "Депозит", amount: 5_000_000, currency: "UAH", counts_as_own: false })],
    ]);
  });

  it("reads the latest ledger check, and has none from an empty answer or an older server (Б11)", async () => {
    const check = { ranAt: "2026-11-12T03:00:00.000Z", issues: [] };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(check))
      .mockResolvedValueOnce(new Response("", { status: 200 }))
      .mockResolvedValueOnce(json({ message: "Cannot GET /check/latest" }, 404));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.ledgerCheck()).resolves.toEqual(check);
    await expect(api.ledgerCheck()).resolves.toBeNull();
    await expect(api.ledgerCheck()).resolves.toBeNull();
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("https://api.example.test/check/latest");
  });

  it("reads a month's «Итоги», the current one without a month, and has none from an older server (В2)", async () => {
    const month = { month: "2026-11", through: "2026-11-16", previous: { from: "2026-10-01", to: "2026-10-16" }, spent: 0, previousSpent: 0, categories: [] };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(month))
      .mockResolvedValueOnce(json({ ...month, month: "2026-10" }))
      .mockResolvedValueOnce(json({ message: "Cannot GET /insights/month" }, 404))
      .mockResolvedValueOnce(json({ message: "boom" }, 500));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.insights()).resolves.toEqual(month);
    await expect(api.insights("2026-10")).resolves.toEqual({ ...month, month: "2026-10" });
    await expect(api.insights()).resolves.toBeNull();
    await expect(api.insights()).rejects.toBeInstanceOf(ApiError);
    const urls = (fetchImpl.mock.calls as unknown as [string][]).map(([url]) => url.replace("https://api.example.test", ""));
    expect(urls.slice(0, 2)).toEqual(["/insights/month", "/insights/month?month=2026-10"]);
  });

  it("reads the capital by day for a span (К3); an older server has none", async () => {
    const days = { days: [{ date: "2026-12-05", cards: 1, fop: 0, binance: 0, cash: 0, setAside: 0, creditUsed: 0, loans: 0, total: 1, items: [], writtenAt: "2026-12-05T10:00:00.000Z" }] };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(days))
      .mockResolvedValueOnce(json({ message: "Cannot GET /capital" }, 404))
      .mockResolvedValueOnce(json({ message: "boom" }, 500))
      // Something else answers at that address: not the capital.
      .mockResolvedValueOnce(json({ ok: true }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.capital("2026-11-05", "2026-12-05")).resolves.toEqual(days);
    await expect(api.capital("2026-11-05", "2026-12-05")).resolves.toBeNull();
    await expect(api.capital("2026-11-05", "2026-12-05")).rejects.toBeInstanceOf(ApiError);
    await expect(api.capital("2026-11-05", "2026-12-05")).resolves.toBeNull();
    const urls = (fetchImpl.mock.calls as unknown as [string][]).map(([url]) => url.replace("https://api.example.test", ""));
    expect(urls[0]).toBe("/capital?from=2026-11-05&to=2026-12-05");
  });

  it("marks a place «Не подписка» and takes the mark back (ЯМ6)", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.markNotSubscription("00000000000000b2")).resolves.toBeUndefined();
    await expect(api.unmarkNotSubscription("00000000000000b2")).resolves.toBeUndefined();
    const calls = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url.replace("https://api.example.test", ""), init.body]);
    expect(calls).toEqual([
      ["PUT", "/insights/not-subscriptions/00000000000000b2", undefined],
      ["DELETE", "/insights/not-subscriptions/00000000000000b2", undefined],
    ]);
  });

  it("reads, adds, changes, orders and deletes categories (В5); an older server has none", async () => {
    const list = [{ key: "groceries", name: "Продукты", icon: "cart", system: false }];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(list))
      .mockResolvedValueOnce(json({ key: "c_1", name: "Кот", icon: "paw", system: false }))
      .mockResolvedValueOnce(json({ key: "c_1", name: "Кошка", icon: "paw", system: false }))
      .mockResolvedValueOnce(json(list))
      .mockResolvedValueOnce(json({ deleted: true, moved: 3 }))
      .mockResolvedValueOnce(json({ message: "Cannot GET /categories" }, 404))
      .mockResolvedValueOnce(json({ message: "taken" }, 409));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.categories()).resolves.toEqual(list);
    await expect(api.createCategory({ name: "Кот", icon: "paw" })).resolves.toMatchObject({ key: "c_1" });
    await api.patchCategory("c_1", { name: "Кошка" });
    await api.reorderCategories(["c_1", "groceries"]);
    await expect(api.deleteCategory("c_1")).resolves.toEqual({ deleted: true, moved: 3 });
    await expect(api.categories()).resolves.toBeNull();
    await expect(api.createCategory({ name: "Кот", icon: "paw" })).rejects.toMatchObject({ status: 409 });
    const calls = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url.replace("https://api.example.test", ""), init.body]);
    expect(calls.slice(0, 5)).toEqual([
      ["GET", "/categories", undefined],
      ["POST", "/categories", JSON.stringify({ name: "Кот", icon: "paw" })],
      ["PATCH", "/categories/c_1", JSON.stringify({ name: "Кошка" })],
      ["PUT", "/categories/order", JSON.stringify({ keys: ["c_1", "groceries"] })],
      ["DELETE", "/categories/c_1", undefined],
    ]);
  });

  it("reads today's observation, marks it shown and dismisses it (В7); an older server has none", async () => {
    const o = { kind: "spike", period: "month", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-19" };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ observation: o }))
      .mockResolvedValueOnce(json({ observation: null }))
      .mockResolvedValueOnce(json({ observation: o }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ message: "Cannot GET /observations/today" }, 404))
      .mockResolvedValueOnce(json({ message: "not today's observation" }, 409));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await expect(api.observation()).resolves.toEqual(o);
    await expect(api.observation()).resolves.toBeNull();
    await expect(api.observationShown({ kind: "spike", category: "cafe" })).resolves.toEqual(o);
    await expect(api.dismissObservation({ kind: "subscriptions", category: null })).resolves.toBeUndefined();
    await expect(api.observation()).resolves.toBeNull();
    await expect(api.observationShown({ kind: "spike", category: "cafe" })).rejects.toMatchObject({ status: 409 });
    const calls = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => [init.method, url.replace("https://api.example.test", ""), init.body]);
    expect(calls.slice(0, 4)).toEqual([
      ["GET", "/observations/today", undefined],
      ["GET", "/observations/today", undefined],
      ["POST", "/observations/shown", JSON.stringify({ kind: "spike", category: "cafe" })],
      ["POST", "/observations/dismiss", JSON.stringify({ kind: "subscriptions", category: null })],
    ]);
  });

  it("login sends no token and returns the token string", async () => {
    const fetchImpl = vi.fn(async () => json({ token: "abc" }));
    const { api } = setup(fetchImpl as unknown as typeof fetch, null);
    await expect(api.login("pw", "iPhone")).resolves.toBe("abc");
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("calls onUnauthorized on 401 for authed requests", async () => {
    const { api, onUnauthorized } = setup((async () => json({}, 401)) as unknown as typeof fetch);
    await expect(api.today()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("a 401 on login is a wrong password, not a lost session", async () => {
    const { api, onUnauthorized } = setup((async () => json({}, 401)) as unknown as typeof fetch, null);
    await expect(api.login("bad", "iPhone")).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("maps a failed fetch to NetworkError and other statuses to ApiError", async () => {
    const down = setup((async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch);
    await expect(down.api.today()).rejects.toBeInstanceOf(NetworkError);
    const bad = setup((async () => json({}, 500)) as unknown as typeof fetch);
    await expect(bad.api.today()).rejects.toMatchObject({ status: 500 });
    await expect(bad.api.today()).rejects.toBeInstanceOf(ApiError);
  });

  it("sends group and a URL-encoded search with the transactions query", async () => {
    const fetchImpl = vi.fn(async () => json({ items: [], nextCursor: null, dayTotals: {} }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.transactions({ group: "spend", q: "кафе & co" });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(`https://api.example.test/transactions?group=spend&q=${encodeURIComponent("кафе & co")}`);
  });

  it("asks for the payments outside the limit and for one place only when told to (Я8)", async () => {
    const fetchImpl = vi.fn(async () => json({ items: [], nextCursor: null, dayTotals: {} }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.transactions({ group: "spend", other: true, from: "2026-11-01", to: "2026-11-16" });
    await api.transactions({ group: "spend", place: "00000000000000b2" });
    await api.transactions({ group: "spend" });
    const urls = (fetchImpl.mock.calls as unknown as [string][]).map(([u]) => u.replace("https://api.example.test", ""));
    expect(urls).toEqual([
      "/transactions?group=spend&other=true&from=2026-11-01&to=2026-11-16",
      "/transactions?group=spend&place=00000000000000b2",
      "/transactions?group=spend",
    ]);
  });

  it("creates, patches and deletes goals under /plan/goals", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.goals();
    await api.createGoal({ name: "Подушка", target_cents: 500000 });
    await api.patchGoal(3, { saved_cents: 100 });
    await api.deleteGoal(3);
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([u, i]) => [i.method ?? "GET", u.replace("https://api.example.test", "")])).toEqual([
      ["GET", "/plan/goals"],
      ["POST", "/plan/goals"],
      ["PATCH", "/plan/goals/3"],
      ["DELETE", "/plan/goals/3"],
    ]);
  });

  it("sends a goal's place, and null to take it off its place (ЯМ5)", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.createGoal({ name: "Отпуск", target_cents: 9_000_000, place: { source: "manual", id: 9 } });
    await api.patchGoal(3, { place: null, saved_cents: 30_000 });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([, i]) => JSON.parse(String(i.body)))).toEqual([
      { name: "Отпуск", target_cents: 9_000_000, place: { source: "manual", id: 9 } },
      { place: null, saved_cents: 30_000 },
    ]);
  });

  it("builds the transactions query and sends edits with PATCH", async () => {
    const fetchImpl = vi.fn(async () => json({ items: [], nextCursor: null, dayTotals: {} }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.transactions({ cursor: "a b", needsLabel: true });
    await api.transactions({});
    await api.editTransaction(7, { category: "cafe", applyToSimilar: true });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe("https://api.example.test/transactions?cursor=a%20b&needsLabel=true");
    expect(calls[1]![0]).toBe("https://api.example.test/transactions");
    expect(calls[2]![0]).toBe("https://api.example.test/transactions/7");
    expect(calls[2]![1].method).toBe("PATCH");
    expect(calls[2]![1].body).toBe(JSON.stringify({ category: "cafe", applyToSimilar: true }));
  });

  it("makes, changes and undoes an exchange on the transfer's own route, the body as it was given (О1)", async () => {
    const fetchImpl = vi.fn(async () => json({ id: 7 }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.setExchange(7, { target: "manual", balanceId: 9, received: 10_000 });
    await api.setExchange(7, { target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true });
    await api.setExchange(7, { target: "cash", received: 150_000 });
    await expect(api.undoExchange(7)).resolves.toEqual({ id: 7 });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url, init]) => `${init.method} ${url.replace("https://api.example.test", "")}`)).toEqual([
      "PUT /transactions/7/exchange",
      "PUT /transactions/7/exchange",
      "PUT /transactions/7/exchange",
      "DELETE /transactions/7/exchange",
    ]);
    // A server from before «уже учтено» refuses a body that names the mark: it is absent unless given.
    expect(calls[0]![1].body).toBe(JSON.stringify({ target: "manual", balanceId: 9, received: 10_000 }));
    expect(calls[1]![1].body).toBe(JSON.stringify({ target: "manual", balanceId: 9, received: 10_000, alreadyCounted: true }));
    expect(calls[2]![1].body).toBe(JSON.stringify({ target: "cash", received: 150_000 }));
    expect(calls[3]![1].body).toBeUndefined();
  });

  it("an older server without exchanges answers 404, which is an ordinary failure", async () => {
    const { api } = setup((async () => json({}, 404)) as unknown as typeof fetch);
    await expect(api.setExchange(7, { target: "cash", received: 150_000 })).rejects.toMatchObject({ status: 404 });
  });

  it("asks for one account's operations together with the other filters, and never sends an empty account (Д1)", async () => {
    const fetchImpl = vi.fn(async () => json({ items: [], nextCursor: null, dayTotals: {} }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.transactions({ group: "spend", account: "white", category: "cafe", want: true, from: "2026-11-01", to: "2026-11-19" });
    await api.transactions({ group: "income" });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe("https://api.example.test/transactions?group=spend&account=white&category=cafe&want=true&from=2026-11-01&to=2026-11-19");
    expect(calls[1]![0]).toBe("https://api.example.test/transactions?group=income");
  });

  it("asks for «желаемое» over days and sends a purchase's side alone (В6)", async () => {
    const fetchImpl = vi.fn(async () => json({ items: [], nextCursor: null, dayTotals: {} }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.transactions({ group: "spend", want: true, from: "2026-11-01", to: "2026-11-19" });
    await api.editTransaction(7, { want: true });
    await api.editTransaction(7, { want: null });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe("https://api.example.test/transactions?group=spend&want=true&from=2026-11-01&to=2026-11-19");
    // Never with applyToSimilar: the server refuses the two together.
    expect(calls[1]![1].body).toBe(JSON.stringify({ want: true }));
    expect(calls[2]![1].body).toBe(JSON.stringify({ want: null }));
  });

  it("sends a category's side when it is made or changed (В6)", async () => {
    const fetchImpl = vi.fn(async () => json({ key: "c_1", name: "Кот", icon: "paw", system: false, want: true }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.createCategory({ name: "Кот", icon: "paw", want: true });
    await api.patchCategory("c_1", { want: false });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![1].body).toBe(JSON.stringify({ name: "Кот", icon: "paw", want: true }));
    expect(calls[1]![1].body).toBe(JSON.stringify({ want: false }));
  });

  it("covers labels, settings, payments, loans and the push token", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const { api } = setup(fetchImpl as unknown as typeof fetch);
    await api.labelRecipient("0123456789abcdef", "help");
    await api.patchSettings({ limit_visual: "ring" });
    await api.previewSettings(10_000_000);
    await api.markPaid(3);
    await api.deleteLoan(7);
    await api.cancelBridge();
    await api.createLoan({ amount: 500000, received_on: "2026-11-02", note: "x" });
    await api.registerPushToken("ExponentPushToken[abc]");
    await api.repayLoan(7, { amount: 1000, date: "2026-11-02" });
    await api.loanHistory();
    await api.recipient("0123456789abcdef");
    await api.repayOldLoans();
    await api.expectedIncomes();
    await api.createExpectedIncome({ source: "fop", amount: 1, currency: "UAH", window_start_day: 1, window_end_day: 2 });
    await api.patchExpectedIncome(1, { amount: 2 });
    await api.deleteExpectedIncome(1);
    await api.incomeEvents();
    await api.recurring();
    await api.createRecurring({ name: "a", amount: 1, currency: "UAH", day_of_month: 1 });
    await api.patchRecurring(1, { amount: 2 });
    await api.deleteRecurring(1);
    await api.patchPayment(1, { amount: 2 });
    await api.deletePayment(1);
    await api.createInstallment({ name: "a b", amount: 1, currency: "UAH", remaining: 2, first_due: "2026-12-01" });
    await api.patchInstallment("a b", { amount: 2 });
    await api.deleteInstallment("a b");
    await api.calendar("2026-11");
    await api.makeOneOff(3, { name: "a", amount: 1, currency: "UAH", due_on: "2026-12-01" });
    await api.makeMonthly(4, { name: "a", amount: 1, currency: "UAH", day_of_month: 1 });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([u, i]) => `${i.method} ${u.replace("https://api.example.test", "")}`)).toEqual([
      "POST /recipients/label",
      "PATCH /settings",
      "POST /settings/preview",
      "POST /plan/payments/3/mark-paid",
      "DELETE /plan/loans/7",
      "DELETE /bridge",
      "POST /plan/loans",
      "POST /devices/push-token",
      "POST /plan/loans/7/repay",
      "GET /plan/loans/history",
      "GET /recipients/0123456789abcdef",
      "POST /plan/loans/old/repaid",
      "GET /plan/expected-incomes",
      "POST /plan/expected-incomes",
      "PATCH /plan/expected-incomes/1",
      "DELETE /plan/expected-incomes/1",
      "GET /plan/incomes",
      "GET /plan/recurring",
      "POST /plan/recurring",
      "PATCH /plan/recurring/1",
      "DELETE /plan/recurring/1",
      "PATCH /plan/payments/1",
      "DELETE /plan/payments/1",
      "POST /plan/installments",
      "PATCH /plan/installments/a%20b",
      "DELETE /plan/installments/a%20b",
      "GET /today/calendar?month=2026-11",
      "POST /plan/recurring/3/make-one-off",
      "POST /plan/payments/4/make-monthly",
    ]);
    expect(calls[2]![1].body).toBe(JSON.stringify({ lifestyleCap: 10_000_000 }));
    expect(calls[7]![1].body).toBe(JSON.stringify({ token: "ExponentPushToken[abc]" }));
  });
});
