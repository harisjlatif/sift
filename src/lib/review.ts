// Review tracking: which hunks of which files the user has already read.
// A hunk is remembered by a hash of its content, so a push that changes
// a hunk makes it unreviewed again, and untouched hunks stay reviewed.
import { hashText, parsePatch } from "./patch";

/** Reviewed hunk hashes, by file path. */
export type Reviewed = Record<string, string[]>;

export type FileLike = { filename: string; patch?: string; sha?: string | null; status?: string };

/** The hashes that make up a file. A file without a text diff counts as one unit. */
export function fileHashes(file: FileLike): string[] {
  const hunks = parsePatch(file.patch);
  if (hunks.length > 0) return hunks.map((h) => h.hash);
  return [hashText(`${file.status ?? ""}:${file.sha ?? ""}:${file.filename}`)];
}

export function isHunkReviewed(reviewed: Reviewed, path: string, hash: string): boolean {
  return reviewed[path]?.includes(hash) ?? false;
}

export function isFileReviewed(reviewed: Reviewed, file: FileLike): boolean {
  const done = reviewed[file.filename];
  if (!done) return false;
  return fileHashes(file).every((hash) => done.includes(hash));
}

/** True when the file was reviewed before, in part or in full, and has unreviewed hunks now. */
export function isFilePartlyReviewed(reviewed: Reviewed, file: FileLike): boolean {
  const done = reviewed[file.filename];
  return !!done && done.length > 0 && !isFileReviewed(reviewed, file);
}

export function setFileReviewed(reviewed: Reviewed, file: FileLike, value: boolean): Reviewed {
  const next = { ...reviewed };
  if (value) next[file.filename] = fileHashes(file);
  else delete next[file.filename];
  return next;
}

export function setHunkReviewed(
  reviewed: Reviewed,
  path: string,
  hash: string,
  value: boolean,
): Reviewed {
  const current = reviewed[path] ?? [];
  const without = current.filter((h) => h !== hash);
  return { ...reviewed, [path]: value ? [...without, hash] : without };
}

export function reviewProgress(reviewed: Reviewed, files: FileLike[]) {
  const done = files.filter((file) => isFileReviewed(reviewed, file)).length;
  return { done, total: files.length };
}
