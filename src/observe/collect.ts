import { decodeData, MARKER, type CommentData } from "../action/comment.ts";
import { HttpError, type GitHubClient } from "../github.ts";
import type { CheckResult, CiState, Observation } from "./log.ts";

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
  base: { ref: string };
}

interface CheckRuns {
  check_runs: { name: string; status: string; conclusion: string | null; app: { slug: string } | null }[];
}

interface CombinedStatus {
  statuses: { context: string; state: string }[];
}

/**
 * Files that define what the checks do. Matched on the path; a change to the
 * scripts in package.json is not detected, because telling it apart from a
 * dependency change needs the diff.
 */
const CHECK_CONFIG = [
  /^\.github\/(workflows|actions)\//,
  /(^|\/)(vitest|vite|jest|playwright|cypress|stryker|knip|eslint|prettier|biome|oxlint|lefthook|codecov|tsconfig)[^/]*\.(json|jsonc|js|cjs|mjs|ts|cts|mts|ya?ml|toml)$/,
  /(^|\/)\.(eslintrc|prettierrc|htmlvalidate|stylelintrc)[^/]*$/,
];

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
  const ci = await ciState(client, repo, number, data.headSha, pr.base.ref);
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
    ci,
  };
}

/** Required check names for the base branch, from rulesets and classic branch protection; null when unreadable. */
async function requiredChecks(client: GitHubClient, repo: string, branch: string): Promise<Set<string> | null> {
  try {
    const rules = await client.getJson<{ type: string; parameters?: { required_status_checks?: { context: string }[] } }[]>(
      `/repos/${repo}/rules/branches/${encodeURIComponent(branch)}`,
    );
    const info = await client.getJson<{ protection?: { required_status_checks?: { contexts?: string[] } } }>(
      `/repos/${repo}/branches/${encodeURIComponent(branch)}`,
    );
    return new Set([
      ...rules.flatMap((rule) => (rule.type === "required_status_checks" ? (rule.parameters?.required_status_checks ?? []).map((c) => c.context) : [])),
      ...(info.protection?.required_status_checks?.contexts ?? []),
    ]);
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

/** Checks and commit statuses on the assessed commit, which required checks are missing, and whether the PR changed check configuration. */
async function ciState(client: GitHubClient, repo: string, number: number, sha: string, baseRef: string): Promise<CiState | null> {
  try {
    const runs: CheckRuns["check_runs"] = [];
    for (let page = 1; page <= 10; page++) {
      const batch = (await client.getJson<CheckRuns>(`/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`)).check_runs;
      runs.push(...batch);
      if (batch.length < 100) break;
    }
    const status = await client.getJson<CombinedStatus>(`/repos/${repo}/commits/${sha}/status?per_page=100`);
    const required = await requiredChecks(client, repo, baseRef);
    const checks: CheckResult[] = [
      ...runs.map((run) => ({ name: run.name, app: run.app?.slug ?? null, status: run.status, conclusion: run.conclusion, required: required?.has(run.name) ?? false })),
      ...status.statuses.map((s) => ({
        name: s.context,
        app: null,
        status: s.state === "pending" ? "in_progress" : "completed",
        conclusion: s.state === "pending" ? null : s.state,
        required: required?.has(s.context) ?? false,
      })),
    ];
    const reported = new Set(checks.map((c) => c.name));
    const changed: string[] = [];
    for (let page = 1; page <= 30; page++) {
      const files = await client.getJson<{ filename: string }[]>(`/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
      changed.push(...files.map((f) => f.filename));
      if (files.length < 100) break;
    }
    return {
      headSha: sha,
      checks,
      requiredMissing: required ? [...required].filter((name) => !reported.has(name)) : [],
      requiredKnown: required !== null,
      checkConfigChanged: changed.filter((path) => CHECK_CONFIG.some((pattern) => pattern.test(path))),
    };
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}
