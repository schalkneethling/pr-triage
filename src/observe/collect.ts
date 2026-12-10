import { decodeData, MARKER, type CommentData } from "../action/comment.ts";
import { HttpError, type GitHubClient } from "../github.ts";
import type { Observation } from "./log.ts";

interface RepoComment {
  html_url: string;
  issue_url: string;
  created_at: string;
  updated_at: string;
  body?: string;
  user: { type: string } | null;
  reactions?: { "+1": number; "-1": number };
}

interface PullRequestInfo {
  html_url: string;
  title: string;
  state: "open" | "closed";
  merged_at: string | null;
  user: { login: string };
  head: { sha: string };
}

interface Review {
  user: { login: string } | null;
  state: string;
  submitted_at: string | null;
}

/** Every pr-triage comment in `repo` updated since `since`, with the PR's outcome so far. */
export async function collectRepo(client: GitHubClient, repo: string, since: string): Promise<Omit<Observation, "judgment">[]> {
  const found: Omit<Observation, "judgment">[] = [];
  for (let page = 1; page <= 50; page++) {
    const comments = await client.getJson<RepoComment[]>(
      `/repos/${repo}/issues/comments?since=${encodeURIComponent(since)}&per_page=100&page=${page}`,
    );
    for (const comment of comments) {
      if (comment.user?.type !== "Bot" || !comment.body?.startsWith(MARKER)) continue;
      const data = decodeData(comment.body);
      if (!data) continue;
      const number = Number(comment.issue_url.split("/").pop());
      found.push(await observe(client, repo, number, comment, data));
    }
    if (comments.length < 100) break;
  }
  return found;
}

async function observe(client: GitHubClient, repo: string, number: number, comment: RepoComment, data: CommentData): Promise<Omit<Observation, "judgment">> {
  const pr = await client.getJson<PullRequestInfo>(`/repos/${repo}/pulls/${number}`);
  const reviews = (await client.getJson<Review[]>(`/repos/${repo}/pulls/${number}/reviews?per_page=100`)).filter(
    (review) => review.user?.login !== pr.user.login,
  );
  let commitsAfterAssessment: number | null = 0;
  if (pr.head.sha !== data.headSha) {
    try {
      const comparison = await client.getJson<{ ahead_by: number }>(`/repos/${repo}/compare/${data.headSha}...${pr.head.sha}`);
      commitsAfterAssessment = comparison.ahead_by;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      commitsAfterAssessment = null; // e.g. the assessed commit was force-pushed away
    }
  }
  const v = data.verdict;
  const earliest = data.history?.[0];
  return {
    url: pr.html_url,
    repo,
    number,
    title: pr.title,
    commentUrl: comment.html_url,
    assessedAt: comment.updated_at,
    headSha: data.headSha,
    version: data.version,
    model: data.model,
    promptVersion: data.promptVersion,
    policyVersion: data.policyVersion ?? "1",
    assessments: (data.history?.length ?? 0) + 1,
    first: {
      headSha: earliest?.headSha ?? data.headSha,
      assessedAt: comment.created_at,
      reviewNeeded: earliest?.reviewNeeded.recommended ?? v.reviewNeeded.recommended,
      reviewProbability: earliest ? earliest.reviewNeeded.probability : v.reviewNeeded.probability,
      reviewedBefore: reviews.some((review) => review.submitted_at !== null && review.submitted_at < comment.created_at),
    },
    verdict: {
      humanSignoff: v.humanSignoff.recommended,
      signoffReasons: v.humanSignoff.reasons,
      reviewNeeded: v.reviewNeeded.recommended,
      reviewProbability: v.reviewNeeded.probability,
      risk: v.risk,
      categories: v.categories,
      modelError: v.modelError,
    },
    reactions: { up: comment.reactions?.["+1"] ?? 0, down: comment.reactions?.["-1"] ?? 0 },
    outcome: {
      state: pr.merged_at ? "merged" : pr.state,
      reviews: reviews.length,
      changesRequested: reviews.some((review) => review.state === "CHANGES_REQUESTED"),
      commitsAfterAssessment,
    },
  };
}
