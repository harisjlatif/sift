// What Sift reads from GitHub, shaped into its own types.
import { gh, ghAll } from "./native";
import { itemId, type Item, type Reason } from "./inbox";

const HTML = "application/vnd.github.full+json";

type User = { login: string } | null;

export async function fetchViewer(): Promise<string> {
  const user = await gh<{ login: string }>("/user");
  return user.login;
}

type SearchIssue = {
  number: number;
  title: string;
  html_url: string;
  repository_url: string;
  updated_at: string;
  draft?: boolean;
  user: User;
  pull_request?: unknown;
};

async function search(query: string, reason: Reason): Promise<Item[]> {
  const q = encodeURIComponent(`${query} archived:false`);
  const result = await gh<{ items: SearchIssue[] }>(
    `/search/issues?q=${q}&sort=updated&order=desc&per_page=100`,
  );
  return result.items.map((issue) => {
    const [owner, repo] = issue.repository_url.split("/").slice(-2);
    return {
      id: itemId(owner, repo, issue.number),
      kind: issue.pull_request ? "pr" : "issue",
      owner,
      repo,
      number: issue.number,
      title: issue.title,
      url: issue.html_url,
      author: issue.user?.login ?? "",
      updatedAt: issue.updated_at,
      draft: issue.draft ?? false,
      reasons: [reason],
    };
  });
}

type Notification = {
  id: string;
  reason: string;
  updated_at: string;
  subject: { title: string; url: string | null; type: string };
  repository: { full_name: string };
};

const NOTIFICATION_REASONS: Record<string, Reason> = {
  review_requested: "review_requested",
  author: "author",
  assign: "assigned",
  mention: "mention",
  team_mention: "team_mention",
  comment: "comment",
  subscribed: "subscribed",
};

async function fetchNotifications(): Promise<Item[]> {
  const notifications = await ghAll<Notification>("/notifications", {}, 2);
  const items: Item[] = [];
  for (const n of notifications) {
    const isPr = n.subject.type === "PullRequest";
    if (!isPr && n.subject.type !== "Issue") continue;
    const number = Number(n.subject.url?.split("/").pop());
    if (!number) continue;
    const [owner, repo] = n.repository.full_name.split("/");
    items.push({
      id: itemId(owner, repo, number),
      kind: isPr ? "pr" : "issue",
      owner,
      repo,
      number,
      title: n.subject.title,
      url: `https://github.com/${owner}/${repo}/${isPr ? "pull" : "issues"}/${number}`,
      author: "",
      updatedAt: n.updated_at,
      draft: false,
      reasons: [NOTIFICATION_REASONS[n.reason] ?? "other"],
      threadId: n.id,
    });
  }
  return items;
}

/** Everything that belongs in the inbox. Search results come first so they win on details. */
export async function fetchInbox(): Promise<Item[]> {
  const [review, mine, assigned, notifications] = await Promise.all([
    search("is:open is:pr review-requested:@me", "review_requested"),
    search("is:open is:pr author:@me", "author"),
    search("is:open assignee:@me", "assigned"),
    fetchNotifications(),
  ]);
  return [...review, ...mine, ...assigned, ...notifications];
}

export type PullFile = {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  sha: string | null;
  patch?: string;
};

export type Comment = {
  id: number;
  author: string;
  bodyHtml: string;
  createdAt: string;
  url: string;
};

export type LineComment = Comment & {
  path: string;
  /** Null when the comment's line is no longer part of the diff. */
  line: number | null;
  side: "LEFT" | "RIGHT";
  inReplyTo?: number;
};

export type Review = Comment & {
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";
};

export type Commit = { sha: string; message: string; author: string; date: string };

export type Pull = {
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  bodyHtml: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  mergeable: boolean | null;
  mergeableState: string;
  headSha: string;
  headRef: string;
  baseRef: string;
  additions: number;
  deletions: number;
  createdAt: string;
  updatedAt: string;
  files: PullFile[];
  comments: Comment[];
  lineComments: LineComment[];
  reviews: Review[];
  commits: Commit[];
  fetchedAt: string;
};

type RawComment = {
  id: number;
  user: User;
  body_html?: string;
  created_at?: string;
  submitted_at?: string;
  html_url: string;
};

function toComment(raw: RawComment): Comment {
  return {
    id: raw.id,
    author: raw.user?.login ?? "ghost",
    bodyHtml: raw.body_html ?? "",
    createdAt: raw.created_at ?? raw.submitted_at ?? "",
    url: raw.html_url,
  };
}

export async function fetchPull(owner: string, repo: string, number: number): Promise<Pull> {
  const base = `/repos/${owner}/${repo}`;
  const [pr, files, comments, lineComments, reviews, commits] = await Promise.all([
    gh<any>(`${base}/pulls/${number}`, { accept: HTML }),
    ghAll<PullFile>(`${base}/pulls/${number}/files`, {}, 10),
    ghAll<RawComment>(`${base}/issues/${number}/comments`, { accept: HTML }),
    ghAll<any>(`${base}/pulls/${number}/comments`, { accept: HTML }),
    ghAll<any>(`${base}/pulls/${number}/reviews`, { accept: HTML }),
    ghAll<any>(`${base}/pulls/${number}/commits`, {}, 3),
  ]);

  return {
    id: itemId(owner, repo, number),
    owner,
    repo,
    number,
    title: pr.title,
    url: pr.html_url,
    author: pr.user?.login ?? "ghost",
    bodyHtml: pr.body_html ?? "",
    state: pr.merged ? "merged" : pr.state,
    draft: pr.draft ?? false,
    mergeable: pr.mergeable ?? null,
    mergeableState: pr.mergeable_state ?? "unknown",
    headSha: pr.head.sha,
    headRef: pr.head.ref,
    baseRef: pr.base.ref,
    additions: pr.additions,
    deletions: pr.deletions,
    createdAt: pr.created_at,
    updatedAt: pr.updated_at,
    files,
    comments: comments.map(toComment),
    lineComments: lineComments.map((raw) => ({
      ...toComment(raw),
      path: raw.path,
      line: raw.line ?? null,
      side: raw.side ?? "RIGHT",
      inReplyTo: raw.in_reply_to_id ?? undefined,
    })),
    reviews: reviews
      .filter((raw) => raw.state !== "PENDING")
      .map((raw) => ({ ...toComment(raw), state: raw.state })),
    commits: commits.map((raw) => ({
      sha: raw.sha,
      message: raw.commit.message.split("\n")[0],
      author: raw.author?.login ?? raw.commit.author?.name ?? "",
      date: raw.commit.committer?.date ?? raw.commit.author?.date ?? "",
    })),
    fetchedAt: new Date().toISOString(),
  };
}
