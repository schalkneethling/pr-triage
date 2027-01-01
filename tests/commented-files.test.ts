import { describe, expect, it } from "vitest";
import { hasGroundTruth, isUsable, markCommented, reviewerThreadStarts, type PrFiles } from "../src/commented-files.ts";
import { parseUnifiedDiff } from "../src/diff.ts";
import type { DiffRecord, ReviewComment } from "../src/types.ts";
import { SAMPLE_DIFF } from "./fixtures.ts";

function comment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: 1,
    path: "lib/a.js",
    author: "reviewer",
    authorIsBot: false,
    createdAt: "2024-03-02T00:00:00Z",
    inReplyToId: null,
    originalCommitOid: "c1",
    originalLine: 1,
    side: "RIGHT",
    ...overrides,
  };
}

describe("reviewerThreadStarts", () => {
  it("keeps only threads started by a person other than the author, with when the first one started", () => {
    const starts = reviewerThreadStarts(
      {
        number: 1,
        comments: [
          comment({ id: 1, path: "lib/a.js", createdAt: "2024-03-04T00:00:00Z" }),
          comment({ id: 2, path: "lib/reply.js", inReplyToId: 1 }),
          comment({ id: 3, path: "lib/bot.js", author: "linter[bot]", authorIsBot: true }),
          comment({ id: 4, path: "lib/own.js", author: "alice" }),
          comment({ id: 5, path: "lib/a.js", createdAt: "2024-03-02T00:00:00Z" }),
        ],
      },
      "alice",
    );
    expect([...starts]).toEqual([["lib/a.js", "2024-03-02T00:00:00Z"]]);
  });
});

describe("hasGroundTruth", () => {
  const record = { number: 1, comments: [] };
  const diff = { number: 1, source: "first-review" } as DiffRecord;

  it("needs a complete comment record and a diff", () => {
    expect(hasGroundTruth(record, diff)).toBe(true);
    expect(hasGroundTruth(undefined, diff)).toBe(false);
    expect(hasGroundTruth(record, undefined)).toBe(false);
    expect(hasGroundTruth(record, { ...diff, source: "none" })).toBe(false);
  });

  it("leaves out a PR whose comments were not all fetched, because a missing thread would read as an uncommented file", () => {
    expect(hasGroundTruth({ ...record, incomplete: true }, diff)).toBe(false);
  });
});

describe("markCommented", () => {
  const files = parseUnifiedDiff(SAMPLE_DIFF);

  it("marks the files that drew a thread and keeps diff order", () => {
    const marked = markCommented(files, new Map([["tests/lib/rules/no-foo.js", "2024-03-02T00:00:00Z"]]));
    expect(marked.map((file) => [file.path, file.commented, file.commentedAt])).toEqual([
      ["lib/rules/no-foo.js", false, null],
      ["tests/lib/rules/no-foo.js", true, "2024-03-02T00:00:00Z"],
      ["docs/new.md", false, null],
    ]);
  });

  it("counts a thread on a renamed file's old name", () => {
    const marked = markCommented(files, new Map([["docs/old.md", "2024-03-02T00:00:00Z"]]));
    expect(marked.find((file) => file.path === "docs/new.md")).toMatchObject({ commented: true, commentedAt: "2024-03-02T00:00:00Z" });
  });

  it("takes the earlier thread when both names of a renamed file drew one", () => {
    const marked = markCommented(
      files,
      new Map([
        ["docs/new.md", "2024-03-03T00:00:00Z"],
        ["docs/old.md", "2024-03-02T00:00:00Z"],
      ]),
    );
    expect(marked.find((file) => file.path === "docs/new.md")?.commentedAt).toBe("2024-03-02T00:00:00Z");
  });
});

describe("isUsable", () => {
  const pr = (count: number, commented: number): PrFiles => ({
    number: 1,
    createdAt: "2024-03-01T00:00:00Z",
    mergedAt: "2024-03-05T00:00:00Z",
    files: Array.from({ length: count }, (_unused, i) => ({
      path: `src/${i}.ts`,
      previousPath: null,
      status: "modified" as const,
      additions: 1,
      deletions: 0,
      commented: i < commented,
      commentedAt: i < commented ? "2024-03-02T00:00:00Z" : null,
    })),
  });

  it("needs five files and one commented file", () => {
    expect(isUsable(pr(5, 1))).toBe(true);
    expect(isUsable(pr(4, 1))).toBe(false);
    expect(isUsable(pr(8, 0))).toBe(false);
  });
});
