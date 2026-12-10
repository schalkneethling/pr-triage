import { describe, expect, it } from "vitest";
import { findReverts, firstReviewCommit, labelPr } from "../src/labels.ts";
import { eslintConfig } from "../src/repo-config.ts";
import { pr, review } from "./fixtures.ts";

describe("labelPr", () => {
  it("is negative with no reviewer feedback", () => {
    expect(labelPr(pr({ reviews: [review({ state: "APPROVED" })] })).positive).toBe(false);
  });

  it("is positive when a reviewer requests changes", () => {
    const label = labelPr(pr({ reviews: [review({ state: "CHANGES_REQUESTED" })] }));
    expect(label).toMatchObject({ positive: true, reasons: ["changes-requested"] });
  });

  it("sums inline comments across reviews and needs at least two", () => {
    expect(labelPr(pr({ reviews: [review({ inlineComments: 1 })] })).positive).toBe(false);
    const label = labelPr(pr({ reviews: [review({ inlineComments: 1 }), review({ inlineComments: 1 })] }));
    expect(label.reasons).toEqual(["inline-comments:2"]);
  });

  it("ignores the author's own reviews and bot reviews", () => {
    const reviews = [
      review({ author: "alice", state: "CHANGES_REQUESTED", inlineComments: 5 }),
      review({ author: "bot", authorIsBot: true, inlineComments: 5 }),
    ];
    expect(labelPr(pr({ reviews })).positive).toBe(false);
  });

  it("is positive when the PR was reverted", () => {
    expect(labelPr(pr(), [9]).reasons).toEqual(["reverted-by:9"]);
  });
});

describe("firstReviewCommit", () => {
  it("takes the commit of the earliest non-author review", () => {
    const reviews = [
      review({ submittedAt: "2024-03-03T00:00:00Z", commitOid: "late" }),
      review({ author: "alice", submittedAt: "2024-03-01T00:00:00Z", commitOid: "own" }),
      review({ submittedAt: "2024-03-02T00:00:00Z", commitOid: "early" }),
    ];
    expect(firstReviewCommit(pr({ reviews }))).toBe("early");
  });

  it("is null without reviewer reviews", () => {
    expect(firstReviewCommit(pr())).toBeNull();
  });
});

describe("findReverts", () => {
  const target = pr({ number: 10, title: "feat: add thing", mergeCommitOid: "abcdef1234567890" });

  it("links GitHub's revert-button format", () => {
    const revert = pr({ number: 11, title: 'Revert "feat: add thing"', body: "Reverts eslint/eslint#10", createdAt: "2024-04-01T00:00:00Z" });
    expect(findReverts([target, revert], eslintConfig).get(10)).toEqual([11]);
  });

  it("links a revert by commit sha", () => {
    const revert = pr({ number: 12, title: "revert: undo thing", body: "This reverts commit abcdef1.", createdAt: "2024-04-01T00:00:00Z" });
    expect(findReverts([target, revert], eslintConfig).get(10)).toEqual([12]);
  });

  it("ignores a revert created before the target merged", () => {
    const revert = pr({ number: 13, title: "revert: #10", createdAt: "2024-03-02T00:00:00Z" });
    expect(findReverts([target, revert], eslintConfig).has(10)).toBe(false);
  });

  it("ignores PRs that only mention a number", () => {
    const other = pr({ number: 14, title: "fix: follow-up to #10", createdAt: "2024-04-01T00:00:00Z" });
    expect(findReverts([target, other], eslintConfig).has(10)).toBe(false);
  });
});
