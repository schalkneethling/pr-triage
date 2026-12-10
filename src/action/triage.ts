import { ACTION_VERSION, POLICY_VERSION } from "../defaults.ts";
import { parseUnifiedDiff } from "../diff.ts";
import { computeFeatures, maxRisk } from "../features.ts";
import type { GitHubClient } from "../github.ts";
import { DIFF_CHAR_BUDGET } from "../limits.ts";
import { decideVerdict, type Verdict } from "../policy.ts";
import { DecisionError, type Answer, type DecisionProvider } from "../providers/types.ts";
import { buildState, PROMPT_VERSION, QUESTIONS } from "../questions.ts";
import type { ActionConfig } from "./config.ts";
import { renderComment, type Assessment } from "./comment.ts";
import { fetchDiff, fetchPriorMergedCount, type PullRequest } from "./pr-data.ts";

export interface TriageResult {
  verdict: Verdict;
  comment: string;
  truncated: boolean;
  inputTokens: number;
}

/** Everything between "here is a PR" and "here is the comment", with no side effects on the PR. */
export async function triage(input: {
  client: GitHubClient;
  provider: DecisionProvider;
  repo: string;
  pr: PullRequest;
  config: ActionConfig;
  /** Earlier assessments of this PR, carried into the new comment's data. */
  history?: Assessment[];
}): Promise<TriageResult> {
  const { client, provider, repo, pr, config, history = [] } = input;
  const diff = await fetchDiff(client, repo, pr.number);
  const files = parseUnifiedDiff(diff.text);
  const priorMerged = await fetchPriorMergedCount(client, repo, pr.user.login, pr.created_at);
  const row = computeFeatures({
    pr: { number: pr.number, title: pr.title, body: pr.body ?? "", authorAssociation: pr.author_association, createdAt: pr.created_at },
    files,
    diffSource: diff.source,
    diffChars: diff.text.length,
    diffIncomplete: diff.missingPatches.length > 0,
    priorMerged,
    config: config.paths,
  });

  let answers: Record<string, Answer> | null = null;
  let modelError: string | null = null;
  let truncated = false;
  let inputTokens = 0;
  let charBudget = DIFF_CHAR_BUDGET;
  for (let attempt = 0; attempt < 3; attempt++) {
    const built = buildState({ repository: repo, title: pr.title, body: pr.body ?? "", files, facts: row.facts, config: config.paths, charBudget });
    truncated = built.truncated;
    try {
      const result = await provider.decide({ state: built.state, questions: QUESTIONS });
      answers = result.answers;
      inputTokens = result.inputTokens;
      break;
    } catch (error) {
      // A 400 can mean the state exceeded the token limit: halve the diff and try again.
      if (error instanceof DecisionError && error.status === 400 && attempt < 2) {
        charBudget = Math.floor(charBudget / 2);
        continue;
      }
      modelError = error instanceof Error ? error.message : String(error);
      break;
    }
  }

  // Truncation is decided while building the state, after the floor was computed.
  const floor =
    truncated && !row.floor.reasons.includes("diff-truncated")
      ? { requireHuman: true, minRisk: maxRisk(row.floor.minRisk, "medium"), reasons: [...row.floor.reasons, "diff-truncated"] }
      : row.floor;
  const verdict = decideVerdict(floor, answers, config.policy, modelError);
  const comment = renderComment({
    verdict,
    facts: row.facts,
    features: row.features,
    model: provider.model,
    promptVersion: PROMPT_VERSION,
    actionVersion: ACTION_VERSION,
    policyVersion: POLICY_VERSION,
    headSha: pr.head.sha,
    assessedAt: new Date().toISOString(),
    history,
    calibrated: config.policy.calibration !== null,
  });
  return { verdict, comment, truncated, inputTokens };
}
