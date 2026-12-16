import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InboxView } from "./components/InboxView";
import { PullView } from "./components/PullView";
import { isTyping } from "./components/keys";
import { fetchInbox, fetchPull, fetchViewer, type Pull } from "./lib/github";
import {
  DEFAULT_RULES,
  groupItems,
  lastLooked,
  markDone,
  markNotDone,
  markSeen,
  mergeItems,
  tabOf,
  toggleLater,
  type Item,
  type ItemState,
  type States,
  type Tab,
} from "./lib/inbox";
import { openInBrowser, storeGet, storeSet } from "./lib/native";
import {
  discard,
  enqueue,
  flushOutbox,
  loadOutbox,
  retry,
  subscribeOutbox,
  type OutboxEntry,
} from "./lib/outbox";
import { ago } from "./lib/time";
import "./styles.css";

const SYNC_EVERY_MS = 2 * 60 * 1000;
const PREFETCH_LIMIT = 25;
const TABS: Tab[] = ["inbox", "later", "done"];

type SyncStatus = { busy: boolean; at?: string; error?: string };

const SHORTCUTS: [string, string][] = [
  ["J / K", "Move down / up"],
  ["Enter", "Open the pull request"],
  ["E", "Mark done (or bring back, in Done)"],
  ["L", "Save for later (or bring back)"],
  ["O", "Open on GitHub"],
  ["R", "Sync now"],
  ["1 / 2 / 3", "Inbox / Later / Done"],
  ["V", "In a pull request: mark the file reviewed"],
  ["C", "In a pull request: write a comment"],
  ["Esc", "Back to the inbox"],
  ["/", "Show or hide this list"],
];

export default function App() {
  const [viewer, setViewer] = useState("");
  const [items, setItems] = useState<Record<string, Item>>({});
  const [states, setStates] = useState<States>({});
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("inbox");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; since?: string } | null>(null);
  const [sync, setSync] = useState<SyncStatus>({ busy: false });
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [showOutbox, setShowOutbox] = useState(false);
  const [help, setHelp] = useState(false);

  // The sync loop runs outside React's render cycle, so it reads the latest values from refs.
  const itemsRef = useRef(items);
  const statesRef = useRef(states);
  const syncing = useRef(false);

  const changeState = useCallback((id: string, change: (s: ItemState | undefined) => ItemState) => {
    const next = { ...statesRef.current, [id]: change(statesRef.current[id]) };
    statesRef.current = next;
    setStates(next);
    void storeSet("states", next);
  }, []);

  const syncNow = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    setSync((s) => ({ ...s, busy: true, error: undefined }));
    try {
      await flushOutbox();
      const fetched = await fetchInbox();
      const merged = mergeItems(itemsRef.current, fetched, statesRef.current);
      itemsRef.current = merged;
      setItems(merged);
      await storeSet("items", merged);
      setSync({ busy: false, at: new Date().toISOString() });
      void prefetch(merged, statesRef.current);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setSync((s) => ({ busy: false, at: s.at, error: message }));
    } finally {
      syncing.current = false;
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const [savedItems, savedStates, savedViewer] = await Promise.all([
        storeGet<Record<string, Item>>("items"),
        storeGet<States>("states"),
        storeGet<string>("viewer"),
        loadOutbox(),
      ]);
      itemsRef.current = savedItems ?? {};
      statesRef.current = savedStates ?? {};
      setItems(itemsRef.current);
      setStates(statesRef.current);
      setViewer(savedViewer ?? "");
      setLoaded(true);
      void syncNow();
      try {
        const login = await fetchViewer();
        setViewer(login);
        await storeSet("viewer", login);
      } catch {
        // The sync status already reports connection problems.
      }
    })();
    const timer = setInterval(() => void syncNow(), SYNC_EVERY_MS);
    const stop = subscribeOutbox(setOutbox);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [syncNow]);

  const byTab = useMemo(() => {
    const result: Record<Tab, Item[]> = { inbox: [], later: [], done: [] };
    for (const item of Object.values(items)) result[tabOf(item, states[item.id])].push(item);
    return result;
  }, [items, states]);

  const groups = useMemo(
    () =>
      tab === "inbox"
        ? groupItems(byTab.inbox, DEFAULT_RULES)
        : groupItems(byTab[tab], [{ name: tab === "later" ? "Later" : "Done" }]),
    [byTab, tab],
  );
  const visible = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const selected = visible.find((i) => i.id === selectedId) ?? visible[0];

  const openItem = useCallback(
    (item: Item) => {
      if (item.kind !== "pr") {
        openInBrowser(item.url);
        changeState(item.id, (s) => markSeen(s, new Date().toISOString()));
        return;
      }
      setOpen({ id: item.id, since: lastLooked(statesRef.current[item.id]) });
      changeState(item.id, (s) => markSeen(s, new Date().toISOString()));
    },
    [changeState],
  );

  /** Select the neighbour of an item that is about to leave the list. */
  const selectAfter = useCallback(
    (id: string) => {
      const index = visible.findIndex((i) => i.id === id);
      const neighbour = visible[index + 1] ?? visible[index - 1];
      setSelectedId(neighbour?.id ?? null);
    },
    [visible],
  );

  const toggleDone = useCallback(
    (item: Item) => {
      const done = tabOf(item, statesRef.current[item.id]) === "done";
      selectAfter(item.id);
      if (done) {
        changeState(item.id, markNotDone);
        return;
      }
      changeState(item.id, (s) => markDone(s, new Date().toISOString()));
      if (item.threadId) {
        void enqueue({
          label: `Mark ${item.id} as read`,
          method: "PATCH",
          path: `/notifications/threads/${item.threadId}`,
        });
      }
    },
    [changeState, selectAfter],
  );

  const toggleItemLater = useCallback(
    (item: Item) => {
      selectAfter(item.id);
      changeState(item.id, toggleLater);
    },
    [changeState, selectAfter],
  );

  useEffect(() => {
    if (open) return; // The pull request view handles its own keys.
    function onKey(event: KeyboardEvent) {
      if (isTyping(event)) return;
      const index = selected ? visible.indexOf(selected) : -1;
      switch (event.key) {
        case "j":
        case "ArrowDown":
          setSelectedId(visible[Math.min(index + 1, visible.length - 1)]?.id ?? null);
          break;
        case "k":
        case "ArrowUp":
          setSelectedId(visible[Math.max(index - 1, 0)]?.id ?? null);
          break;
        case "Enter":
          if (selected) openItem(selected);
          break;
        case "e":
          if (selected) toggleDone(selected);
          break;
        case "l":
          if (selected) toggleItemLater(selected);
          break;
        case "o":
          if (selected) openInBrowser(selected.url);
          break;
        case "r":
          void syncNow();
          break;
        case "1":
        case "2":
        case "3":
          setTab(TABS[Number(event.key) - 1]);
          setSelectedId(null);
          break;
        case "/":
        case "?":
          setHelp((h) => !h);
          break;
        case "Escape":
          setHelp(false);
          setShowOutbox(false);
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, selected, visible, openItem, toggleDone, toggleItemLater, syncNow]);

  const openedItem = open ? items[open.id] : undefined;
  if (open && openedItem) {
    const close = () => {
      setOpen(null);
      setSelectedId(openedItem.id);
    };
    return (
      <PullView
        key={openedItem.id}
        item={openedItem}
        viewer={viewer}
        since={open.since}
        isLater={!!states[openedItem.id]?.later}
        onBack={close}
        onDone={() => {
          toggleDone(openedItem);
          setOpen(null);
        }}
        onLater={() => {
          toggleItemLater(openedItem);
          setOpen(null);
        }}
      />
    );
  }

  const failed = outbox.filter((e) => e.error).length;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">Sift</div>
        <nav className="tabs">
          {TABS.map((name, i) => (
            <button
              key={name}
              className={tab === name ? "active" : ""}
              onClick={() => {
                setTab(name);
                setSelectedId(null);
              }}
            >
              {name[0].toUpperCase() + name.slice(1)}
              <span className="count">{byTab[name].length}</span>
              <kbd>{i + 1}</kbd>
            </button>
          ))}
        </nav>
        <div className="status">
          {outbox.length > 0 && (
            <button className={failed ? "danger" : ""} onClick={() => setShowOutbox((s) => !s)}>
              Outbox {outbox.length}
              {failed > 0 && ` · ${failed} failed`}
            </button>
          )}
          <span className={sync.error ? "bad" : "muted"} title={sync.error}>
            {sync.busy
              ? "Syncing…"
              : sync.error
                ? `Sync failed: ${sync.error}`
                : sync.at
                  ? `Synced ${ago(sync.at)} ago`
                  : ""}
          </span>
          <button onClick={() => void syncNow()} disabled={sync.busy}>
            Sync <kbd>R</kbd>
          </button>
          <button onClick={() => setHelp((h) => !h)}>
            Keys <kbd>/</kbd>
          </button>
        </div>
      </header>

      {showOutbox && outbox.length > 0 && (
        <div className="panel">
          <h2>Waiting to be sent to GitHub</h2>
          <ul>
            {outbox.map((entry) => (
              <li key={entry.id}>
                <span>{entry.label}</span>
                <span className={entry.error ? "bad" : "muted"}>
                  {entry.error ?? "waiting for a connection"}
                </span>
                <button onClick={() => void retry(entry.id)}>Retry</button>
                <button onClick={() => void discard(entry.id)}>Discard</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {help && (
        <div className="panel">
          <h2>Keyboard shortcuts</h2>
          <dl className="shortcuts">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={keys}>
                <dt>
                  <kbd>{keys}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <InboxView
        tab={tab}
        groups={groups}
        states={states}
        selectedId={selected?.id ?? null}
        loading={!loaded || (sync.busy && Object.keys(items).length === 0)}
        onSelect={setSelectedId}
        onOpen={openItem}
      />
    </div>
  );
}

/** Download inbox pull requests ahead of time, so they open at once. */
async function prefetch(items: Record<string, Item>, states: States): Promise<void> {
  const queue = Object.values(items)
    .filter((item) => item.kind === "pr" && tabOf(item, states[item.id]) === "inbox")
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, PREFETCH_LIMIT);

  async function worker() {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        const cached = await storeGet<Pull>(`pull:${item.id}`);
        if (cached && cached.fetchedAt >= item.updatedAt) continue;
        await storeSet(`pull:${item.id}`, await fetchPull(item.owner, item.repo, item.number));
      } catch {
        // Prefetching is a convenience; the pull request loads when it is opened.
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}
