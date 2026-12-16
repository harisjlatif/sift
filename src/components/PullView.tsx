import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchPull, type Pull } from "../lib/github";
import type { Item } from "../lib/inbox";
import { gh, openInBrowser, storeGet, storeSet } from "../lib/native";
import { enqueue, flushOutbox } from "../lib/outbox";
import {
  isFilePartlyReviewed,
  isFileReviewed,
  reviewProgress,
  setFileReviewed,
  setHunkReviewed,
  type Reviewed,
} from "../lib/review";
import { ago } from "../lib/time";
import { DiffView, type PendingComment } from "./DiffView";
import { Html } from "./Html";
import { isTyping } from "./keys";

type Props = {
  item: Item;
  viewer: string;
  /** When the user last looked at this item. Activity after it is marked as new. */
  since?: string;
  isLater: boolean;
  onBack: () => void;
  onDone: () => void;
  onLater: () => void;
};

type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

type Entry = {
  key: string;
  time: string;
  author: string;
  what: string;
  html?: string;
  tone?: "good" | "bad";
  /** Index in the file list, for comments on a line. */
  fileIndex?: number;
};

const REVIEW_WORDS: Record<string, { what: string; tone?: "good" | "bad" }> = {
  APPROVED: { what: "approved", tone: "good" },
  CHANGES_REQUESTED: { what: "requested changes", tone: "bad" },
  COMMENTED: { what: "reviewed" },
  DISMISSED: { what: "had a review dismissed" },
};

export function PullView({ item, viewer, since, isLater, onBack, onDone, onLater }: Props) {
  const [pull, setPull] = useState<Pull | null>(null);
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [reviewed, setReviewed] = useState<Reviewed>({});
  const [pending, setPending] = useState<PendingComment[]>([]);
  /** 0 is the overview; n is file n - 1. */
  const [index, setIndex] = useState(0);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [mergeMethod, setMergeMethod] = useState("squash");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchPull(item.owner, item.repo, item.number);
      setPull(fresh);
      setError(undefined);
      await storeSet(`pull:${item.id}`, fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, [item.id, item.owner, item.repo, item.number]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [cached, savedReviewed, savedDrafts] = await Promise.all([
        storeGet<Pull>(`pull:${item.id}`),
        storeGet<Reviewed>(`reviewed:${item.id}`),
        storeGet<PendingComment[]>(`draft:${item.id}`),
      ]);
      if (cancelled) return;
      if (cached) setPull((current) => current ?? cached);
      setReviewed(savedReviewed ?? {});
      setPending(savedDrafts ?? []);
    })();
    void load();
    return () => {
      cancelled = true;
    };
  }, [item.id, load]);

  const files = pull?.files ?? [];
  const file = index > 0 ? files[index - 1] : undefined;

  const saveReviewed = useCallback(
    (next: Reviewed) => {
      setReviewed(next);
      void storeSet(`reviewed:${item.id}`, next);
    },
    [item.id],
  );

  const savePending = useCallback(
    (next: PendingComment[]) => {
      setPending(next);
      void storeSet(`draft:${item.id}`, next);
    },
    [item.id],
  );

  const toggleFileReviewed = useCallback(() => {
    if (!file) return;
    const value = !isFileReviewed(reviewed, file);
    const next = setFileReviewed(reviewed, file, value);
    saveReviewed(next);
    if (!value) return;
    // Move on to the next file that still needs reading.
    for (let step = 1; step <= files.length; step++) {
      const candidate = ((index - 1 + step) % files.length) + 1;
      if (!isFileReviewed(next, files[candidate - 1])) {
        setIndex(candidate);
        return;
      }
    }
    setIndex(0);
  }, [file, files, index, reviewed, saveReviewed]);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [index]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (isTyping(event)) return;
      switch (event.key) {
        case "Escape":
          onBack();
          break;
        case "j":
        case "ArrowDown":
          setIndex((i) => Math.min(i + 1, files.length));
          break;
        case "k":
        case "ArrowUp":
          setIndex((i) => Math.max(i - 1, 0));
          break;
        case "v":
          toggleFileReviewed();
          break;
        case "e":
          onDone();
          break;
        case "l":
          onLater();
          break;
        case "o":
          openInBrowser(item.url);
          break;
        case "r":
          void load();
          break;
        case "c":
          bodyRef.current?.focus();
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [files.length, item.url, load, onBack, onDone, onLater, toggleFileReviewed]);

  const timeline = useMemo<Entry[]>(() => {
    if (!pull) return [];
    const entries: Entry[] = [];
    for (const c of pull.comments) {
      entries.push({
        key: `c${c.id}`,
        time: c.createdAt,
        author: c.author,
        what: "commented",
        html: c.bodyHtml,
      });
    }
    for (const r of pull.reviews) {
      if (r.state === "COMMENTED" && !r.bodyHtml) continue;
      entries.push({
        key: `r${r.id}`,
        time: r.createdAt,
        author: r.author,
        html: r.bodyHtml,
        ...REVIEW_WORDS[r.state],
      });
    }
    for (const c of pull.lineComments) {
      const fileIndex = pull.files.findIndex((f) => f.filename === c.path);
      entries.push({
        key: `l${c.id}`,
        time: c.createdAt,
        author: c.author,
        what: `commented on ${c.path}${c.line ? `:${c.line}` : ""}`,
        html: c.bodyHtml,
        fileIndex: fileIndex === -1 ? undefined : fileIndex,
      });
    }
    for (const c of pull.commits) {
      entries.push({
        key: `k${c.sha}`,
        time: c.date,
        author: c.author,
        what: `pushed ${c.sha.slice(0, 7)}: ${c.message}`,
      });
    }
    return entries.sort((a, b) => (a.time < b.time ? -1 : 1));
  }, [pull]);

  const isNew = (entry: Entry) => !!since && entry.time > since && entry.author !== viewer;
  const newCount = timeline.filter(isNew).length;

  async function submit(event: ReviewEvent) {
    if (!pull || sending) return;
    const text = body.trim();
    if (event === "COMMENT" && !text && pending.length === 0) return;
    if (event === "REQUEST_CHANGES" && !text) {
      bodyRef.current?.focus();
      return;
    }
    setSending(true);
    try {
      const verb =
        event === "APPROVE" ? "Approve" : event === "COMMENT" ? "Comment on" : "Request changes on";
      await enqueue({
        label: `${verb} ${item.id}`,
        method: "POST",
        path: `/repos/${item.owner}/${item.repo}/pulls/${item.number}/reviews`,
        body: {
          commit_id: pull.headSha,
          event,
          ...(text ? { body: text } : {}),
          comments: pending.map((p) => ({
            path: p.path,
            line: p.line,
            side: p.side,
            body: p.body,
          })),
        },
      });
      setBody("");
      savePending([]);
      await flushOutbox();
      await load();
    } finally {
      setSending(false);
    }
  }

  async function merge() {
    if (!pull) return;
    setSending(true);
    try {
      await gh(`/repos/${item.owner}/${item.repo}/pulls/${item.number}/merge`, {
        method: "PUT",
        body: { merge_method: mergeMethod, sha: pull.headSha },
      });
      setConfirmMerge(false);
      await load();
    } catch (e) {
      setError(`Merge failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSending(false);
    }
  }

  if (!pull) {
    return (
      <div className="pull">
        <div className="empty">
          {error ? `Could not load ${item.id}: ${error}` : `Loading ${item.id}…`}
        </div>
      </div>
    );
  }

  const progress = reviewProgress(reviewed, files);

  return (
    <div className="pull">
      <header className="pull-head">
        <button onClick={onBack} title="Back to inbox">
          ← <kbd>esc</kbd>
        </button>
        <div className="pull-title">
          <h1>
            {pull.title} <span className="number">#{pull.number}</span>
          </h1>
          <div className="pull-meta">
            <span className={`chip state-${pull.state}`}>
              {pull.draft && pull.state === "open" ? "draft" : pull.state}
            </span>
            <span>
              {pull.owner}/{pull.repo}
            </span>
            <span>
              {pull.author} wants to merge <code>{pull.headRef}</code> into{" "}
              <code>{pull.baseRef}</code>
            </span>
            <span className="add">+{pull.additions}</span>
            <span className="del">−{pull.deletions}</span>
            {refreshing && <span className="muted">refreshing…</span>}
          </div>
        </div>
        <div className="pull-actions">
          <button onClick={() => openInBrowser(pull.url)}>
            GitHub <kbd>O</kbd>
          </button>
          <button onClick={onLater}>
            {isLater ? "Back to inbox" : "Later"} <kbd>L</kbd>
          </button>
          <button className="primary" onClick={onDone}>
            Done <kbd>E</kbd>
          </button>
        </div>
      </header>

      {error && <div className="banner error">{error}</div>}

      <div className="pull-body">
        <nav className="files">
          <button className={`file ${index === 0 ? "selected" : ""}`} onClick={() => setIndex(0)}>
            <span className="file-name">Overview</span>
            {newCount > 0 && <span className="chip accent">{newCount} new</span>}
          </button>
          <div className="files-title">
            Files{" "}
            <span className="count">
              {progress.done}/{progress.total} reviewed
            </span>
          </div>
          {files.map((f, i) => {
            const done = isFileReviewed(reviewed, f);
            const changed = isFilePartlyReviewed(reviewed, f);
            const name = f.filename.split("/").pop();
            const dir = f.filename.slice(0, f.filename.length - (name?.length ?? 0));
            return (
              <button
                key={f.filename}
                className={`file ${index === i + 1 ? "selected" : ""} ${done ? "reviewed" : ""}`}
                onClick={() => setIndex(i + 1)}
                title={f.filename}
              >
                <span className="check">{done ? "✓" : changed ? "●" : ""}</span>
                <span className="file-name">
                  <span className="dir">{dir}</span>
                  {name}
                </span>
                <span className="add">+{f.additions}</span>
                <span className="del">−{f.deletions}</span>
              </button>
            );
          })}
        </nav>

        <main className="pull-main" ref={mainRef}>
          {file ? (
            <>
              <div className="file-head">
                <code>{file.filename}</code>
                {file.previous_filename && (
                  <span className="muted">renamed from {file.previous_filename}</span>
                )}
                <span className="chip muted">{file.status}</span>
                <button onClick={toggleFileReviewed}>
                  {isFileReviewed(reviewed, file) ? "✓ Reviewed" : "Mark file reviewed"}{" "}
                  <kbd>V</kbd>
                </button>
              </div>
              <DiffView
                key={file.filename}
                file={file}
                comments={pull.lineComments.filter((c) => c.path === file.filename)}
                pending={pending}
                reviewed={reviewed}
                since={since}
                viewer={viewer}
                onToggleHunk={(hash, value) =>
                  saveReviewed(setHunkReviewed(reviewed, file.filename, hash, value))
                }
                onAddPending={(comment) => savePending([...pending, comment])}
                onRemovePending={(comment) => savePending(pending.filter((p) => p !== comment))}
              />
            </>
          ) : (
            <div className="overview">
              {pull.bodyHtml ? (
                <Html html={pull.bodyHtml} className="description" />
              ) : (
                <p className="muted">No description.</p>
              )}

              <h2>Activity</h2>
              {timeline.length === 0 && <p className="muted">No activity yet.</p>}
              <ol className="timeline">
                {timeline.map((entry) => (
                  <li key={entry.key} className={isNew(entry) ? "fresh" : ""}>
                    <div className="comment-head">
                      <strong>{entry.author}</strong>
                      <span className={entry.tone ?? ""}>{entry.what}</span>
                      <span className="time">{ago(entry.time)}</span>
                      {isNew(entry) && <span className="chip accent">new</span>}
                      {entry.fileIndex !== undefined && (
                        <button className="link" onClick={() => setIndex(entry.fileIndex! + 1)}>
                          Show in diff
                        </button>
                      )}
                    </div>
                    {entry.html && <Html html={entry.html} />}
                  </li>
                ))}
              </ol>

              {pull.state === "open" && (
                <div className="merge">
                  <h2>Merge</h2>
                  <p className="muted">
                    {pull.mergeable === false
                      ? "This pull request has conflicts."
                      : `GitHub reports the merge state as "${pull.mergeableState}".`}
                  </p>
                  <select value={mergeMethod} onChange={(e) => setMergeMethod(e.target.value)}>
                    <option value="squash">Squash and merge</option>
                    <option value="merge">Merge commit</option>
                    <option value="rebase">Rebase and merge</option>
                  </select>
                  {confirmMerge ? (
                    <>
                      <button className="danger" disabled={sending} onClick={merge}>
                        Confirm merge into {pull.baseRef}
                      </button>
                      <button onClick={() => setConfirmMerge(false)}>Cancel</button>
                    </>
                  ) : (
                    <button disabled={pull.mergeable === false} onClick={() => setConfirmMerge(true)}>
                      Merge…
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {pull.state === "open" && (
        <footer className="review-bar">
          <textarea
            ref={bodyRef}
            value={body}
            rows={body.includes("\n") || body.length > 90 ? 4 : 1}
            placeholder="Review summary or comment (C to focus, ⌘↵ to send as a comment)"
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit("COMMENT");
              if (e.key === "Escape") {
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
          />
          {pending.length > 0 && (
            <span className="chip">
              {pending.length} pending comment{pending.length === 1 ? "" : "s"}
            </span>
          )}
          <button
            disabled={sending || (!body.trim() && pending.length === 0)}
            onClick={() => submit("COMMENT")}
          >
            Comment
          </button>
          {pull.author !== viewer && (
            <>
              <button
                disabled={sending || !body.trim()}
                title="Needs a summary"
                onClick={() => submit("REQUEST_CHANGES")}
              >
                Request changes
              </button>
              <button className="primary" disabled={sending} onClick={() => submit("APPROVE")}>
                Approve
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
