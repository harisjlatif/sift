import { describe, expect, it } from "vitest";
import {
  DEFAULT_RULES,
  groupItems,
  hasNewActivity,
  markDone,
  mergeItems,
  tabOf,
  toggleLater,
  type Item,
} from "./inbox";
import { commentAnchor, parsePatch } from "./patch";
import { isFilePartlyReviewed, isFileReviewed, setFileReviewed, setHunkReviewed } from "./review";

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "acme/api#1",
    kind: "pr",
    owner: "acme",
    repo: "api",
    number: 1,
    title: "Add retries",
    url: "https://github.com/acme/api/pull/1",
    author: "sam",
    updatedAt: "2026-12-01T10:00:00Z",
    draft: false,
    reasons: ["review_requested"],
    ...overrides,
  };
}

describe("inbox state", () => {
  it("keeps a done item out of the inbox until there is later activity", () => {
    const done = markDone(undefined, "2026-12-01T11:00:00Z");
    expect(tabOf(item(), done)).toBe("done");

    const updated = item({ updatedAt: "2026-12-02T09:00:00Z" });
    expect(tabOf(updated, done)).toBe("inbox");
    expect(hasNewActivity(updated, done)).toBe(true);
  });

  it("does not bring an item back for the user's own action just after marking it done", () => {
    const done = markDone(undefined, "2026-12-01T11:00:00Z");
    expect(tabOf(item({ updatedAt: "2026-12-01T11:00:05Z" }), done)).toBe("done");
  });

  it("moves an item to later and back", () => {
    const later = toggleLater(undefined);
    expect(tabOf(item(), later)).toBe("later");
    expect(tabOf(item(), toggleLater(later))).toBe("inbox");
  });

  it("does not flag an item nobody has looked at as having new activity", () => {
    expect(hasNewActivity(item(), undefined)).toBe(false);
  });
});

describe("mergeItems", () => {
  it("combines the reasons of one pull request seen from two sources", () => {
    const merged = mergeItems(
      {},
      [
        item(),
        item({ reasons: ["mention"], author: "", threadId: "t1", updatedAt: "2026-12-03T00:00:00Z" }),
      ],
      {},
    );
    expect(Object.keys(merged)).toEqual(["acme/api#1"]);
    expect(merged["acme/api#1"]).toMatchObject({
      reasons: ["review_requested", "mention"],
      author: "sam",
      threadId: "t1",
      updatedAt: "2026-12-03T00:00:00Z",
    });
  });

  it("drops items that are no longer fetched, unless they are saved for later", () => {
    const gone = item({ id: "acme/api#2", number: 2 });
    const kept = item({ id: "acme/api#3", number: 3 });
    const merged = mergeItems({ [gone.id]: gone, [kept.id]: kept }, [], {
      [kept.id]: { later: true },
    });
    expect(Object.keys(merged)).toEqual([kept.id]);
  });
});

describe("groupItems", () => {
  it("puts each item in the first matching group and drops empty groups", () => {
    const groups = groupItems(
      [
        item({ id: "a", reasons: ["author", "mention"] }),
        item({ id: "b", reasons: ["review_requested"] }),
        item({ id: "c", reasons: ["subscribed"] }),
      ],
      DEFAULT_RULES,
    );
    expect(groups.map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([
      ["Your pull requests", ["a"]],
      ["Needs your review", ["b"]],
      ["Everything else", ["c"]],
    ]);
  });
});

const PATCH = [
  "@@ -10,4 +10,5 @@ function send() {",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " return a;",
  "\\ No newline at end of file",
  "@@ -40,2 +41,2 @@",
  " x",
  "-y",
  "+z",
].join("\n");

describe("parsePatch", () => {
  it("numbers the lines on both sides", () => {
    const [first, second] = parsePatch(PATCH);
    expect(first.lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ["context", 10, 10],
      ["del", 11, undefined],
      ["add", undefined, 11],
      ["add", undefined, 12],
      ["context", 12, 13],
    ]);
    expect(second.lines[2]).toMatchObject({ kind: "add", newLine: 42 });
    expect(commentAnchor(first.lines[1])).toEqual({ side: "LEFT", line: 11 });
    expect(commentAnchor(first.lines[2])).toEqual({ side: "RIGHT", line: 11 });
  });

  it("gives a hunk the same hash when only its position moves", () => {
    const moved = PATCH.replace("@@ -10,4 +10,5 @@", "@@ -20,4 +20,5 @@");
    expect(parsePatch(moved)[0].hash).toBe(parsePatch(PATCH)[0].hash);
  });
});

describe("review tracking", () => {
  const file = { filename: "src/send.ts", patch: PATCH };

  it("marks a file unreviewed again when one of its hunks changes", () => {
    const reviewed = setFileReviewed({}, file, true);
    expect(isFileReviewed(reviewed, file)).toBe(true);

    const pushed = { ...file, patch: PATCH.replace("+z", "+zz") };
    expect(isFileReviewed(reviewed, pushed)).toBe(false);
    expect(isFilePartlyReviewed(reviewed, pushed)).toBe(true);
  });

  it("counts a file as reviewed once every hunk is", () => {
    const [first, second] = parsePatch(PATCH);
    let reviewed = setHunkReviewed({}, file.filename, first.hash, true);
    expect(isFileReviewed(reviewed, file)).toBe(false);
    reviewed = setHunkReviewed(reviewed, file.filename, second.hash, true);
    expect(isFileReviewed(reviewed, file)).toBe(true);
  });

  it("tracks files that have no text diff", () => {
    const binary = { filename: "logo.png", sha: "abc", status: "modified" };
    const reviewed = setFileReviewed({}, binary, true);
    expect(isFileReviewed(reviewed, binary)).toBe(true);
    expect(isFileReviewed(reviewed, { ...binary, sha: "def" })).toBe(false);
  });
});
