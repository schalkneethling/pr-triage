import type { RepoConfig } from "./repo-config.ts";
import type { Label, MinedPr, MinedReview } from "./types.ts";

/** Human-authored PRs inside the evaluation window. */
export function isEvalCandidate(pr: MinedPr, config: RepoConfig): boolean {
  return !pr.authorIsBot && pr.createdAt >= config.evalSince;
}

/** Reviews by someone other than the PR author, excluding bots. */
export function reviewerReviews(pr: MinedPr): MinedReview[] {
  return pr.reviews.filter((review) => !review.authorIsBot && review.author !== pr.author);
}

/** The head commit the earliest non-author review was submitted against. */
export function firstReviewCommit(pr: MinedPr): string | null {
  const reviewed = reviewerReviews(pr)
    .filter((review) => review.submittedAt !== null && review.commitOid !== null)
    .sort((a, b) => a.submittedAt!.localeCompare(b.submittedAt!));
  return reviewed[0]?.commitOid ?? null;
}

/**
 * Map each reverted PR number to the PR numbers that reverted it. A PR counts
 * as a revert when its title starts with "revert" or its body uses GitHub's
 * revert-button text, and it names its target by PR number, commit, or title.
 */
export function findReverts(prs: readonly MinedPr[], config: RepoConfig): Map<number, number[]> {
  const byNumber = new Map(prs.map((pr) => [pr.number, pr]));
  const byTitle = new Map(prs.map((pr) => [pr.title.trim(), pr]));
  const reverted = new Map<number, number[]>();
  const repoRef = new RegExp(`Reverts ${config.owner}/${config.name}#(\\d+)`, "g");

  for (const revert of prs) {
    const isRevert = /^revert\b/i.test(revert.title) || /^(Reverts \S+#\d+|This reverts commit)/m.test(revert.body);
    if (!isRevert) continue;

    const targets = new Set<number>();
    for (const match of revert.body.matchAll(repoRef)) targets.add(Number(match[1]));
    for (const match of revert.body.matchAll(/This reverts commit ([0-9a-f]{7,40})/g)) {
      const sha = match[1]!;
      const target = prs.find((pr) => pr.mergeCommitOid?.startsWith(sha));
      if (target) targets.add(target.number);
    }
    const quoted = /^Revert "(.+)"$/.exec(revert.title.trim());
    if (quoted) {
      const target = byTitle.get(quoted[1]!);
      if (target) targets.add(target.number);
    }
    if (/^revert\b/i.test(revert.title)) {
      for (const match of revert.title.matchAll(/#(\d+)/g)) targets.add(Number(match[1]));
    }

    for (const number of targets) {
      const target = byNumber.get(number);
      // Only a revert that came after the target merged can revert it.
      if (!target || number === revert.number || revert.createdAt < target.mergedAt) continue;
      reverted.set(number, [...(reverted.get(number) ?? []), revert.number]);
    }
  }
  return reverted;
}

export const INLINE_COMMENT_THRESHOLD = 2;

/**
 * Proxy label for "this PR needed a human reviewer": a reviewer requested
 * changes, left at least two inline comments, or the PR was later reverted.
 */
export function labelPr(pr: MinedPr, revertedBy: readonly number[] = []): Label {
  const reasons: string[] = [];
  const reviews = reviewerReviews(pr);
  if (reviews.some((review) => review.state === "CHANGES_REQUESTED")) reasons.push("changes-requested");
  const inline = reviews.reduce((sum, review) => sum + review.inlineComments, 0);
  if (inline >= INLINE_COMMENT_THRESHOLD) reasons.push(`inline-comments:${inline}`);
  if (revertedBy.length) reasons.push(`reverted-by:${revertedBy.join(",")}`);
  return { number: pr.number, positive: reasons.length > 0, reasons };
}
