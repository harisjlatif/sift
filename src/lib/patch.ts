// Parse the unified diff text GitHub returns for each file of a pull request.

export type LineKind = "add" | "del" | "context";

export type DiffLine = {
  kind: LineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type Hunk = {
  header: string;
  lines: DiffLine[];
  /** Identifies the hunk's content. It ignores line numbers, so it survives code moving up or down. */
  hash: string;
};

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parsePatch(patch: string | undefined): Hunk[] {
  if (!patch) return [];
  const hunks: Hunk[] = [];
  let current: Hunk | undefined;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of patch.split("\n")) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      current = { header: raw, lines: [], hash: "" };
      hunks.push(current);
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      continue;
    }
    if (!current) continue;
    const marker = raw[0];
    const text = raw.slice(1);
    if (marker === "+") {
      current.lines.push({ kind: "add", text, newLine: newLine++ });
    } else if (marker === "-") {
      current.lines.push({ kind: "del", text, oldLine: oldLine++ });
    } else if (marker === "\\") {
      // "\ No newline at end of file" is not a line of the file.
    } else {
      current.lines.push({ kind: "context", text, oldLine: oldLine++, newLine: newLine++ });
    }
  }

  for (const hunk of hunks) {
    hunk.hash = hashText(hunk.lines.map((l) => `${l.kind[0]}${l.text}`).join("\n"));
  }
  return hunks;
}

/** FNV-1a, 32 bit. Enough to tell whether a hunk changed. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** The side and line number GitHub wants for a comment on this diff line. */
export function commentAnchor(line: DiffLine): { side: "LEFT" | "RIGHT"; line: number } {
  return line.kind === "del"
    ? { side: "LEFT", line: line.oldLine! }
    : { side: "RIGHT", line: line.newLine! };
}

export function anchorKey(path: string, side: string, line: number): string {
  return `${path}:${side}:${line}`;
}
