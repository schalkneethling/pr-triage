import type { GitHubClient } from "../github.ts";
import type { Factors, Verdict } from "../policy.ts";
import type { TrustedFacts } from "../types.ts";

export const MARKER = "<!-- pr-triage:verdict -->";
const DATA_PREFIX = "<!-- pr-triage:data ";

export interface CommentInput {
  verdict: Verdict;
  facts: TrustedFacts;
  features: Record<string, number>;
  model: string;
  promptVersion: string;
  actionVersion: string;
  headSha: string;
  calibrated: boolean;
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
  const data = {
    version: input.actionVersion,
    model: input.model,
    promptVersion: input.promptVersion,
    headSha: input.headSha,
    verdict: input.verdict,
    features: input.features,
    facts: { ...input.facts, criticalPathMatches: input.facts.criticalPathMatches.length, sharedDirMatches: input.facts.sharedDirMatches.length },
  };
  return `${DATA_PREFIX}${Buffer.from(JSON.stringify(data)).toString("base64")} -->`;
}

export function decodeData(body: string): unknown {
  const start = body.indexOf(DATA_PREFIX);
  if (start < 0) return null;
  const end = body.indexOf(" -->", start);
  return JSON.parse(Buffer.from(body.slice(start + DATA_PREFIX.length, end), "base64").toString("utf8"));
}

interface IssueComment {
  id: number;
  body?: string;
  user: { login: string; type: string } | null;
}

/**
 * Update this Action's earlier comment, or create one. Only comments written
 * by a bot that carry the marker count, so a person who pastes the marker
 * cannot make the Action overwrite their comment.
 */
export async function upsertComment(client: GitHubClient, repo: string, number: number, body: string): Promise<"created" | "updated"> {
  for (let page = 1; page <= 30; page++) {
    const comments = await client.getJson<IssueComment[]>(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    const mine = comments.find((c) => c.user?.type === "Bot" && c.body?.startsWith(MARKER));
    if (mine) {
      await client.sendJson("PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body });
      return "updated";
    }
    if (comments.length < 100) break;
  }
  await client.sendJson("POST", `/repos/${repo}/issues/${number}/comments`, { body });
  return "created";
}
