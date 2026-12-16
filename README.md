# Sift

A local-first desktop app for working through GitHub pull requests. Tauri 2, React, TypeScript, and a small Rust core.

## Run

```sh
npm install
npm run tauri dev     # start the app
npm test              # logic tests
```

Sift signs in with the GitHub CLI: it runs `gh auth token`, or reads `GITHUB_TOKEN` if set. The token stays in the Rust core and never reaches the webview.

## What works

- **Inbox.** Pull requests that ask for your review, your own pull requests, items assigned to you, and unread notifications. Grouped by rule; the first matching rule wins (`DEFAULT_RULES` in `src/lib/inbox.ts`).
- **Done, Later, new activity.** A done item returns to the inbox when something happens on it, marked "new activity". Marking done also marks the GitHub notification as read.
- **Review.** File list, diff, inline comments, pending comments, then Comment, Approve, or Request changes. Merge is on the overview.
- **Review tracking.** Mark a file or a single hunk as reviewed. A push that changes a hunk makes it unreviewed again.
- **Local first.** The inbox and the 25 most recent pull requests are stored in SQLite and open without waiting for the network. Reviews and read marks go through an outbox and are retried when the connection returns.

Press `/` in the app for the keyboard shortcuts.

## Layout

| Path | What it holds |
| --- | --- |
| `src-tauri/src/lib.rs` | Token, GitHub HTTP, SQLite key-value store |
| `src/lib/inbox.ts` | Inbox items, done/later state, grouping rules |
| `src/lib/patch.ts`, `src/lib/review.ts` | Diff parsing and review tracking |
| `src/lib/github.ts` | GitHub API calls |
| `src/lib/outbox.ts` | Queue of changes waiting to reach GitHub |
| `src/components/` | Inbox, pull request, and diff views |

Local data lives in `~/Library/Application Support/dev.sift.app/sift.db`.

## Not built yet

- Review of local, uncommitted changes, and sending comments back to a coding agent.
- Diffs from a local git clone. Diffs come from the GitHub API today, so very large files have no diff.
- Syntax highlighting, search, git blame, and an editor for inbox rules.
- An in-app view for issues. They open on GitHub.
