import type { Persister, PersistedClient } from "@tanstack/react-query-persist-client";
import type { Query } from "@tanstack/react-query";
import type { CapitalDto } from "@hale/contracts";
import { DEFAULT_PERIOD, PERIODS } from "../capital";

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** A TanStack Query persister over any small key-value store (the Keychain in the app). What is stored is `slimClient`'s. */
export function createStorePersister(store: KeyValueStore, key: string): Persister {
  return {
    // The cache is a convenience: a failing store must never break the screen.
    persistClient: async (client: PersistedClient) => {
      try {
        await store.set(key, JSON.stringify(slimClient(client)));
      } catch {
        // ignored
      }
    },
    restoreClient: async () => {
      try {
        const raw = await store.get(key);
        return raw === null ? undefined : (JSON.parse(raw) as PersistedClient);
      } catch {
        return undefined;
      }
    },
    removeClient: async () => {
      try {
        await store.remove(key);
      } catch {
        // ignored
      }
    },
  };
}

const CAPITAL = "capital";
const DAY_MS = 86_400_000;
/** How far back the period «Сегодня» opens on starts. */
const DEFAULT_DAYS = PERIODS.find((p) => p.key === DEFAULT_PERIOD)!.days;

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * What goes to the device: the last good Today response, and the capital of the period «Сегодня» opens on (task К3),
 * so a cold start draws the screen it will have before any answer. Previews, the other periods and anything else
 * stay in memory. An older server's «no capital» (null) is not kept.
 */
export function shouldPersist(query: Pick<Query, "queryKey" | "state">): boolean {
  if (query.state.status !== "success") return false;
  const [name, from, to] = query.queryKey;
  if (name === "today") return true;
  if (name !== CAPITAL || !isDate(from) || !isDate(to) || query.state.data == null) return false;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) === DEFAULT_DAYS;
}

/**
 * The client as it is stored. The capital is asked for by span, so every day leaves an answer of its own in memory:
 * only the latest (the one whose span ends last) is stored, and its days go without their `items` — the screen does
 * not show them, and they are most of a day's size. A month is then about 6 KB beside Today's own response. The
 * client in memory is not touched.
 */
export function slimClient(client: PersistedClient): PersistedClient {
  const queries = client.clientState.queries;
  const latest = queries.filter((q) => q.queryKey[0] === CAPITAL).reduce<string>((max, q) => (String(q.queryKey[2]) > max ? String(q.queryKey[2]) : max), "");
  return {
    ...client,
    clientState: {
      ...client.clientState,
      queries: queries
        .filter((q) => q.queryKey[0] !== CAPITAL || q.queryKey[2] === latest)
        .map((q) => {
          const data = q.state.data as CapitalDto | null | undefined;
          if (q.queryKey[0] !== CAPITAL || !data || !Array.isArray(data.days)) return q;
          return { ...q, state: { ...q.state, data: { ...data, days: data.days.map((d) => ({ ...d, items: [] })) } } };
        }),
    },
  };
}
