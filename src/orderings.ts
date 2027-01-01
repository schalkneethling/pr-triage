import { isUsable, type ChangedFile, type PrFiles } from "./commented-files.ts";
import { auroc, seededRandom } from "./metrics.ts";
import { filePriority } from "./questions.ts";
import type { PathConfig } from "./repo-config.ts";
import { FILE_KINDS, fileKind, type FileKind } from "./screen.ts";

/**
 * Per-file flags tell a reviewer which files to read first. This measures how
 * well an ordering of a PR's files does that, against the files reviewers
 * commented on, for orderings that need no model. They set the bar a model's
 * per-file answers have to beat.
 */

/** What an ordering may read about a PR: its files, the path config, and review history before the PR opened. */
export interface OrderingContext {
  config: PathConfig;
  /** One past-comment rate per file, in the order of `pr.files`. */
  historyRates: readonly number[];
  /** A fitted model's score per file, by model name. See file-model.ts. */
  predictions?: Readonly<Record<string, readonly number[]>>;
}

export interface Ordering {
  name: string;
  /**
   * Sort keys for one file, lowest first, compared left to right. Files with
   * equal keys stay in diff order.
   */
  keys(file: ChangedFile, index: number, context: OrderingContext): number[];
}

/** Changed lines, the cost of reading a file. A binary or renamed-only file still costs one. */
export const readingCost = (file: ChangedFile): number => Math.max(1, file.additions + file.deletions);

export const ORDERINGS: readonly Ordering[] = [
  { name: "Diff order", keys: () => [] },
  { name: "Largest change first", keys: (file) => [-readingCost(file)] },
  { name: "Code, then tests, then docs", keys: (file, _index, { config }) => [filePriority(file.path, config)] },
  {
    name: "Code, then tests, then docs; largest first",
    keys: (file, _index, { config }) => [filePriority(file.path, config), -readingCost(file)],
  },
  { name: "Most commented in the past first", keys: (_file, index, { historyRates }) => [-historyRates[index]!] },
];

/** File indexes in reading order. */
export function readingOrder(pr: PrFiles, ordering: Ordering, context: OrderingContext): number[] {
  const keys = pr.files.map((file, index) => ordering.keys(file, index, context));
  return pr.files
    .map((_file, index) => index)
    .sort((a, b) => {
      for (let k = 0; k < keys[a]!.length; k++) {
        const difference = keys[a]![k]! - keys[b]![k]!;
        if (difference) return difference;
      }
      return a - b;
    });
}

/** The best any ordering can do: commented files first, cheapest first. */
export function perfectOrder(pr: PrFiles): number[] {
  return readingOrder(pr, { name: "Perfect", keys: (file) => [file.commented ? 0 : 1, readingCost(file)] }, { config: NO_PATHS, historyRates: [] });
}

const NO_PATHS: PathConfig = { criticalPaths: [], sharedDirs: [], testPaths: [], docsPaths: [], protectedPaths: [] };

export function shuffledOrder(pr: PrFiles, random: () => number): number[] {
  const order = pr.files.map((_file, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/**
 * Flags mark a set of files, not an order, so an ordering is also scored as
 * the flag set "the first third of the PR's files", rounded up.
 */
export const FLAGGED_SHARE = 1 / 3;

/** A commented file and how much of the PR has been read once the reader finishes it. */
export interface ReachedFile {
  path: string;
  /** It is in the first FLAGGED_SHARE of the PR's files. */
  flagged: boolean;
  /** Share of the PR's files read, this one included. */
  filesRead: number;
  /** Share of the PR's changed lines read, this one included. */
  linesRead: number;
}

export interface PrScore {
  /**
   * The chance that a commented file is read before an uncommented one, both
   * picked at random from this PR. NaN when every file is commented.
   */
  rankingQuality: number;
  firstFileCommented: boolean;
  /** Share of the PR's changed lines that the first FLAGGED_SHARE of its files hold. */
  flaggedLines: number;
  reached: ReachedFile[];
}

export function scoreOrder(pr: PrFiles, order: readonly number[]): PrScore {
  const totalCost = pr.files.reduce((sum, file) => sum + readingCost(file), 0);
  const flaggedFiles = Math.ceil(order.length * FLAGGED_SHARE);
  const reached: ReachedFile[] = [];
  let cost = 0;
  let flaggedCost = 0;
  order.forEach((fileIndex, position) => {
    const file = pr.files[fileIndex]!;
    cost += readingCost(file);
    const flagged = position < flaggedFiles;
    if (flagged) flaggedCost = cost;
    if (file.commented) {
      reached.push({ path: file.path, flagged, filesRead: (position + 1) / order.length, linesRead: cost / totalCost });
    }
  });
  return {
    rankingQuality: auroc(
      order.map((_fileIndex, position) => -position),
      order.map((fileIndex) => (pr.files[fileIndex]!.commented ? 1 : 0)),
    ),
    firstFileCommented: pr.files[order[0]!]!.commented,
    flaggedLines: flaggedCost / totalCost,
    reached,
  };
}

/** The coverage this report quotes: nine in ten commented files. */
export const COVERAGE = 0.9;

export interface OrderingSummary {
  /** Mean over PRs of `PrScore.rankingQuality`; 0.5 is chance, 1 is perfect. */
  rankingQuality: number;
  /** Standard error of that mean. */
  rankingQualityError: number;
  /** Share of PRs whose first file is a commented one. */
  firstFileCommented: number;
  /** Share of commented files that are in the first FLAGGED_SHARE of their PR's files. */
  flaggedRecall: number;
  /** Share of a PR's changed lines those flagged files hold, averaged over PRs. */
  flaggedLines: number;
  /** Share of each PR's changed lines to read so that COVERAGE of all commented files are reached. */
  linesForCoverage: number;
  /** The same, as a share of each PR's files. */
  filesForCoverage: number;
  /** `flaggedRecall` for the commented files of one type, with how many there are. */
  byKind: Record<FileKind, { files: number; flaggedRecall: number }>;
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The smallest value that at least `share` of the values do not exceed. */
export function quantile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? Number.NaN;
}

const flaggedRecall = (reached: readonly ReachedFile[]): number =>
  reached.length ? reached.filter((file) => file.flagged).length / reached.length : Number.NaN;

/**
 * Summarise one ordering. `runs` holds one score per PR for each run; an
 * ordering without chance has one run, the random ordering has many, and
 * their results are averaged.
 */
export function summarise(runs: readonly (readonly PrScore[])[]): OrderingSummary {
  const prCount = runs[0]!.length;
  const perPrQuality: number[] = [];
  for (let i = 0; i < prCount; i++) {
    const finite = runs.map((run) => run[i]!.rankingQuality).filter(Number.isFinite);
    if (finite.length) perPrQuality.push(mean(finite));
  }
  const quality = mean(perPrQuality);
  const variance = perPrQuality.reduce((sum, value) => sum + (value - quality) ** 2, 0) / Math.max(1, perPrQuality.length - 1);
  const scores = runs.flat();
  const reached = scores.flatMap((score) => score.reached);
  const byKind = Object.fromEntries(
    FILE_KINDS.map((kind) => {
      const ofKind = reached.filter((file) => fileKind(file.path) === kind);
      return [kind, { files: ofKind.length / runs.length, flaggedRecall: flaggedRecall(ofKind) }];
    }),
  ) as OrderingSummary["byKind"];
  return {
    rankingQuality: quality,
    rankingQualityError: Math.sqrt(variance / perPrQuality.length),
    firstFileCommented: scores.filter((score) => score.firstFileCommented).length / scores.length,
    flaggedRecall: flaggedRecall(reached),
    flaggedLines: mean(scores.map((score) => score.flaggedLines)),
    linesForCoverage: quantile(reached.map((file) => file.linesRead), COVERAGE),
    filesForCoverage: quantile(reached.map((file) => file.filesRead), COVERAGE),
    byKind,
  };
}

/** How strongly a file's own history outweighs its folder's, and a folder's the repository's. */
const HISTORY_PRIOR = 5;

interface Tally {
  touched: number;
  commented: number;
}

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Something that happened to a file in an earlier PR: the PR merged, or a thread started on the file after that. */
interface HistoryEvent {
  at: string;
  file: ChangedFile;
  touched: 0 | 1;
  commented: 0 | 1;
}

/**
 * For each PR, the rate at which each of its files drew a reviewer thread in
 * PRs that merged before this one opened. Only threads that had started by
 * then count, so nothing from the future leaks in: a thread can start after
 * its PR merged. A file with little history leans on its folder's rate, and a
 * folder with little history on the repository's.
 */
export function commentHistoryRates(prs: readonly PrFiles[]): Map<number, number[]> {
  const byPath = new Map<string, Tally>();
  const byFolder = new Map<string, Tally>();
  const overall: Tally = { touched: 0, commented: 0 };
  const count = (tally: Tally, event: HistoryEvent) => {
    tally.touched += event.touched;
    tally.commented += event.commented;
  };
  const tallyIn = (map: Map<string, Tally>, key: string): Tally => {
    let tally = map.get(key);
    if (!tally) map.set(key, (tally = { touched: 0, commented: 0 }));
    return tally;
  };
  const smoothed = (tally: Tally | undefined, fallback: number) =>
    ((tally?.commented ?? 0) + HISTORY_PRIOR * fallback) / ((tally?.touched ?? 0) + HISTORY_PRIOR);

  // A file counts as touched when its PR merges. It counts as commented then too, unless its thread started later.
  const events = prs
    .flatMap((pr) =>
      pr.files.flatMap((file): HistoryEvent[] => {
        const late = file.commentedAt !== null && file.commentedAt > pr.mergedAt;
        return [
          { at: pr.mergedAt, file, touched: 1, commented: file.commented && !late ? 1 : 0 },
          ...(late ? [{ at: file.commentedAt!, file, touched: 0 as const, commented: 1 as const }] : []),
        ];
      }),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
  const opened = [...prs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const rates = new Map<number, number[]>();
  let next = 0;
  for (const pr of opened) {
    for (; next < events.length && events[next]!.at < pr.createdAt; next++) {
      const event = events[next]!;
      count(tallyIn(byPath, event.file.path), event);
      count(tallyIn(byFolder, folderOf(event.file.path)), event);
      count(overall, event);
    }
    const repositoryRate = overall.touched ? overall.commented / overall.touched : 0;
    rates.set(
      pr.number,
      pr.files.map((file) => {
        const own = byPath.get(file.path) ?? (file.previousPath !== null ? byPath.get(file.previousPath) : undefined);
        return smoothed(own, smoothed(byFolder.get(folderOf(file.path)), repositoryRate));
      }),
    );
  }
  return rates;
}

/** A usable PR with what the orderings may read about it. */
export interface RankedPr {
  pr: PrFiles;
  context: OrderingContext;
}

/** The usable PRs of one repository, each with the review history that preceded it. */
export function rankedPrs(prs: readonly PrFiles[], config: PathConfig): RankedPr[] {
  const history = commentHistoryRates(prs);
  return prs.filter(isUsable).map((pr) => ({ pr, context: { config, historyRates: history.get(pr.number)! } }));
}

const RANDOM_RUNS = 200;
export const RANDOM = "Random (what chance gives)";
export const PERFECT = "Perfect (the most any ordering can reach)";

export interface OrderingResult {
  name: string;
  summary: OrderingSummary;
  /** Ranking quality of each PR, in the order of the PRs given; NaN where it has none. Empty for the random ordering. */
  qualityByPr: number[];
}

/** Every ordering scored on the same PRs, between the random and perfect bounds. */
export function evaluate(items: readonly RankedPr[], seed = 1, orderings: readonly Ordering[] = ORDERINGS): OrderingResult[] {
  const single = (name: string, scores: PrScore[]): OrderingResult => ({
    name,
    summary: summarise([scores]),
    qualityByPr: scores.map((score) => score.rankingQuality),
  });
  const random = seededRandom(seed);
  const randomRuns = Array.from({ length: RANDOM_RUNS }, () => items.map(({ pr }) => scoreOrder(pr, shuffledOrder(pr, random))));
  return [
    { name: RANDOM, summary: summarise(randomRuns), qualityByPr: [] },
    ...orderings.map((ordering) =>
      single(
        ordering.name,
        items.map(({ pr, context }) => scoreOrder(pr, readingOrder(pr, ordering, context))),
      ),
    ),
    single(
      PERFECT,
      items.map(({ pr }) => scoreOrder(pr, perfectOrder(pr))),
    ),
  ];
}

export const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : "n/a");

export interface RepositoryOrderings {
  slug: string;
  usablePrs: number;
  results: OrderingResult[];
}

/** One row per ordering with every measure. */
export function measuresTable(results: readonly OrderingResult[]): string[] {
  return [
    `| Ordering | Ranking quality | First file commented | Found in the first third | Lines in that third | Lines for ${pct(COVERAGE)} | Files for ${pct(COVERAGE)} |`,
    "|---|---|---|---|---|---|---|",
    ...results.map(
      ({ name, summary: s }) =>
        `| ${name} | ${s.rankingQuality.toFixed(2)} ± ${s.rankingQualityError.toFixed(2)} | ${pct(s.firstFileCommented)} | ${pct(s.flaggedRecall)} | ${pct(s.flaggedLines)} | ${pct(s.linesForCoverage)} | ${pct(s.filesForCoverage)} |`,
    ),
  ];
}

/** Ranking quality with one row per ordering and one column per repository. */
export function qualityByRepository(pooled: RepositoryOrderings, repositories: readonly RepositoryOrderings[]): string[] {
  return [
    `| Ordering | ${repositories.map((r) => `${r.slug} (${r.usablePrs})`).join(" | ")} |`,
    `|---|${repositories.map(() => "---").join("|")}|`,
    ...pooled.results.map(({ name }) => {
      const cells = repositories.map((r) => r.results.find((result) => result.name === name)?.summary.rankingQuality.toFixed(2) ?? "n/a");
      return `| ${name} | ${cells.join(" | ")} |`;
    }),
  ];
}

/** Three Markdown tables: the orderings over all PRs, per repository, and per type of commented file. */
export function renderOrderings(pooled: RepositoryOrderings, repositories: readonly RepositoryOrderings[]): string {
  const out: string[] = [];
  out.push(
    "# File orderings that use no model",
    "",
    `Scored on ${pooled.usablePrs} PRs from ${repositories.length} repositories. Each PR changes five or more files and has at least one file where a person other than the author started a review thread. An ordering is good when it puts those files first.`,
    "",
    "- **Ranking quality** is the chance that a commented file comes before an uncommented one from the same PR, averaged over PRs. Chance gives 0.50.",
    "- **First file commented** is the share of PRs where the first file in the ordering is one a reviewer commented on.",
    "- **Found in the first third** treats the first third of each PR's files, rounded up, as the flagged ones: it is the share of commented files among them. **Lines in that third** is the share of the PR's changed lines a reviewer reads to cover them.",
    `- **Lines** and **files for ${pct(COVERAGE)}** are how much of each PR to read, in that order, to reach ${pct(COVERAGE)} of all commented files.`,
    "",
    ...measuresTable(pooled.results),
    "",
    "## Ranking quality per repository",
    "",
    ...qualityByRepository(pooled, repositories),
  );

  const kinds = FILE_KINDS.filter((kind) => pooled.results[0]!.summary.byKind[kind].files > 0);
  out.push(
    "",
    "## Found in the first third, by type of commented file",
    "",
    `| Ordering | ${kinds.map((kind) => `${kind} (${Math.round(pooled.results[0]!.summary.byKind[kind].files)})`).join(" | ")} |`,
    `|---|${kinds.map(() => "---").join("|")}|`,
  );
  for (const { name, summary } of pooled.results) {
    out.push(`| ${name} | ${kinds.map((kind) => pct(summary.byKind[kind].flaggedRecall)).join(" | ")} |`);
  }
  return out.join("\n");
}
