import { loadPrFiles } from "./commented-files.ts";
import { fitFileModel, fittedOrdering, withPredictions } from "./file-model.ts";
import { averagedFileScores, fileScores, FILE_VARIANTS, loadFileDecisions, type FileVariant } from "./file-pipeline.ts";
import { FILE_QUESTION_KINDS, type FileQuestionKind } from "./file-questions.ts";
import type { LogisticModel } from "./logistic.ts";
import {
  evaluate,
  measuresTable,
  ORDERINGS,
  qualityByRepository,
  rankedPrs,
  renderOrderings,
  type Ordering,
  type OrderingResult,
  type RankedPr,
  type RepositoryOrderings,
} from "./orderings.ts";
import type { RepoConfig } from "./repo-config.ts";
import { splitByTime } from "./split.ts";

export const FITTED_HERE = "Fitted on this repository's oldest PRs";
export const FITTED_ELSEWHERE = "Fitted on the other repositories";
const LARGEST = "Largest change first";

/** Mean and standard error of `a` minus `b` over the PRs where both have a ranking quality. */
export function qualityDifference(a: OrderingResult, b: OrderingResult): { mean: number; error: number; prs: number } {
  const differences = a.qualityByPr
    .map((quality, index) => quality - b.qualityByPr[index]!)
    .filter(Number.isFinite);
  const mean = differences.reduce((sum, value) => sum + value, 0) / differences.length;
  const variance = differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, differences.length - 1);
  return { mean, error: Math.sqrt(variance / differences.length), prs: differences.length };
}

export interface FittedRepository extends RepositoryOrderings {
  trainPrs: number;
  /** The model fitted on this repository's training PRs. */
  model: LogisticModel;
}

const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`;

/** The fitted baseline against the simple orderings, all on the newest fifth of each repository's PRs. */
export function renderFitted(pooled: RepositoryOrderings, repositories: readonly FittedRepository[]): string {
  const out: string[] = [];
  out.push(
    "# A fitted baseline",
    "",
    `A logistic regression over facts about each file: its size, its share of the PR, whether it is new, its type, its group (tests, docs, lockfile, critical path), its depth, and how often it drew comments before. "${FITTED_HERE}" is fitted on the oldest 60% of a repository's scorable PRs. "${FITTED_ELSEWHERE}" is fitted on every scorable PR of the other repositories, which is what a repository with no review history of its own would get.`,
    "",
    `Every row below is scored on the same ${pooled.usablePrs} PRs: the newest 20% of each repository's scorable PRs, which no model here was fitted on.`,
    "",
    ...measuresTable(pooled.results),
  );
  const largest = pooled.results.find((result) => result.name === LARGEST);
  for (const name of [FITTED_HERE, FITTED_ELSEWHERE]) {
    const fitted = pooled.results.find((result) => result.name === name);
    if (!fitted || !largest) continue;
    const { mean, error, prs } = qualityDifference(fitted, largest);
    out.push("", `"${name}" against "${LARGEST}", PR by PR: ${signed(mean)} ± ${error.toFixed(2)} ranking quality over ${prs} PRs.`);
  }
  out.push(
    "",
    "## Ranking quality per repository, test PRs only",
    "",
    ...qualityByRepository(pooled, repositories),
    "",
    "## What each repository's model learned",
    "",
    "Standardised weights: how far one standard deviation of a feature moves the log-odds that a file is commented on. Positive means more likely.",
    "",
    `| Feature | ${repositories.map((r) => `${r.slug} (${r.trainPrs} PRs)`).join(" | ")} |`,
    `|---|${repositories.map(() => "---").join("|")}|`,
  );
  const names = repositories[0]?.model.names ?? [];
  const strength = (name: string) =>
    repositories.reduce((sum, r) => sum + Math.abs(r.model.weights[r.model.names.indexOf(name)] ?? 0), 0);
  for (const name of [...names].sort((a, b) => strength(b) - strength(a))) {
    const cells = repositories.map((r) => (r.model.weights[r.model.names.indexOf(name)] ?? 0).toFixed(2));
    out.push(`| ${name} | ${cells.join(" | ")} |`);
  }
  return out.join("\n");
}

export interface LoadedRepository {
  slug: string;
  config: RepoConfig;
  /** The repository's scorable PRs. */
  items: RankedPr[];
}

async function loadRepositories(configs: readonly RepoConfig[]): Promise<LoadedRepository[]> {
  const loaded: LoadedRepository[] = [];
  for (const config of configs) {
    const slug = `${config.owner}/${config.name}`;
    const items = rankedPrs(await loadPrFiles(config), config);
    if (!items.length) throw new Error(`${slug} has no PR to score. Run mine and comments for it first.`);
    loaded.push({ slug, config, items });
  }
  return loaded;
}

interface FittedSplit {
  slug: string;
  config: RepoConfig;
  trainPrs: number;
  /** The model fitted on this repository's training PRs. */
  model: LogisticModel;
  /** The held-out PRs, each carrying the fitted models' predictions for its files. */
  calibration: RankedPr[];
  test: RankedPr[];
}

/** The fitted orderings a set of repositories supports: "elsewhere" needs at least two. */
function fittedOrderings(repositories: number): Ordering[] {
  return [fittedOrdering(FITTED_HERE), ...(repositories > 1 ? [fittedOrdering(FITTED_ELSEWHERE)] : [])];
}

/**
 * Why a repository cannot have a baseline fitted, or null when it can. The
 * oldest 60% of its scorable PRs train the model, and with fewer than two
 * PRs that part is empty.
 */
function tooFewToFit({ slug, items }: LoadedRepository): string | null {
  if (splitByTime(items, (item) => item.pr.createdAt).train.length > 0) return null;
  return `${slug} has ${items.length} scorable PR${items.length === 1 ? "" : "s"}, too few to keep some for fitting and some for scoring`;
}

/** Fits both baselines for each repository and scores its held-out PRs with them. */
export function fitRepositories(loaded: readonly LoadedRepository[]): FittedSplit[] {
  const tooFew = loaded.map(tooFewToFit).filter((reason) => reason !== null);
  if (tooFew.length) throw new Error(`${tooFew.join("; ")}. Mine more of its PRs, or leave the repository out.`);
  return loaded.map(({ slug, config, items }) => {
    const split = splitByTime(items, (item) => item.pr.createdAt);
    const model = fitFileModel(split.train);
    const models: Record<string, LogisticModel> = { [FITTED_HERE]: model };
    if (loaded.length > 1) models[FITTED_ELSEWHERE] = fitFileModel(loaded.filter((other) => other.slug !== slug).flatMap((other) => other.items));
    const predict = (part: readonly RankedPr[]) => part.map((item) => withPredictions(item, models));
    return { slug, config, trainPrs: split.train.length, model, calibration: predict(split.calibration), test: predict(split.test) };
  });
}

/**
 * Two reports in one: the orderings that use no model, on every scorable PR,
 * and the fitted baseline, on the newest fifth of each repository's.
 */
export async function runOrderings(configs: readonly RepoConfig[]): Promise<string> {
  return orderingsReport(await loadRepositories(configs));
}

/** The report `runOrderings` writes, for repositories already loaded. */
export function orderingsReport(loaded: readonly LoadedRepository[]): string {
  const everyItem = loaded.flatMap(({ items }) => items);
  const simple = renderOrderings(
    { slug: "all", usablePrs: everyItem.length, results: evaluate(everyItem) },
    loaded.map(({ slug, items }) => ({ slug, usablePrs: items.length, results: evaluate(items) })),
  );
  // The orderings above need no fit, so they are still reported when a repository is too small for one.
  const tooFew = loaded.map(tooFewToFit).filter((reason) => reason !== null);
  if (tooFew.length) return `${simple}\n\n# A fitted baseline\n\nNot fitted: ${tooFew.join("; ")}.`;

  const orderings = [...ORDERINGS, ...fittedOrderings(loaded.length)];
  const splits = fitRepositories(loaded);
  const fitted: FittedRepository[] = splits.map(({ slug, trainPrs, model, test }) => ({
    slug,
    usablePrs: test.length,
    trainPrs,
    model,
    results: evaluate(test, 1, orderings),
  }));
  const everyTestItem = splits.flatMap(({ test }) => test);
  const pooled = { slug: "all", usablePrs: everyTestItem.length, results: evaluate(everyTestItem, 1, orderings) };
  return `${simple}\n\n${renderFitted(pooled, fitted)}`;
}

const VARIANT_NAMES: Record<FileVariant, string> = { "whole-pr": "whole PR", "one-file": "one file" };
const KIND_NAMES: Record<FileQuestionKind, string> = { comment: "would a reviewer comment", judgement: "needs judgement" };

/** The name of the ordering that reads files in the order of one of the decision model's answers. */
export function decisionOrderingName(variant: FileVariant, kind: FileQuestionKind): string {
  return `Snap, ${VARIANT_NAMES[variant]}: ${KIND_NAMES[kind]}`;
}

/** The ordering that reads files in the order of the mean of the decision model's two answers. */
export function averagedOrderingName(variant: FileVariant): string {
  return `Snap, ${VARIANT_NAMES[variant]}: both answers averaged`;
}

/** The ordering that averages each file's position under the two answers and under the baseline fitted on the other repositories. */
export function combinedOrderingName(variant: FileVariant): string {
  return `Snap, ${VARIANT_NAMES[variant]}: both answers with the fitted baseline`;
}

/** Each score's position in its list: 0 for the highest, 1 for the lowest. Equal scores share the middle of their positions. */
function positions(scores: readonly number[]): number[] {
  const order = scores.map((_score, index) => index).sort((a, b) => scores[b]! - scores[a]!);
  const position = new Array<number>(scores.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end < order.length && scores[order[end]!] === scores[order[start]!]) end++;
    for (let at = start; at < end; at++) position[order[at]!] = (start + end - 1) / 2 / Math.max(1, scores.length - 1);
    start = end;
  }
  return position;
}

/**
 * Combines several scorings of the same files without fitting anything: a
 * file's score is 1 minus its mean position across the lists, so the file
 * that every list puts first scores 1.
 */
export function averageRanks(lists: readonly (readonly number[])[]): number[] {
  const ranked = lists.map(positions);
  return (lists[0] ?? []).map((_score, index) => 1 - ranked.reduce((sum, list) => sum + list[index]!, 0) / ranked.length);
}

export interface DecisionUsage {
  variant: FileVariant;
  prs: number;
  requests: number;
  inputTokens: number;
  cutFiles: number;
}

const VARIANT_REQUESTS: Record<FileVariant, string> = { "whole-pr": "with the whole PR in one request", "one-file": "with one file per request" };

/** The decision model's per-file answers against the baselines, on the PRs it has answered in every variant given. */
export function renderFileDecisions(input: {
  part: "calibration" | "test";
  model: string;
  variants: readonly FileVariant[];
  pooled: RepositoryOrderings;
  repositories: readonly RepositoryOrderings[];
  /** PRs of this part that lack answers in one of the variants, and so are left out. */
  unanswered: number;
  usage: readonly DecisionUsage[];
}): string {
  const { part, model, variants, pooled, repositories, unanswered, usage } = input;
  const out: string[] = [];
  out.push(
    `# Per-file answers from ${model}`,
    "",
    `Scored on ${pooled.usablePrs} PRs: the ${part} part of each repository's scorable PRs, which no ordering here was fitted on.${unanswered ? ` ${unanswered} more PRs have no answers yet and are left out.` : ""}`,
    "",
    `Each "Snap" row reads a PR's files in the order of the model's answers, asked ${variants.map((variant) => VARIANT_REQUESTS[variant]).join(" or ")}. "${KIND_NAMES.comment}" and "${KIND_NAMES.judgement}" each use one answer. "both answers averaged" uses the mean of the two. "both answers with the fitted baseline" averages each file's position under the two answers and under "${FITTED_ELSEWHERE}", with nothing fitted to combine them.`,
    "",
    ...measuresTable(pooled.results),
  );
  const baselines = pooled.results.filter((result) => result.name === FITTED_HERE || result.name === FITTED_ELSEWHERE);
  const difference = (result: OrderingResult, baseline: OrderingResult) => {
    const { mean, error } = qualityDifference(result, baseline);
    return `${signed(mean)} ± ${error.toFixed(2)}`;
  };
  out.push(
    "",
    "## Gain over the fitted baselines",
    "",
    "The difference in ranking quality, taken PR by PR, with its standard error.",
    "",
    `| Ordering | ${baselines.map((baseline) => `Against "${baseline.name}"`).join(" | ")} |`,
    `|---|${baselines.map(() => "---").join("|")}|`,
    ...pooled.results
      .filter((candidate) => candidate.name.startsWith("Snap"))
      .map((result) => `| ${result.name} | ${baselines.map((baseline) => difference(result, baseline)).join(" | ")} |`),
    "",
    "## Ranking quality per repository",
    "",
    ...qualityByRepository(pooled, repositories),
    "",
    "## What the answers cost",
    "",
    "| Variant | PRs | Requests | Input tokens | Files cut to fit |",
    "|---|---|---|---|---|",
    ...usage.map((row) => `| ${VARIANT_NAMES[row.variant]} | ${row.prs} | ${row.requests} | ${row.inputTokens.toLocaleString("en-US")} | ${row.cutFiles} |`),
  );
  return out.join("\n");
}

export async function runFileDecisionReport(
  configs: readonly RepoConfig[],
  model: string,
  part: "calibration" | "test",
  variants: readonly FileVariant[] = FILE_VARIANTS,
): Promise<string> {
  const loaded = await loadRepositories(configs);
  // The combined ordering needs the baseline fitted on the other repositories, which one repository alone does not have.
  const combine = loaded.length > 1;
  const decisionOrderings = variants.flatMap((variant) =>
    [
      ...FILE_QUESTION_KINDS.map((kind) => decisionOrderingName(variant, kind)),
      averagedOrderingName(variant),
      ...(combine ? [combinedOrderingName(variant)] : []),
    ].map(fittedOrdering),
  );
  const orderings = [...ORDERINGS, ...fittedOrderings(loaded.length), ...decisionOrderings];
  const usage: DecisionUsage[] = variants.map((variant) => ({ variant, prs: 0, requests: 0, inputTokens: 0, cutFiles: 0 }));
  const repositories: RepositoryOrderings[] = [];
  const everyItem: RankedPr[] = [];
  let unanswered = 0;

  for (const fitted of fitRepositories(loaded)) {
    const items = fitted[part];
    const numbers = items.map((item) => item.pr.number);
    const decisions = await Promise.all(variants.map((variant) => loadFileDecisions(fitted.config, model, variant, numbers)));
    const answered: RankedPr[] = [];
    for (const item of items) {
      const stored = decisions.map((byNumber) => byNumber.get(item.pr.number));
      if (stored.some((decision) => !decision)) {
        unanswered++;
        continue;
      }
      const predictions: Record<string, number[]> = {};
      stored.forEach((decision, variantIndex) => {
        if (!decision) return;
        if (decision.files.length !== item.pr.files.length) {
          throw new Error(`${fitted.slug} PR ${item.pr.number}: the answers cover ${decision.files.length} files but the diff has ${item.pr.files.length}.`);
        }
        const row = usage[variantIndex]!;
        row.prs++;
        row.requests += decision.requests;
        row.inputTokens += decision.inputTokens;
        row.cutFiles += decision.cut.length;
        for (const kind of FILE_QUESTION_KINDS) predictions[decisionOrderingName(decision.variant, kind)] = fileScores(decision, kind);
        predictions[averagedOrderingName(decision.variant)] = averagedFileScores(decision);
        const elsewhere = item.context.predictions?.[FITTED_ELSEWHERE];
        if (combine && elsewhere) {
          predictions[combinedOrderingName(decision.variant)] = averageRanks([elsewhere, ...FILE_QUESTION_KINDS.map((kind) => fileScores(decision, kind))]);
        }
      });
      answered.push({ pr: item.pr, context: { ...item.context, predictions: { ...item.context.predictions, ...predictions } } });
    }
    if (!answered.length) continue;
    repositories.push({ slug: fitted.slug, usablePrs: answered.length, results: evaluate(answered, 1, orderings) });
    everyItem.push(...answered);
  }
  if (!everyItem.length) throw new Error(`No PR in the ${part} part has answers for ${variants.join(" and ")}. Run decide-files first.`);
  return renderFileDecisions({
    part,
    model,
    variants,
    pooled: { slug: "all", usablePrs: everyItem.length, results: evaluate(everyItem, 1, orderings) },
    repositories,
    unanswered,
    usage,
  });
}
