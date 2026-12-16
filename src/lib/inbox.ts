// The inbox model: what an item is, where it sits (inbox, later, done),
// and which group it falls into. Everything here is pure, so it is easy to test.

export type Reason =
  | "review_requested"
  | "author"
  | "assigned"
  | "mention"
  | "team_mention"
  | "comment"
  | "subscribed"
  | "other";

export type Item = {
  /** `owner/repo#number` */
  id: string;
  kind: "pr" | "issue";
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  /** When GitHub last saw activity on the item (ISO time). */
  updatedAt: string;
  draft: boolean;
  reasons: Reason[];
  /** The unread GitHub notification thread for this item, if there is one. */
  threadId?: string;
};

/** What the user has done with an item. All times are local wall-clock ISO times. */
export type ItemState = {
  doneAt?: string;
  seenAt?: string;
  later?: boolean;
};

export type States = Record<string, ItemState>;

export type Tab = "inbox" | "later" | "done";

export function itemId(owner: string, repo: string, number: number): string {
  return `${owner}/${repo}#${number}`;
}

/** Done items come back to the inbox when something happens after they were marked done. */
export function isDone(item: Item, state: ItemState | undefined): boolean {
  return !!state?.doneAt && !changedSince(item, state.doneAt);
}

/** True when the item was opened or marked done before, and has changed since. */
export function hasNewActivity(item: Item, state: ItemState | undefined): boolean {
  const last = lastLooked(state);
  return !!last && changedSince(item, last);
}

/** When the user last opened the item or marked it done. */
export function lastLooked(state: ItemState | undefined): string | undefined {
  return latest(state?.seenAt, state?.doneAt);
}

/**
 * The user's own comment or review reaches GitHub a moment after they press
 * "done", and it moves the item's update time. Without this margin their own
 * action would bring the item straight back.
 */
const OWN_ACTION_MARGIN_MS = 30_000;

function changedSince(item: Item, time: string): boolean {
  return Date.parse(item.updatedAt) > Date.parse(time) + OWN_ACTION_MARGIN_MS;
}

export function isUnseen(state: ItemState | undefined): boolean {
  return !state?.seenAt && !state?.doneAt;
}

function latest(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

export function tabOf(item: Item, state: ItemState | undefined): Tab {
  if (isDone(item, state)) return "done";
  if (state?.later) return "later";
  return "inbox";
}

export function markDone(state: ItemState | undefined, now: string): ItemState {
  return { ...state, doneAt: now, seenAt: now, later: false };
}

export function markNotDone(state: ItemState | undefined): ItemState {
  const { doneAt: _doneAt, ...rest } = state ?? {};
  return rest;
}

export function markSeen(state: ItemState | undefined, now: string): ItemState {
  return { ...state, seenAt: now };
}

export function toggleLater(state: ItemState | undefined): ItemState {
  const { doneAt: _doneAt, ...rest } = state ?? {};
  return { ...rest, later: !state?.later };
}

/** A group in the inbox. An item goes to the first rule it matches. */
export type Rule = {
  name: string;
  reasons?: Reason[];
  /** `owner/repo`, or `owner/*` */
  repos?: string[];
  authors?: string[];
  kind?: "pr" | "issue";
};

export const DEFAULT_RULES: Rule[] = [
  { name: "Your pull requests", reasons: ["author"], kind: "pr" },
  { name: "Needs your review", reasons: ["review_requested"] },
  { name: "Mentions and assignments", reasons: ["mention", "team_mention", "assigned"] },
  { name: "Everything else" },
];

export function matchesRule(item: Item, rule: Rule): boolean {
  if (rule.kind && rule.kind !== item.kind) return false;
  if (rule.reasons && !rule.reasons.some((r) => item.reasons.includes(r))) return false;
  if (rule.authors && !rule.authors.includes(item.author)) return false;
  if (rule.repos) {
    const full = `${item.owner}/${item.repo}`;
    const hit = rule.repos.some((r) => r === full || r === `${item.owner}/*`);
    if (!hit) return false;
  }
  return true;
}

export type Group = { name: string; items: Item[] };

/** Split items into groups by rule, newest activity first. Empty groups are dropped. */
export function groupItems(items: Item[], rules: Rule[]): Group[] {
  const groups: Group[] = rules.map((rule) => ({ name: rule.name, items: [] }));
  const rest: Group = { name: "Everything else", items: [] };
  for (const item of items) {
    const index = rules.findIndex((rule) => matchesRule(item, rule));
    (index === -1 ? rest : groups[index]).items.push(item);
  }
  const all = rules.some((r) => r.name === rest.name) ? groups : [...groups, rest];
  for (const group of all) {
    group.items.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }
  return all.filter((group) => group.items.length > 0);
}

/**
 * Merge freshly fetched items into the cached ones.
 * The same PR can arrive from several sources; its reasons are combined.
 * Cached items that were not fetched again are kept only while the user
 * still holds them in Later, since they are closed or no longer theirs.
 */
export function mergeItems(
  cached: Record<string, Item>,
  fetched: Item[],
  states: States,
): Record<string, Item> {
  const next: Record<string, Item> = {};
  for (const item of fetched) {
    const existing = next[item.id];
    if (!existing) {
      next[item.id] = { ...item, reasons: [...item.reasons] };
      continue;
    }
    for (const reason of item.reasons) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    }
    if (item.updatedAt > existing.updatedAt) existing.updatedAt = item.updatedAt;
    existing.threadId ??= item.threadId;
    // Search results carry the real author and draft flag; notifications do not.
    if (!existing.author) existing.author = item.author;
    existing.draft ||= item.draft;
  }
  for (const [id, item] of Object.entries(cached)) {
    if (!next[id] && states[id]?.later) next[id] = item;
  }
  return next;
}
