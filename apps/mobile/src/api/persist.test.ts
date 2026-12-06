import { describe, expect, it } from "vitest";
import { createStorePersister, shouldPersist, slimClient, type KeyValueStore } from "./persist";

function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
}

const client = { timestamp: 1, buster: "", clientState: { mutations: [], queries: [] } };

describe("store persister", () => {
  it("round-trips and removes", async () => {
    const store = memory();
    const p = createStorePersister(store, "key");
    expect(await p.restoreClient()).toBeUndefined();
    await p.persistClient(client);
    expect(await p.restoreClient()).toEqual(client);
    await p.removeClient();
    expect(store.data.size).toBe(0);
  });

  it("ignores a corrupt entry", async () => {
    const store = memory();
    store.data.set("key", "{not json");
    expect(await createStorePersister(store, "key").restoreClient()).toBeUndefined();
  });
});

describe("failing store", () => {
  const broken: KeyValueStore = {
    get: async () => {
      throw new Error("keychain");
    },
    set: async () => {
      throw new Error("keychain");
    },
    remove: async () => {
      throw new Error("keychain");
    },
  };
  it("never rejects", async () => {
    const p = createStorePersister(broken, "key");
    await expect(p.persistClient(client)).resolves.toBeUndefined();
    await expect(p.restoreClient()).resolves.toBeUndefined();
    await expect(p.removeClient()).resolves.toBeUndefined();
  });
});

describe("shouldPersist", () => {
  const q = (key: unknown[], status: string, data: unknown = {}) => ({ queryKey: key, state: { status, data } }) as never;

  it("keeps a successful Today query", () => {
    expect(shouldPersist(q(["today"], "success"))).toBe(true);
    expect(shouldPersist(q(["today"], "error"))).toBe(false);
    expect(shouldPersist(q(["bridge-preview", 1], "success"))).toBe(false);
  });

  it("keeps the capital of the period «Сегодня» opens on (30 days back), and no other span (К3)", () => {
    const days = { days: [] };
    expect(shouldPersist(q(["capital", "2026-11-05", "2026-12-05"], "success", days))).toBe(true);
    expect(shouldPersist(q(["capital", "2026-11-28", "2026-12-05"], "success", days))).toBe(false);
    expect(shouldPersist(q(["capital", "2025-12-05", "2026-12-05"], "success", days))).toBe(false);
    expect(shouldPersist(q(["capital", "2026-11-05", "2026-12-05"], "error", days))).toBe(false);
    // An older server's «no capital» is not worth keeping, nor is a query with no span yet.
    expect(shouldPersist(q(["capital", "2026-11-05", "2026-12-05"], "success", null))).toBe(false);
    expect(shouldPersist(q(["capital", "", ""], "success", days))).toBe(false);
  });
});

describe("slimClient", () => {
  const day = (date: string) => ({
    date,
    cards: 1,
    fop: 2,
    binance: 3,
    cash: 4,
    setAside: 5,
    creditUsed: 6,
    loans: 7,
    total: 8,
    items: [{ group: "own", kind: "black", name: "Чёрная карта", uah: 1 }],
    writtenAt: `${date}T10:00:00.000Z`,
  });
  const query = (queryKey: unknown[], data: unknown) => ({ queryKey, queryHash: JSON.stringify(queryKey), state: { status: "success", data } });
  const state = (queries: unknown[]) => ({ timestamp: 1, buster: "", clientState: { mutations: [], queries } }) as never;

  it("of the capital answers only the latest is stored, its days without their items; Today is stored as it is", () => {
    const today = query(["today"], { date: "2026-12-05" });
    const older = query(["capital", "2026-11-04", "2026-12-04"], { days: [day("2026-12-04")] });
    const latest = query(["capital", "2026-11-05", "2026-12-05"], { days: [day("2026-12-04"), day("2026-12-05")] });
    const slim = slimClient(state([older, today, latest]));
    expect(slim.clientState.queries.map((q) => q.queryKey)).toEqual([["today"], ["capital", "2026-11-05", "2026-12-05"]]);
    expect(slim.clientState.queries[0]).toEqual(today);
    const stored = slim.clientState.queries[1]!.state.data as { days: ReturnType<typeof day>[] };
    expect(stored.days).toEqual([
      { ...day("2026-12-04"), items: [] },
      { ...day("2026-12-05"), items: [] },
    ]);
    // What is in memory is not touched.
    expect((latest.state.data as { days: ReturnType<typeof day>[] }).days[0]!.items).toHaveLength(1);
  });

  it("a month of days stays small: well under what «Сегодня» itself takes", () => {
    const days = Array.from({ length: 31 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, "0")}`));
    const slim = slimClient(state([query(["capital", "2026-11-05", "2026-12-05"], { days })]));
    expect(JSON.stringify(slim).length).toBeLessThan(8_000);
  });

  it("the persister stores the slim form", async () => {
    const store = memory();
    const p = createStorePersister(store, "key");
    await p.persistClient(state([query(["capital", "2026-11-05", "2026-12-05"], { days: [day("2026-12-05")] })]));
    const restored = await p.restoreClient();
    expect((restored!.clientState.queries[0]!.state.data as { days: { items: unknown[] }[] }).days[0]!.items).toEqual([]);
  });
});
