import { readFile } from "node:fs/promises";
import { isUsable, loadPrFiles } from "./commented-files.ts";
import { parseUnifiedDiff, type DiffFile } from "./diff.ts";
import { buildFileRequests, FILE_PROMPT_VERSION, fileQuestionName, type FileQuestionKind } from "./file-questions.ts";
import { DIFF_CHAR_BUDGET } from "./limits.ts";
import { DecisionError, type DecisionProvider } from "./providers/types.ts";
import type { RepoConfig } from "./repo-config.ts";
import { createLimiter, mapLimit, type Limiter } from "./retry.ts";
import { splitByTime } from "./split.ts";
import { appendJsonl, dataPaths, exists, readJson, writeJson, type RepoRef } from "./store.ts";
import type { MinedPr } from "./types.ts";

/**
 * Asks the decision model the per-file questions and caches the answers, one
 * file per PR and variant. Every run is given the most requests it may send,
 * because each request costs money.
 */

/** `whole-pr` sends every file's diff in one request; `one-file` sends one request per file. */
export const FILE_VARIANTS = ["whole-pr", "one-file"] as const;
export type FileVariant = (typeof FILE_VARIANTS)[number];

export const SPLIT_PARTS = ["train", "calibration", "test"] as const;
export type SplitPart = (typeof SPLIT_PARTS)[number];

export interface StoredFileDecision {
  number: number;
  model: string;
  promptVersion: string;
  variant: FileVariant;
  /** Requests whose answers are stored here. A request repeated after a size error is counted once. */
  requests: number;
  inputTokens: number;
  charBudget: number;
  notAsked: number[];
  cut: number[];
  /** One entry per file of the diff, in diff order. The answers are null where no question was asked. */
  files: { path: string; comment: number | null; judgement: number | null }[];
}

/**
 * The HTTP requests a run may still send. `decideFiles` sets aside the first
 * attempt of each request before it starts a PR. A retry is a further HTTP
 * request, so the provider charges it here through `chargeAttempt`.
 */
export class RequestBudget {
  readonly allowed: number;
  left: number;
  constructor(requests: number) {
    this.allowed = requests;
    this.left = requests;
  }
  /** Sets `count` requests aside, or returns false and takes nothing when fewer are left. */
  take(count: number): boolean {
    if (count > this.left) return false;
    this.left -= count;
    return true;
  }
  /**
   * For a provider's `beforeAttempt`. The first attempt (0) is already set
   * aside. Each later one takes one more request, and is refused with an
   * error the provider does not retry when none is left.
   */
  chargeAttempt = (attempt: number): void => {
    if (attempt === 0 || this.take(1)) return;
    throw new DecisionError("The request cap was reached, so a failed request was not sent again.", {
      status: null,
      errorType: "request_cap",
      retryable: false,
    });
  };
}

/** The model's probability for each file of the PR. A file no question was asked about scores zero. */
export function fileScores(decision: StoredFileDecision, kind: FileQuestionKind): number[] {
  return decision.files.map((file) => file[kind] ?? 0);
}

/** The mean of the model's two probabilities for each file of the PR. A file no question was asked about scores zero. */
export function averagedFileScores(decision: StoredFileDecision): number[] {
  return decision.files.map((file) => ((file.comment ?? 0) + (file.judgement ?? 0)) / 2);
}

/**
 * Asks about every file of one PR. Returns null, having sent nothing more,
 * when the budget cannot cover all of the PR's requests.
 */
export async function decideFiles(
  provider: DecisionProvider,
  pr: { number: number; repository: string; title: string; body: string; files: readonly DiffFile[] },
  variant: FileVariant,
  budget: RequestBudget,
  run: Limiter,
): Promise<StoredFileDecision | null> {
  let charBudget = DIFF_CHAR_BUDGET;
  for (let attempt = 0; ; attempt++) {
    const built = buildFileRequests({
      repository: pr.repository,
      title: pr.title,
      body: pr.body,
      files: pr.files,
      maxQuestions: provider.capabilities.maxQuestions,
      charBudget,
      ...(variant === "one-file" ? { maxFilesPerRequest: 1 } : {}),
    });
    if (!budget.take(built.requests.length)) return null;
    try {
      const results = await Promise.all(
        built.requests.map((request) => run(() => provider.decide({ state: request.state, questions: request.questions }))),
      );
      const files: StoredFileDecision["files"] = pr.files.map((file) => ({ path: file.path, comment: null, judgement: null }));
      built.requests.forEach((request, requestIndex) => {
        const { answers } = results[requestIndex]!;
        for (const index of request.asked) {
          for (const kind of ["comment", "judgement"] as const) {
            const answer = answers[fileQuestionName(index, kind)];
            // validateAnswers has already checked that every question got a noul.
            if (answer?.type === "noul") files[index]![kind] = answer.noul;
          }
        }
      });
      return {
        number: pr.number,
        model: results[0]?.model ?? provider.model,
        promptVersion: FILE_PROMPT_VERSION,
        variant,
        requests: built.requests.length,
        inputTokens: results.reduce((sum, result) => sum + result.inputTokens, 0),
        charBudget,
        notAsked: built.notAsked,
        cut: built.cut,
        files,
      };
    } catch (error) {
      // A 400 can mean a request exceeded the token limit: halve the budget and ask again.
      if (error instanceof DecisionError && error.status === 400 && attempt < 2) {
        charBudget = Math.floor(charBudget / 2);
        continue;
      }
      throw error;
    }
  }
}

/** The scorable PRs of one part of a repository's date split, oldest first. */
export async function splitNumbers(config: RepoConfig, part: SplitPart): Promise<number[]> {
  const usable = (await loadPrFiles(config)).filter(isUsable);
  return splitByTime(usable, (pr) => pr.createdAt)[part].map((pr) => pr.number);
}

export interface FileDecideOptions {
  part: SplitPart;
  variant: FileVariant;
  /**
   * The HTTP requests this run may send, across all the repositories given.
   * The provider must charge its retries to the same budget.
   */
  budget: RequestBudget;
  concurrency?: number;
  /** Decide at most this many PRs per repository. */
  limit?: number;
}

/** Failures are logged and retried on the next run, never cached. */
export async function runFileDecide(provider: DecisionProvider, configs: readonly RepoConfig[], options: FileDecideOptions): Promise<void> {
  const { budget } = options;
  const concurrency = options.concurrency ?? 4;
  const run = createLimiter(concurrency);
  let tokens = 0;
  for (const config of configs) {
    const slug = `${config.owner}/${config.name}`;
    const paths = dataPaths(config);
    const mined = new Map((await readJson<MinedPr[]>(paths.prs)).map((pr) => [pr.number, pr]));
    const todo: number[] = [];
    const numbers = await splitNumbers(config, options.part);
    for (const number of numbers) {
      if (!(await exists(paths.fileDecision(provider.model, FILE_PROMPT_VERSION, options.variant, number)))) todo.push(number);
    }
    const batch = todo.slice(0, options.limit ?? todo.length);
    console.error(`${slug}: ${numbers.length - todo.length} cached, deciding ${batch.length} (${options.variant}, ${options.part})`);

    let decided = 0;
    let skipped = 0;
    let failed = 0;
    await mapLimit(batch, concurrency, async (number) => {
      const pr = mined.get(number)!;
      const files = parseUnifiedDiff(await readFile(paths.diff(number), "utf8"));
      try {
        const stored = await decideFiles(provider, { number, repository: slug, title: pr.title, body: pr.body, files }, options.variant, budget, run);
        if (!stored) {
          skipped++;
          return;
        }
        await writeJson(paths.fileDecision(provider.model, FILE_PROMPT_VERSION, options.variant, number), stored);
        tokens += stored.inputTokens;
        decided++;
      } catch (error) {
        failed++;
        await appendJsonl(paths.fileDecisionErrors, {
          number,
          variant: options.variant,
          at: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
        });
        if (error instanceof DecisionError && [401, 402, 403].includes(error.status ?? 0)) throw error; // fatal: key or credits
      }
    });
    console.error(`${slug}: ${decided} decided, ${failed} failed, ${skipped} left for a run with more requests`);
  }
  console.error(`requests sent, retries included: ${budget.allowed - budget.left} of ${budget.allowed} allowed; input tokens billed for stored answers: ${tokens}`);
}

/** The cached answers for the PRs given, by PR number. PRs without answers are left out. */
export async function loadFileDecisions(
  repo: RepoRef,
  model: string,
  variant: FileVariant,
  numbers: readonly number[],
): Promise<Map<number, StoredFileDecision>> {
  const paths = dataPaths(repo);
  const decisions = new Map<number, StoredFileDecision>();
  for (const number of numbers) {
    const path = paths.fileDecision(model, FILE_PROMPT_VERSION, variant, number);
    if (await exists(path)) decisions.set(number, await readJson<StoredFileDecision>(path));
  }
  return decisions;
}
