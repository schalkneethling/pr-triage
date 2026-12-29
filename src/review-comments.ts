import type { GitHubClient } from "./github.ts";
import { isEvalCandidate } from "./labels.ts";
import { isBot, MAX_REVIEWS } from "./mine.ts";
import type { RepoConfig } from "./repo-config.ts";
import { mapLimit } from "./retry.ts";
import { appendJsonl, dataPaths, readJson, readJsonl } from "./store.ts";
import type { MinedPr, ReviewComment, ReviewCommentRecord } from "./types.ts";

/** The fields read from GitHub's "list review comments on a pull request". */
export interface ApiReviewComment {
  id: number;
  path: string;
  /** Null when the account was deleted. */
  user: { login: string; type: string } | null;
  created_at: string;
  /** Absent on the comment that starts a thread. */
  in_reply_to_id?: number;
  original_commit_id: string;
  original_line: number | null;
  side: "LEFT" | "RIGHT";
  subject_type: "line" | "file";
}

const PAGE_SIZE = 100;
/** 50 pages hold 5,000 comments; the largest eslint PR mined so far has 125. */
const MAX_PAGES = 50;

export function toReviewComment(comment: ApiReviewComment): ReviewComment {
  return {
    id: comment.id,
    path: comment.path,
    author: comment.user?.login ?? "ghost",
    // REST's `type` and GraphQL's `__typename` both name a bot account "Bot".
    authorIsBot: comment.user ? isBot({ login: comment.user.login, __typename: comment.user.type }) : false,
    createdAt: comment.created_at,
    inReplyToId: comment.in_reply_to_id ?? null,
    originalCommitOid: comment.original_commit_id,
    originalLine: comment.subject_type === "file" ? null : comment.original_line,
    side: comment.side,
  };
}

/** Every inline review comment on one PR, oldest first, without the comment text. */
export async function fetchReviewComments(
  client: GitHubClient,
  config: Pick<RepoConfig, "owner" | "name">,
  number: number,
): Promise<{ comments: ReviewComment[]; complete: boolean }> {
  const comments: ReviewComment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await client.getJson<ApiReviewComment[]>(
      `/repos/${config.owner}/${config.name}/pulls/${number}/comments?per_page=${PAGE_SIZE}&page=${page}`,
    );
    comments.push(...batch.map(toReviewComment));
    if (batch.length < PAGE_SIZE) return { comments, complete: true };
  }
  return { comments, complete: false };
}

/** Inline comments across every review of the PR, the author's and bots' included. */
function inlineCommentCount(pr: MinedPr): number {
  return pr.reviews.reduce((sum, review) => sum + review.inlineComments, 0);
}

/**
 * Every inline comment belongs to a review, so a PR whose reviews hold none
 * needs no request. That only holds when all of its reviews were mined: a PR
 * at the review limit may have a later review with comments, so it is asked.
 */
export function needsCommentRequest(pr: MinedPr): boolean {
  return inlineCommentCount(pr) > 0 || pr.reviews.length >= MAX_REVIEWS;
}

/**
 * Record where the inline review comments landed for each evaluation PR
 * already in the repository's prs.json. It reads that file and never rewrites
 * it, so the evaluated set of PRs stays as it was mined. A PR that
 * `needsCommentRequest` rules out is recorded without a request.
 * Finished PRs are skipped on the next run.
 */
export async function mineReviewComments(client: GitHubClient, config: RepoConfig): Promise<void> {
  const paths = dataPaths(config);
  const prs = await readJson<MinedPr[]>(paths.prs);
  const done = new Set((await readJsonl<ReviewCommentRecord>(paths.reviewComments)).map((r) => r.number));
  const todo = prs.filter((pr) => isEvalCandidate(pr, config) && !done.has(pr.number));
  const toFetch = todo.filter(needsCommentRequest).length;
  console.error(`recording comments for ${todo.length} PRs, ${toFetch} need a request (${done.size} already cached)`);

  let count = 0;
  let incomplete = 0;
  await mapLimit(todo, 4, async (pr) => {
    const { comments, complete } = needsCommentRequest(pr)
      ? await fetchReviewComments(client, config, pr.number)
      : { comments: [], complete: true };
    if (!complete) incomplete++;
    const record: ReviewCommentRecord = { number: pr.number, comments, ...(complete ? {} : { incomplete: true }) };
    await appendJsonl(paths.reviewComments, record);
    if (++count % 100 === 0) console.error(`  ${count}/${todo.length} PRs`);
  });
  if (incomplete) console.error(`warning: ${incomplete} PRs have more than ${PAGE_SIZE * MAX_PAGES} comments; the rest were not fetched`);
}
