import { useEffect, useRef } from "react";
import {
  hasNewActivity,
  isUnseen,
  type Group,
  type Item,
  type Reason,
  type States,
  type Tab,
} from "../lib/inbox";
import { ago } from "../lib/time";

const REASON_LABELS: Partial<Record<Reason, string>> = {
  review_requested: "review requested",
  author: "yours",
  assigned: "assigned",
  mention: "mentioned",
  team_mention: "team mentioned",
};

const EMPTY: Record<Tab, string> = {
  inbox: "Nothing needs you right now.",
  later: "Nothing saved for later. Press L on an item to keep it here.",
  done: "Nothing marked done yet. Press E on an item when you are finished with it.",
};

type Props = {
  tab: Tab;
  groups: Group[];
  states: States;
  selectedId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
  onOpen: (item: Item) => void;
};

export function InboxView({ tab, groups, states, selectedId, loading, onSelect, onOpen }: Props) {
  const selectedRow = useRef<HTMLLIElement>(null);

  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  if (groups.length === 0) {
    return <div className="empty">{loading ? "Loading your inbox…" : EMPTY[tab]}</div>;
  }

  return (
    <div className="inbox">
      {groups.map((group) => (
        <section key={group.name}>
          <h2 className="group-name">
            {group.name} <span className="count">{group.items.length}</span>
          </h2>
          <ul>
            {group.items.map((item) => {
              const state = states[item.id];
              const fresh = hasNewActivity(item, state);
              const selected = item.id === selectedId;
              return (
                <li
                  key={item.id}
                  ref={selected ? selectedRow : undefined}
                  className={`row ${selected ? "selected" : ""} ${isUnseen(state) ? "unseen" : ""}`}
                  onMouseDown={() => onSelect(item.id)}
                  onDoubleClick={() => onOpen(item)}
                >
                  <span className={`dot ${fresh ? "fresh" : isUnseen(state) ? "new" : ""}`} />
                  <span className="repo">
                    {item.repo}
                    <span className="number">#{item.number}</span>
                  </span>
                  <span className="title">
                    {item.title}
                    {item.draft && <span className="chip muted">draft</span>}
                    {item.kind === "issue" && <span className="chip muted">issue</span>}
                    {fresh && <span className="chip accent">new activity</span>}
                  </span>
                  <span className="reasons">
                    {item.reasons
                      .filter((reason) => REASON_LABELS[reason])
                      .map((reason) => (
                        <span key={reason} className="chip">
                          {REASON_LABELS[reason]}
                        </span>
                      ))}
                  </span>
                  <span className="author">{item.author}</span>
                  <span className="time">{ago(item.updatedAt)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
