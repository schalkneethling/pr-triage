import { readFile } from "node:fs/promises";
import { parseUnifiedDiff } from "./diff.ts";
import { computeFeatures, priorMergedCount } from "./features.ts";
import { findReverts, isEvalCandidate, labelPr } from "./labels.ts";
import { DIFF_CHAR_BUDGET } from "./limits.ts";
import { DecisionError, type Answer, type DecisionProvider } from "./providers/types.ts";
import { buildState, PROMPT_VERSION, QUESTIONS } from "./questions.ts";
import type { RepoConfig } from "./repo-config.ts";
import { mapLimit } from "./retry.ts";
import { appendJsonl, dataPaths, exists, readJson, readJsonl, writeJson, writeJsonl, type RepoRef } from "./store.ts";
import type { DiffRecord, FeatureRow, Label, MinedPr } from "./types.ts";

export async function runLabel(config: RepoConfig): Promise<Label[]> {
  const paths = dataPaths(config);
  const prs = await readJson<MinedPr[]>(paths.prs);
  const reverts = findReverts(prs, config);
  const labels = prs.filter((pr) => isEvalCandidate(pr, config)).map((pr) => labelPr(pr, reverts.get(pr.number)));
  await writeJsonl(paths.labels, labels);
  const positives = labels.filter((l) => l.positive).length;
  console.error(`${labels.length} labelled PRs, ${positives} positive (${((100 * positives) / labels.length).toFixed(1)}%)`);
  return labels;
}

export async function runFeatures(config: RepoConfig): Promise<FeatureRow[]> {
  const paths = dataPaths(config);
  const prs = await readJson<MinedPr[]>(paths.prs);
  const diffs = new Map((await readJsonl<DiffRecord>(paths.diffIndex)).map((r) => [r.number, r]));
  const rows: FeatureRow[] = [];
  for (const pr of prs.filter((p) => isEvalCandidate(p, config))) {
    const record = diffs.get(pr.number);
    if (!record) continue; // diff not fetched yet
    const text = await readFile(paths.diff(pr.number), "utf8");
    rows.push(
      computeFeatures({
        pr,
        files: parseUnifiedDiff(text),
        diffSource: record.source,
        diffChars: text.length,
        priorMerged: priorMergedCount(pr, prs),
        config,
      }),
    );
  }
  rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  await writeJsonl(paths.features, rows);
  console.error(`${rows.length} feature rows, ${rows.filter((r) => r.floor.requireHuman).length} with a rule floor`);
  return rows;
}

export interface StoredDecision {
  number: number;
  model: string;
  promptVersion: string;
  truncated: boolean;
  omittedFiles: string[];
  charBudget: number;
  inputTokens: number;
  answers: Record<string, Answer>;
}

/**
 * Ask the provider every question for each PR and cache the answers. Newest
 * PRs go first, because they form the test split. Failures are logged and
 * retried on the next run, never cached.
 */
export async function runDecide(
  provider: DecisionProvider,
  config: RepoConfig,
  options: { limit?: number; concurrency?: number } = {},
): Promise<void> {
  const paths = dataPaths(config);
  const prs = new Map((await readJson<MinedPr[]>(paths.prs)).map((pr) => [pr.number, pr]));
  const rows = (await readJsonl<FeatureRow>(paths.features)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const todo: FeatureRow[] = [];
  for (const row of rows) {
    if (!(await exists(paths.decision(provider.model, PROMPT_VERSION, row.number)))) todo.push(row);
  }
  const batch = todo.slice(0, options.limit ?? todo.length);
  console.error(`${rows.length - todo.length} cached, deciding ${batch.length} with ${provider.model}`);

  let done = 0;
  let failed = 0;
  await mapLimit(batch, options.concurrency ?? 4, async (row) => {
    const pr = prs.get(row.number)!;
    const files = parseUnifiedDiff(await readFile(paths.diff(row.number), "utf8"));
    let charBudget = DIFF_CHAR_BUDGET;
    for (let attempt = 0; attempt < 3; attempt++) {
      const built = buildState({
        repository: `${config.owner}/${config.name}`,
        title: pr.title,
        body: pr.body,
        files,
        facts: row.facts,
        config,
        charBudget,
      });
      try {
        const result = await provider.decide({ state: built.state, questions: QUESTIONS });
        const stored: StoredDecision = {
          number: row.number,
          model: result.model,
          promptVersion: PROMPT_VERSION,
          truncated: built.truncated,
          omittedFiles: built.omittedFiles,
          charBudget,
          inputTokens: result.inputTokens,
          answers: result.answers,
        };
        await writeJson(paths.decision(provider.model, PROMPT_VERSION, row.number), stored);
        break;
      } catch (error) {
        // A 400 can mean the state exceeded the token limit: halve the diff and try again.
        if (error instanceof DecisionError && error.status === 400 && attempt < 2) {
          charBudget = Math.floor(charBudget / 2);
          continue;
        }
        failed++;
        await appendJsonl(paths.decisionErrors, {
          number: row.number,
          at: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
        });
        if (error instanceof DecisionError && [401, 402, 403].includes(error.status ?? 0)) throw error; // fatal: key or credits
        break;
      }
    }
    if (++done % 25 === 0) console.error(`  ${done}/${batch.length} (${failed} failed)`);
  });
  console.error(`done: ${done - failed} decided, ${failed} failed`);
}

export async function loadDecisions(repo: RepoRef, model: string, numbers: readonly number[]): Promise<Map<number, StoredDecision>> {
  const paths = dataPaths(repo);
  const decisions = new Map<number, StoredDecision>();
  for (const number of numbers) {
    const path = paths.decision(model, PROMPT_VERSION, number);
    if (await exists(path)) decisions.set(number, await readJson<StoredDecision>(path));
  }
  return decisions;
}
