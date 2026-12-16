// The outbox: every change the user makes on GitHub is saved locally first,
// then sent. If the network is down the change waits and is sent on the next sync.
import { gh, GitHubError, storeGet, storeSet } from "./native";

export type OutboxEntry = {
  id: string;
  /** Shown to the user, for example "Approve acme/api#12". */
  label: string;
  method: string;
  path: string;
  body?: unknown;
  createdAt: string;
  /** Set when GitHub rejected the change. The entry stays until the user retries or discards it. */
  error?: string;
};

const KEY = "outbox";

let entries: OutboxEntry[] = [];
let loaded = false;
let flushing: Promise<void> | null = null;
const listeners = new Set<(entries: OutboxEntry[]) => void>();

function publish() {
  for (const listener of listeners) listener(entries);
}

async function save() {
  await storeSet(KEY, entries);
  publish();
}

export async function loadOutbox(): Promise<OutboxEntry[]> {
  if (!loaded) {
    entries = (await storeGet<OutboxEntry[]>(KEY)) ?? [];
    loaded = true;
  }
  return entries;
}

export function subscribeOutbox(listener: (entries: OutboxEntry[]) => void): () => void {
  listeners.add(listener);
  listener(entries);
  return () => listeners.delete(listener);
}

/** Save a change and try to send it right away. Resolves once it is saved. */
export async function enqueue(entry: Omit<OutboxEntry, "id" | "createdAt">): Promise<void> {
  await loadOutbox();
  entries = [
    ...entries,
    { ...entry, id: crypto.randomUUID(), createdAt: new Date().toISOString() },
  ];
  await save();
  void flushOutbox();
}

export async function discard(id: string): Promise<void> {
  entries = entries.filter((e) => e.id !== id);
  await save();
}

export async function retry(id: string): Promise<void> {
  entries = entries.map((e) => (e.id === id ? { ...e, error: undefined } : e));
  await save();
  await flushOutbox();
}

/** Send waiting changes in order. Stops at the first network failure. */
export function flushOutbox(): Promise<void> {
  flushing ??= (async () => {
    try {
      await loadOutbox();
      for (;;) {
        const next = entries.find((e) => !e.error);
        if (!next) return;
        try {
          await gh(next.path, { method: next.method, body: next.body });
          entries = entries.filter((e) => e.id !== next.id);
        } catch (error) {
          if (!(error instanceof GitHubError)) return; // offline: try again later
          entries = entries.map((e) =>
            e.id === next.id ? { ...e, error: `${error.status}: ${error.message}` } : e,
          );
        }
        await save();
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}
