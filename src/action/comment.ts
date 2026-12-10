import type { GitHubClient } from "../github.ts";
import type { Factors, Verdict } from "../policy.ts";
import type { RiskLevel, TrustedFacts } from "../types.ts";

export const MARKER = "<!-- pr-triage:verdict -->";
const DATA_PREFIX = "<!-- pr-triage:data ";

/** One earlier assessment, kept small so a long-lived PR's history fits in the comment. */
export interface Assessment {
  headSha: string;
  /** Null for assessments made before 0.2.0, which did not record the time. */
  assessedAt: string | null;
  version: string;
  policyVersion: string;
  reviewNeeded: { recommended: boolean; probability: number | null };
  humanSignoff: { recommended: boolean; reasons: string[] };
  risk: RiskLevel;
}

/** The hidden data block. Fields marked optional are absent from comments written before 0.2.0. */
export interface CommentData {
  version: string;
  policyVersion?: string;
  model: string;
  promptVersion: string;
  headSha: string;
  assessedAt?: string;
  verdict: Verdict;
  features: Record<string, number>;
  /** Earlier assessments of this PR, oldest first. The first is never dropped. */
  history?: Assessment[];
}

/** Bounds the comment's size on PRs with many pushes; GitHub caps a comment at 65,536 characters. */
export const MAX_HISTORY = 30;

export interface CommentInput {
  verdict: Verdict;
  facts: TrustedFacts;
  features: Record<string, number>;
  model: string;
  promptVersion: string;
  actionVersion: string;
  policyVersion: string;
  headSha: string;
  assessedAt: string;
  history: Assessment[];
  calibrated: boolean;
}

export function toAssessment(data: CommentData): Assessment {
  return {
    headSha: data.headSha,
    assessedAt: data.assessedAt ?? null,
    version: data.version,
    policyVersion: data.policyVersion ?? "1",
    reviewNeeded: { recommended: data.verdict.reviewNeeded.recommended, probability: data.verdict.reviewNeeded.probability },
    humanSignoff: data.verdict.humanSignoff,
    risk: data.verdict.risk,
  };
}

/**
 * The earlier assessments to carry into a new comment: the previous comment's
 * history plus its own verdict. A rerun on the same commit replaces the
 * previous verdict instead of adding to the history. When the history is
 * full, the first assessment stays, because it is the one made before any
 * review, and the oldest of the rest go.
 */
export function carryHistory(previous: CommentData | null, headSha: string): Assessment[] {
  if (!previous) return [];
  const history = previous.history ?? [];
  const prior = previous.headSha === headSha ? history : [...history, toAssessment(previous)];
  return prior.length > MAX_HISTORY ? [prior[0]!, ...prior.slice(-(MAX_HISTORY - 1))] : prior;
}

/** File paths come from the PR author: keep them inside a code span and on one line. */
export function codePath(path: string): string {
  return `\`${path.replace(/[`\r\n]/g, "?").slice(0, 200)}\``;
}

function listPaths(paths: string[], max = 5): string {
  const shown = paths.slice(0, max).map(codePath).join(", ");
  return paths.length > max ? `${shown} and ${paths.length - max} more` : shown;
}

/** Turn a reason code such as `critical-path:a,b` into a sentence. */
export function describeReason(reason: string): string {
  const [code, rest = ""] = reason.split(/:(.*)/s, 2) as [string, string?];
  const paths = rest ? rest.split(",") : [];
  switch (code) {
    case "protected-path":
      return `Changes a protected path (CI, ownership or triage config): ${listPaths(paths)}`;
    case "critical-path":
      return `Changes a critical path: ${listPaths(paths)}`;
    case "dependencies":
      return `Changes dependency manifests or lockfiles: ${listPaths(paths)}`;
    case "first-time-contributor":
      return "The author has no earlier merged PRs in this repository";
    case "author-history-unavailable":
      return "The author's history could not be checked";
    case "diff-unavailable":
      return "The diff could not be fetched";
    case "diff-truncated":
      return "The diff was too large to assess in full";
    case "diff-incomplete":
      return "GitHub omitted some file patches, so part of the change was not assessed";
    case "text-addressed-to-ai":
      return "The description or diff contains text addressed to an AI";
    case "model-unavailable":
      return "The decision model gave no answer, so this falls back to asking a human";
    default:
      return reason.charAt(0).toUpperCase() + reason.slice(1);
  }
}

const FACTOR_NAMES: Record<keyof Factors, [string, [string, string, string]]> = {
  blastRadius: ["Blast radius", ["small", "medium", "large"]],
  complexity: ["Complexity", ["low", "medium", "high"]],
  potentialDamage: ["Potential damage", ["low", "medium", "high"]],
};

function factorLine(factors: Factors): string {
  return (Object.keys(FACTOR_NAMES) as (keyof Factors)[])
    .map((key) => {
      const [name, levels] = FACTOR_NAMES[key];
      return `${name}: **${levels[["low", "medium", "high"].indexOf(factors[key])]}**`;
    })
    .join(" · ");
}

const pct = (p: number) => `${Math.round(100 * p)}%`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function renderComment(input: CommentInput): string {
  const { verdict, facts } = input;
  const lines: string[] = [MARKER];
  const human = verdict.humanSignoff.recommended ? "Human sign-off recommended" : "Agent review is enough";
  const review = verdict.reviewNeeded.probability === null ? "unknown" : verdict.reviewNeeded.recommended ? "likely" : "unlikely";
  lines.push(`### ${human} · Review needed: ${review} · Risk: ${verdict.risk}`, "");

  if (verdict.reviewNeeded.probability !== null) {
    const p = pct(verdict.reviewNeeded.probability);
    lines.push(
      `**Review needed** asks whether a careful reviewer, human or agent, would find problems. Estimated at ${p}${input.calibrated ? "" : " (uncalibrated)"}.`,
      "",
    );
  }

  if (verdict.humanSignoff.recommended) {
    lines.push("**Why a human should sign off**", "");
    const reasons = verdict.humanSignoff.reasons.length ? verdict.humanSignoff.reasons : [`Risk: ${verdict.risk}`];
    for (const reason of reasons) lines.push(`- ${describeReason(reason)}`);
    lines.push("");
  } else {
    lines.push("No rule or model answer calls for a person's judgment here, so an agent review loop can see this through.", "");
  }

  if (verdict.factors) lines.push(factorLine(verdict.factors), "");
  if (verdict.categories.length) lines.push(`Categories: ${verdict.categories.join(", ")}`, "");

  const dirs = facts.topLevelDirs.length;
  lines.push(
    "<details><summary>Facts computed from the diff</summary>",
    "",
    `- ${plural(facts.additions, "line")} added and ${facts.deletions} removed, across ${plural(facts.filesChanged, "file")} in ${dirs} top-level ${dirs === 1 ? "directory" : "directories"}`,
    `- Tests changed: ${facts.testsChanged ? "yes" : "no"}${facts.docsOnly ? " · documentation only" : ""}`,
    `- Author's earlier merged PRs here: ${facts.authorPriorMergedPrs ?? "unknown"}${facts.authorIsMaintainer ? " (maintainer)" : ""}`,
    "",
    "</details>",
    "",
  );
  if (verdict.modelError) lines.push(`> [!WARNING]\n> The decision model failed: ${verdict.modelError.replace(/\s+/g, " ").slice(0, 200)}`, "");

  lines.push(
    `<sub>Advisory only. pr-triage ${input.actionVersion} with \`${input.model}\`, assessed at ${input.headSha.slice(0, 7)}. Was this right? React 👍 or 👎 on this comment.</sub>`,
  );
  lines.push(encodeData(input));
  return lines.join("\n");
}

/** Scores and features for later analysis, base64-encoded so they cannot break out of the HTML comment. */
function encodeData(input: CommentInput): string {
  const data: CommentData & { facts: unknown } = {
    version: input.actionVersion,
    policyVersion: input.policyVersion,
    model: input.model,
    promptVersion: input.promptVersion,
    headSha: input.headSha,
    assessedAt: input.assessedAt,
    verdict: input.verdict,
    features: input.features,
    facts: { ...input.facts, criticalPathMatches: input.facts.criticalPathMatches.length, sharedDirMatches: input.facts.sharedDirMatches.length },
    history: input.history,
  };
  return `${DATA_PREFIX}${Buffer.from(JSON.stringify(data)).toString("base64")} -->`;
}

/** The data block of a comment, or null when it is missing or unreadable. */
export function decodeData(body: string): CommentData | null {
  const start = body.indexOf(DATA_PREFIX);
  if (start < 0) return null;
  const end = body.indexOf(" -->", start);
  try {
    const data = JSON.parse(Buffer.from(body.slice(start + DATA_PREFIX.length, end), "base64").toString("utf8")) as CommentData;
    return typeof data?.headSha === "string" && typeof data.verdict === "object" ? data : null;
  } catch {
    return null;
  }
}

interface IssueComment {
  id: number;
  body?: string;
  user: { login: string; type: string } | null;
}

/**
 * This Action's earlier comment on the PR, if any. Only comments written by a
 * bot that carry the marker count, so a person who pastes the marker cannot
 * make the Action overwrite their comment or feed it a history.
 */
export async function findComment(client: GitHubClient, repo: string, number: number): Promise<{ id: number; body: string } | null> {
  for (let page = 1; page <= 30; page++) {
    const comments = await client.getJson<IssueComment[]>(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    const mine = comments.find((c) => c.user?.type === "Bot" && c.body?.startsWith(MARKER));
    if (mine) return { id: mine.id, body: mine.body ?? "" };
    if (comments.length < 100) break;
  }
  return null;
}

/** Update the earlier comment when there is one, or create the first. */
export async function writeComment(
  client: GitHubClient,
  repo: string,
  number: number,
  existingId: number | null,
  body: string,
): Promise<"created" | "updated"> {
  if (existingId !== null) {
    await client.sendJson("PATCH", `/repos/${repo}/issues/comments/${existingId}`, { body });
    return "updated";
  }
  await client.sendJson("POST", `/repos/${repo}/issues/${number}/comments`, { body });
  return "created";
}
