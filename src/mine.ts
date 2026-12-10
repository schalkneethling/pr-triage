import type { GitHubClient } from "./github.ts";
import { HttpError } from "./github.ts";
import type { RepoConfig } from "./repo-config.ts";
import type { DiffRecord, MinedPr, MinedReview, ReviewState } from "./types.ts";
import { appendJsonl, readJsonl, paths, writeJson, writeText } from "./store.ts";
import { mapLimit } from "./retry.ts";
import { isEvalCandidate, firstReviewCommit } from "./labels.ts";

const PR_QUERY = `
query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, orderBy: {field: CREATED_AT, direction: DESC}, first: 50, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title body createdAt mergedAt authorAssociation
        author { login __typename }
        baseRefOid headRefOid
        mergeCommit { oid }
        reviews(first: 100) {
          nodes {
            author { login __typename }
            state submittedAt
            commit { oid }
            comments { totalCount }
          }
        }
      }
    }
  }
}`;

interface Actor {
  login: string;
  __typename: string;
}

interface PrNode {
  number: number;
  title: string;
  body: string;
  createdAt: string;
  mergedAt: string;
  authorAssociation: string;
  author: Actor | null;
  baseRefOid: string;
  headRefOid: string;
  mergeCommit: { oid: string } | null;
  reviews: {
    nodes: {
      author: Actor | null;
      state: ReviewState;
      submittedAt: string | null;
      commit: { oid: string } | null;
      comments: { totalCount: number };
    }[];
  };
}

interface PrPage {
  repository: {
    pullRequests: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: PrNode[];
    };
  };
}

export function isBot(actor: Actor | null): boolean {
  if (!actor) return false;
  return actor.__typename === "Bot" || actor.login.endsWith("[bot]");
}

export function toMinedPr(node: PrNode): MinedPr {
  const reviews: MinedReview[] = node.reviews.nodes.map((review) => ({
    author: review.author?.login ?? "ghost",
    authorIsBot: isBot(review.author),
    state: review.state,
    submittedAt: review.submittedAt,
    commitOid: review.commit?.oid ?? null,
    inlineComments: review.comments.totalCount,
  }));
  return {
    number: node.number,
    title: node.title,
    body: node.body,
    author: node.author?.login ?? "ghost",
    authorIsBot: isBot(node.author),
    authorAssociation: node.authorAssociation,
    createdAt: node.createdAt,
    mergedAt: node.mergedAt,
    baseRefOid: node.baseRefOid,
    headRefOid: node.headRefOid,
    mergeCommitOid: node.mergeCommit?.oid ?? null,
    reviews,
  };
}

/** Every merged PR created on or after `config.historySince`, newest first. */
export async function minePrs(client: GitHubClient, config: RepoConfig): Promise<MinedPr[]> {
  const prs: MinedPr[] = [];
  let after: string | null = null;
  for (;;) {
    const page: PrPage = await client.graphql<PrPage>(PR_QUERY, {
      owner: config.owner,
      name: config.name,
      after,
    });
    const { nodes, pageInfo } = page.repository.pullRequests;
    let reachedEnd = false;
    for (const node of nodes) {
      if (node.createdAt < config.historySince) {
        reachedEnd = true;
        break;
      }
      prs.push(toMinedPr(node));
    }
    console.error(`mined ${prs.length} PRs (oldest so far ${prs.at(-1)?.createdAt ?? "-"})`);
    if (reachedEnd || !pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  if (prs.some((pr) => pr.reviews.length === 100)) {
    console.error("warning: some PRs have 100+ reviews; later reviews were not fetched");
  }
  return prs;
}

const DIFF = "application/vnd.github.diff";

/**
 * Fetch the diff a reviewer would have seen first: base...first-reviewed
 * commit when a non-author review exists, otherwise base...head. The
 * three-dot compare diffs against the merge base, so later updates to the
 * base branch do not leak in.
 */
async function fetchDiff(client: GitHubClient, config: RepoConfig, pr: MinedPr): Promise<{ record: DiffRecord; diff: string }> {
  const reviewed = firstReviewCommit(pr);
  const commitOid = reviewed ?? pr.headRefOid;
  const source = reviewed ? "first-review" : "head";
  const repo = `/repos/${config.owner}/${config.name}`;
  try {
    const diff = await client.getText(`${repo}/compare/${pr.baseRefOid}...${commitOid}`, DIFF);
    return { record: { number: pr.number, source, commitOid }, diff };
  } catch (compareError) {
    if (!(compareError instanceof HttpError)) throw compareError;
    try {
      const diff = await client.getText(`${repo}/pulls/${pr.number}`, DIFF);
      return {
        record: { number: pr.number, source: "pr-final", commitOid: pr.headRefOid, error: compareError.message },
        diff,
      };
    } catch (finalError) {
      if (!(finalError instanceof HttpError)) throw finalError;
      return {
        record: { number: pr.number, source: "none", commitOid: null, error: finalError.message },
        diff: "",
      };
    }
  }
}

export async function mine(client: GitHubClient, config: RepoConfig): Promise<void> {
  const prs = await minePrs(client, config);
  await writeJson(paths.prs, prs);

  const done = new Set((await readJsonl<DiffRecord>(paths.diffIndex)).map((r) => r.number));
  const todo = prs.filter((pr) => isEvalCandidate(pr, config) && !done.has(pr.number));
  console.error(`fetching ${todo.length} diffs (${done.size} already cached)`);
  let count = 0;
  await mapLimit(todo, 4, async (pr) => {
    const { record, diff } = await fetchDiff(client, config, pr);
    await writeText(paths.diff(pr.number), diff);
    await appendJsonl(paths.diffIndex, record);
    if (++count % 50 === 0) console.error(`  ${count}/${todo.length} diffs`);
  });
}
