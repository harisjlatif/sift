import { useMemo, useState } from "react";
import type { LineComment, PullFile } from "../lib/github";
import { anchorKey, commentAnchor, parsePatch, type DiffLine } from "../lib/patch";
import { isHunkReviewed, type Reviewed } from "../lib/review";
import { ago } from "../lib/time";
import { Html } from "./Html";

export type PendingComment = {
  path: string;
  side: "LEFT" | "RIGHT";
  line: number;
  body: string;
};

type Props = {
  file: PullFile;
  comments: LineComment[];
  pending: PendingComment[];
  reviewed: Reviewed;
  /** Comments newer than this are marked as new. */
  since?: string;
  viewer: string;
  onToggleHunk: (hash: string, value: boolean) => void;
  onAddPending: (comment: PendingComment) => void;
  onRemovePending: (comment: PendingComment) => void;
};

const MARKERS = { add: "+", del: "-", context: " " };

export function DiffView(props: Props) {
  const { file, comments, pending, reviewed, since, viewer } = props;
  const hunks = useMemo(() => parsePatch(file.patch), [file.patch]);
  const [composing, setComposing] = useState<string | null>(null);

  const threads = useMemo(() => {
    const map = new Map<string, LineComment[]>();
    for (const comment of comments) {
      if (comment.line === null) continue;
      const key = anchorKey(file.filename, comment.side, comment.line);
      map.set(key, [...(map.get(key) ?? []), comment]);
    }
    for (const thread of map.values()) {
      thread.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    }
    return map;
  }, [comments, file.filename]);

  const outdated = comments.filter((comment) => comment.line === null);

  if (hunks.length === 0) {
    return (
      <div className="diff-empty">
        No text diff for this file ({file.status}). It may be binary, renamed without changes, or
        too large for GitHub to include.
      </div>
    );
  }

  function renderLine(line: DiffLine, index: number) {
    const anchor = commentAnchor(line);
    const key = anchorKey(file.filename, anchor.side, anchor.line);
    const thread = threads.get(key) ?? [];
    const drafts = pending.filter(
      (p) => p.path === file.filename && p.side === anchor.side && p.line === anchor.line,
    );
    const open = composing === key;
    return [
      <tr key={index} className={`line ${line.kind}`}>
        <td className="num">{line.oldLine ?? ""}</td>
        <td className="num">{line.newLine ?? ""}</td>
        <td className="code">
          <button
            className="add-comment"
            title="Comment on this line"
            onClick={() => setComposing(open ? null : key)}
          >
            +
          </button>
          <span className="marker">{MARKERS[line.kind]}</span>
          {line.text}
        </td>
      </tr>,
      (thread.length > 0 || drafts.length > 0 || open) && (
        <tr key={`${index}-thread`} className="thread-row">
          <td colSpan={3}>
            <div className="thread">
              {thread.map((comment) => (
                <div key={comment.id} className="comment">
                  <div className="comment-head">
                    <strong>{comment.author}</strong>
                    <span className="time">{ago(comment.createdAt)}</span>
                    {since && comment.createdAt > since && comment.author !== viewer && (
                      <span className="chip accent">new</span>
                    )}
                  </div>
                  <Html html={comment.bodyHtml} />
                </div>
              ))}
              {drafts.map((draft, i) => (
                <div key={`draft-${i}`} className="comment draft">
                  <div className="comment-head">
                    <strong>You</strong>
                    <span className="chip">pending</span>
                    <button className="link" onClick={() => props.onRemovePending(draft)}>
                      Remove
                    </button>
                  </div>
                  <div className="draft-body">{draft.body}</div>
                </div>
              ))}
              {open && (
                <Composer
                  onCancel={() => setComposing(null)}
                  onSave={(body) => {
                    props.onAddPending({ path: file.filename, ...anchor, body });
                    setComposing(null);
                  }}
                />
              )}
            </div>
          </td>
        </tr>
      ),
    ];
  }

  return (
    <div className="diff">
      {outdated.length > 0 && (
        <div className="outdated">
          <div className="outdated-title">
            {outdated.length} comment{outdated.length === 1 ? "" : "s"} on lines that have since
            changed
          </div>
          {outdated.map((comment) => (
            <div key={comment.id} className="comment">
              <div className="comment-head">
                <strong>{comment.author}</strong>
                <span className="time">{ago(comment.createdAt)}</span>
              </div>
              <Html html={comment.bodyHtml} />
            </div>
          ))}
        </div>
      )}
      {hunks.map((hunk) => {
        const done = isHunkReviewed(reviewed, file.filename, hunk.hash);
        return (
          <div key={hunk.hash + hunk.header} className={`hunk ${done ? "reviewed" : ""}`}>
            <div className="hunk-head">
              <code>{hunk.header}</code>
              <button className="link" onClick={() => props.onToggleHunk(hunk.hash, !done)}>
                {done ? "✓ Reviewed" : "Mark reviewed"}
              </button>
            </div>
            <table>
              <tbody>{hunk.lines.map(renderLine)}</tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function Composer({ onSave, onCancel }: { onSave: (body: string) => void; onCancel: () => void }) {
  const [body, setBody] = useState("");
  const save = () => body.trim() && onSave(body.trim());
  return (
    <div className="composer">
      <textarea
        autoFocus
        value={body}
        placeholder="Leave a comment. It is sent when you submit your review."
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
          if (e.key === "Escape") {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="composer-actions">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={!body.trim()} onClick={save}>
          Add to review <kbd>⌘↵</kbd>
        </button>
      </div>
    </div>
  );
}
