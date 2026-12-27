import type { PrFiles } from "./commented-files.ts";
import { fitLogistic, predictLogistic, type LogisticModel } from "./logistic.ts";
import { readingCost, type Ordering, type OrderingContext, type RankedPr } from "./orderings.ts";
import { filePriority } from "./questions.ts";
import { FILE_KINDS, fileKind } from "./screen.ts";

/**
 * A fitted baseline for "which files will a reviewer comment on": a logistic
 * regression over facts about each file that code can compute when the PR
 * opens. It combines the signals the simple orderings use one at a time, so
 * it is the bar a decision model's per-file answers have to beat.
 */

// The numbers filePriority gives each group of paths.
const CRITICAL = 0;
const TESTS = 3;
const DOCS = 4;
const LOCKFILE = 5;

/** One feature row per file, in the order of `pr.files`. */
export function fileFeatures(pr: PrFiles, context: OrderingContext): Record<string, number>[] {
  const costs = pr.files.map(readingCost);
  const total = costs.reduce((sum, cost) => sum + cost, 0);
  const bySize = costs.map((_cost, index) => index).sort((a, b) => costs[b]! - costs[a]! || a - b);
  const sizeRank = new Array<number>(pr.files.length);
  bySize.forEach((fileIndex, position) => (sizeRank[fileIndex] = pr.files.length > 1 ? position / (pr.files.length - 1) : 0));

  return pr.files.map((file, index) => {
    const changed = file.additions + file.deletions;
    const group = filePriority(file.path, context.config);
    const kind = fileKind(file.path);
    const row: Record<string, number> = {
      log_lines: Math.log1p(changed),
      share_of_pr_lines: costs[index]! / total,
      // 0 for the PR's largest file, 1 for its smallest.
      size_rank: sizeRank[index]!,
      added_share: changed ? file.additions / changed : 0,
      status_added: Number(file.status === "added"),
      status_deleted: Number(file.status === "deleted"),
      status_renamed: Number(file.status === "renamed"),
      path_depth: file.path.split("/").length - 1,
      group_critical: Number(group === CRITICAL),
      group_tests: Number(group === TESTS),
      group_docs: Number(group === DOCS),
      group_lockfile: Number(group === LOCKFILE),
      past_comment_rate: context.historyRates[index]!,
    };
    // "other" is the kind every flag is measured against.
    for (const candidate of FILE_KINDS) if (candidate !== "other") row[`kind_${candidate}`] = Number(kind === candidate);
    return row;
  });
}

/** Fit on every file of the given PRs: 1 when a reviewer commented on the file, else 0. */
export function fitFileModel(items: readonly RankedPr[]): LogisticModel {
  const rows = items.flatMap(({ pr, context }) => fileFeatures(pr, context));
  const labels = items.flatMap(({ pr }) => pr.files.map((file) => Number(file.commented)));
  return fitLogistic(rows, labels);
}

/** The same PR with each model's probability for each of its files added to the context. */
export function withPredictions(item: RankedPr, models: Readonly<Record<string, LogisticModel>>): RankedPr {
  const rows = fileFeatures(item.pr, item.context);
  const predictions = Object.fromEntries(
    Object.entries(models).map(([name, model]) => [name, rows.map((row) => predictLogistic(model, row))]),
  );
  return { pr: item.pr, context: { ...item.context, predictions: { ...item.context.predictions, ...predictions } } };
}

/** Reads the files a fitted model scores highest first. The PR must carry that model's predictions. */
export function fittedOrdering(name: string): Ordering {
  return {
    name,
    keys: (_file, index, { predictions }) => {
      const scores = predictions?.[name];
      if (!scores) throw new Error(`No predictions from "${name}" for this PR.`);
      return [-scores[index]!];
    },
  };
}
