# What Chonk has that Sift does not

Compared on 2026-12-16 against the Chonk docs (all 11 pages, through release 0.6.0) and Sift's first slice. "Partial" means Sift has a simpler version.

## Whole areas that are missing

| Area | What Chonk does | Sift today |
| --- | --- | --- |
| Local changes review | Review uncommitted changes, or changes since a branch, in a local repo. Edit a file in the diff, revert a diff section, open the line in your editor. | Missing |
| Agent integration | Comments on local changes are delivered to a coding agent that listens in the same worktree. The agent replies and can request a review. "Copy and resolve" copies all open threads for pasting. | Missing |
| CLI | `chonk review`, `chonk open`, `chonk agent`. | Missing |
| Local git clone | Keeps a clone of each repo and computes diffs, file views, search, and blame from it. | Missing. Diffs come from the GitHub API, so very large files have no diff and nothing works on a PR that was never fetched. |
| Tabs and launcher | Several PRs open in tabs, each with its own back and forward history. A launcher (Cmd T) opens a repo, a pasted GitHub link, or a local path. | Missing. One PR at a time, reached only from the inbox. |
| Repo browsing | Per repo: Home, Files, Commits, Pull requests, Issues. | Missing |
| Issues | Issues open in the app and can be replied to and closed. | Missing. Issues open on GitHub. |
| Settings | Editor, inbox rules, notifications, storage, account. | Missing. There is no settings screen. |

## Inbox

| Feature | Chonk | Sift |
| --- | --- | --- |
| Editable groups and rules | Rules built in Settings, by ping type, author, team, repo, or org. | Partial. Four fixed groups in code (`DEFAULT_RULES`). |
| Preview pane | The selected item's discussion beside the list, with reply, merge, and close. | Missing |
| "New changes" diff | A diff of only what changed since you marked the item done, ignoring unrelated changes after a rebase. | Missing. Sift marks new comments and commits, and unreviews changed hunks, but has no since-done diff. |
| Activity icons | Icons per item for what happened since done, excluding your own activity. | Partial. One "new activity" badge. |
| System notifications | Per group. | Missing |
| Group counts toward badge | Per group switch. | Missing |
| Add to inbox | Button on any PR or issue; bulk import at setup. | Missing |
| Later | Moves the item to the end of its group. | Different. Sift has a separate Later tab. |

## Pull request review

| Feature | Chonk | Sift |
| --- | --- | --- |
| Unreviewed / Reviewed / All tabs | The Unreviewed tab shows only the diff between what you reviewed and the new version. | Partial. A changed hunk becomes unreviewed as a whole. |
| Commits tab | Review commit by commit. | Missing. Commits appear only as lines in the activity list. |
| Merge status card | Checks, reviews, unresolved comments, ready or not. Approve workflow runs, mark draft as ready. | Missing. Sift shows GitHub's merge state as one word. |
| Merge queue, auto-merge, stacked PRs | Supported. | Missing |
| Close and reopen | Supported. | Missing |
| Multi-line comments | Select a range of lines. | Missing. One line per comment. |
| Suggestions | Edit the diff in place and send it as a suggestion. | Missing |
| Reply in a thread | Supported, sent at once. | Missing. You can add a new comment on the same line, but it is not a reply. |
| Resolve a thread | Supported. | Missing |
| Stale draft handling | Blocks a review whose draft comments point at changed code; reposition or delete. | Missing. GitHub would reject the review and it would sit in the outbox as failed. |
| "Code changed" and "Detached" labels | Shows the original code a comment was written on. | Partial. Comments on changed lines are listed at the top of the file without the original code. |
| Comment preview | Cmd P in text fields. | Missing |

## Diff viewer

| Feature | Chonk | Sift |
| --- | --- | --- |
| Expand unchanged lines | Yes. | Missing |
| Full file view, history, blame | Cmd Click a line. | Missing |
| Search across files | Cmd Shift F, at the PR's revision. | Missing |
| Find in page | Cmd F, Cmd G. | Missing |
| All files in one scroll, collapse files | Yes. | Different. Sift shows one file at a time. |
| Images from private repos | Load. | Missing. They need the token, which the webview does not have. |

Syntax highlighting and a split diff view are not in Sift either, but the Chonk docs do not mention them, so I can't say Chonk has them.

## Sync and outbox

| Feature | Chonk | Sift |
| --- | --- | --- |
| Sync status details | Per tab: what data is used and when it was fetched. | Partial. One "synced 2m ago" line. |
| Click an outbox entry to go to its source | Yes. | Missing |
| Merges go through the outbox | Yes. | No. Sift sends a merge directly and shows the error, on purpose, so a merge never fires later by surprise. |
| Storage management | Remove a repo's local copy. | Not needed yet; there are no clones. |

## Keyboard

| Feature | Chonk | Sift |
| --- | --- | --- |
| Hints beside each control on `/` | Yes. | Partial. `/` shows one list of shortcuts; buttons always show their key. |
| Keyboard cursor inside the diff | J/K move line by line; comment and mark reviewed from the cursor. | Missing. J/K move between files; commenting needs the mouse. |
| Pane focus, half-page scroll, Go to menu | W, Ctrl D / Ctrl U, G. | Missing |
| N / P to jump between new activity | Yes. | Missing |
| `chonk://` link handler | Opens GitHub links in the app. | Missing |

## Accounts

| Feature | Chonk | Sift |
| --- | --- | --- |
| Personal access token | Supported, as well as `gh`. | Partial. `gh` or the `GITHUB_TOKEN` variable; no screen to enter one. |
| Reconnect prompt | When the token expires. | Missing. Sync shows the error text. |
| Licence and trial | Yes. | Not wanted for a personal tool. |
