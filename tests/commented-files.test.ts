import { describe, expect, it } from "vitest";
import { isUsable, markCommented, reviewerThreadPaths, type PrFiles } from "../src/commented-files.ts";
import { parseUnifiedDiff } from "../src/diff.ts";
import type { ReviewComment } from "../src/types.ts";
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

describe("reviewerThreadPaths", () => {
  it("keeps only threads started by a person other than the author", () => {
    const paths = reviewerThreadPaths(
      {
        number: 1,
        comments: [
          comment({ id: 1, path: "lib/a.js" }),
          comment({ id: 2, path: "lib/reply.js", inReplyToId: 1 }),
          comment({ id: 3, path: "lib/bot.js", author: "linter[bot]", authorIsBot: true }),
          comment({ id: 4, path: "lib/own.js", author: "alice" }),
        ],
      },
      "alice",
    );
    expect([...paths]).toEqual(["lib/a.js"]);
  });
});

describe("markCommented", () => {
  const files = parseUnifiedDiff(SAMPLE_DIFF);

  it("marks the files that drew a thread and keeps diff order", () => {
    const marked = markCommented(files, new Set(["tests/lib/rules/no-foo.js"]));
    expect(marked.map((file) => [file.path, file.commented])).toEqual([
      ["lib/rules/no-foo.js", false],
      ["tests/lib/rules/no-foo.js", true],
      ["docs/new.md", false],
    ]);
  });

  it("counts a thread on a renamed file's old name", () => {
    const marked = markCommented(files, new Set(["docs/old.md"]));
    expect(marked.find((file) => file.path === "docs/new.md")?.commented).toBe(true);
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
    })),
  });

  it("needs five files and one commented file", () => {
    expect(isUsable(pr(5, 1))).toBe(true);
    expect(isUsable(pr(4, 1))).toBe(false);
    expect(isUsable(pr(8, 0))).toBe(false);
  });
});
