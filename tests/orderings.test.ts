import { describe, expect, it } from "vitest";
import type { ChangedFile, PrFiles } from "../src/commented-files.ts";
import {
  commentHistoryRates,
  evaluate,
  ORDERINGS,
  PERFECT,
  perfectOrder,
  quantile,
  RANDOM,
  rankedPrs,
  readingOrder,
  renderOrderings,
  scoreOrder,
  summarise,
  type OrderingContext,
} from "../src/orderings.ts";
import { DEFAULT_PATHS } from "../src/repo-config.ts";

/** A commented file's thread started long before any PR here opened, unless `commentedAt` says otherwise. */
function file(path: string, lines: number, commented = false, commentedAt = "2000-01-01T00:00:00Z"): ChangedFile {
  return { path, previousPath: null, status: "modified", additions: lines, deletions: 0, commented, commentedAt: commented ? commentedAt : null };
}

function pr(files: ChangedFile[], overrides: Partial<PrFiles> = {}): PrFiles {
  return { number: 1, createdAt: "2024-03-01T00:00:00Z", mergedAt: "2024-03-05T00:00:00Z", files, ...overrides };
}

const ordering = (name: string) => ORDERINGS.find((candidate) => candidate.name === name)!;
const context = (historyRates: number[] = []): OrderingContext => ({ config: DEFAULT_PATHS, historyRates });

// Six files, 100 changed lines in all; reviewers commented on b.ts and e.css.
const SIX = pr([
  file("src/a.ts", 10),
  file("src/b.ts", 40, true),
  file("docs/c.md", 5),
  file("tests/d.test.ts", 20),
  file("src/e.css", 5, true),
  file("other/f.ts", 20),
]);

describe("readingOrder", () => {
  it("keeps diff order when nothing separates the files", () => {
    expect(readingOrder(SIX, ordering("Diff order"), context())).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("puts the largest change first and breaks ties in diff order", () => {
    expect(readingOrder(SIX, ordering("Largest change first"), context())).toEqual([1, 3, 5, 0, 2, 4]);
  });

  it("reads code before tests and tests before docs", () => {
    expect(readingOrder(SIX, ordering("Code, then tests, then docs"), context())).toEqual([0, 1, 4, 5, 3, 2]);
    expect(readingOrder(SIX, ordering("Code, then tests, then docs; largest first"), context())).toEqual([1, 0, 4, 5, 3, 2]);
  });

  it("reads the files with the highest past comment rate first", () => {
    const rates = [0.1, 0.1, 0.9, 0, 0.5, 0];
    expect(readingOrder(SIX, ordering("Most commented in the past first"), context(rates))).toEqual([2, 4, 0, 1, 3, 5]);
  });
});

describe("scoreOrder", () => {
  it("scores diff order on the six-file PR", () => {
    const score = scoreOrder(SIX, [0, 1, 2, 3, 4, 5]);
    // b.ts beats 3 of 4 uncommented files, e.css beats 1 of 4: 4 of 8 pairs.
    expect(score.rankingQuality).toBeCloseTo(0.5);
    expect(score.firstFileCommented).toBe(false);
    // The first third is two files, a.ts and b.ts: 50 of 100 lines.
    expect(score.flaggedLines).toBeCloseTo(0.5);
    expect(score.reached).toEqual([
      { path: "src/b.ts", flagged: true, filesRead: 2 / 6, linesRead: 0.5 },
      { path: "src/e.css", flagged: false, filesRead: 5 / 6, linesRead: 0.8 },
    ]);
  });

  it("gives the perfect order full marks", () => {
    const order = perfectOrder(SIX);
    expect(order.slice(0, 2)).toEqual([4, 1]);
    const score = scoreOrder(SIX, order);
    expect(score.rankingQuality).toBe(1);
    expect(score.firstFileCommented).toBe(true);
    expect(score.flaggedLines).toBeCloseTo(0.45);
    expect(score.reached.every((reached) => reached.flagged)).toBe(true);
  });

  it("has no ranking quality when every file is commented", () => {
    const all = pr([file("a.ts", 1, true), file("b.ts", 1, true)]);
    expect(scoreOrder(all, [0, 1]).rankingQuality).toBeNaN();
  });

  it("counts a file without changed lines as one line", () => {
    const renamed = pr([file("a.png", 0, true), file("b.ts", 3)]);
    expect(scoreOrder(renamed, [0, 1]).reached[0]?.linesRead).toBeCloseTo(0.25);
  });
});

describe("quantile", () => {
  it("is the smallest value that the share of values do not exceed", () => {
    expect(quantile([0.4, 0.1, 0.3, 0.2], 0.5)).toBe(0.2);
    expect(quantile([0.4, 0.1, 0.3, 0.2], 0.9)).toBe(0.4);
    expect(quantile([], 0.9)).toBeNaN();
  });
});

describe("summarise", () => {
  it("pools commented files and averages over PRs", () => {
    const diffOrder = scoreOrder(SIX, [0, 1, 2, 3, 4, 5]);
    const perfect = scoreOrder(SIX, perfectOrder(SIX));
    const summary = summarise([[diffOrder, perfect]]);
    expect(summary.rankingQuality).toBeCloseTo(0.75);
    expect(summary.firstFileCommented).toBe(0.5);
    expect(summary.flaggedRecall).toBe(0.75);
    expect(summary.flaggedLines).toBeCloseTo(0.475);
    expect(summary.linesForCoverage).toBe(0.8);
    expect(summary.byKind.styles).toEqual({ files: 2, flaggedRecall: 0.5 });
    expect(summary.byKind.typescript).toEqual({ files: 2, flaggedRecall: 1 });
  });

  it("averages runs of the same PRs and leaves out PRs with no ranking quality", () => {
    const all = pr([file("a.ts", 1, true), file("b.ts", 1, true)]);
    const runs = [
      [scoreOrder(SIX, [0, 1, 2, 3, 4, 5]), scoreOrder(all, [0, 1])],
      [scoreOrder(SIX, perfectOrder(SIX)), scoreOrder(all, [1, 0])],
    ];
    const summary = summarise(runs);
    expect(summary.rankingQuality).toBeCloseTo(0.75);
    expect(summary.byKind.typescript.files).toBe(3);
  });
});

describe("commentHistoryRates", () => {
  const earlier = pr([file("src/hot.ts", 5, true), file("src/cold.ts", 5), file("lib/x.ts", 5)], {
    number: 1,
    createdAt: "2024-01-01T00:00:00Z",
    mergedAt: "2024-01-05T00:00:00Z",
  });
  const overlapping = pr([file("src/cold.ts", 5, true)], {
    number: 2,
    createdAt: "2024-01-02T00:00:00Z",
    mergedAt: "2024-02-01T00:00:00Z",
  });
  const later = pr([file("src/hot.ts", 1), file("src/cold.ts", 1), file("src/new.ts", 1), file("elsewhere/y.ts", 1)], {
    number: 3,
    createdAt: "2024-01-10T00:00:00Z",
    mergedAt: "2024-01-12T00:00:00Z",
  });
  const rates = commentHistoryRates([later, overlapping, earlier]);

  it("gives a PR with no history equal rates", () => {
    expect(rates.get(1)).toEqual([0, 0, 0]);
  });

  it("uses only PRs merged before the PR opened", () => {
    // PR 2 merged after PR 3 opened, so src/cold.ts has drawn no comment yet.
    const [hot, cold, fresh, elsewhere] = rates.get(3)!;
    expect(hot).toBeGreaterThan(cold!);
    // A file never seen leans on its folder: src/ has one commented file in two.
    expect(fresh).toBeGreaterThan(elsewhere!);
    expect(fresh).toBeGreaterThan(cold!);
  });

  it("leaves out a thread that started after the PR opened, even on a PR merged before it", () => {
    const sameFiles = () => [file("src/hot.ts", 1), file("src/cold.ts", 1)];
    const merged = pr([file("src/hot.ts", 5, true, "2024-01-20T00:00:00Z"), file("src/cold.ts", 5)], {
      number: 1,
      createdAt: "2024-01-01T00:00:00Z",
      mergedAt: "2024-01-05T00:00:00Z",
    });
    const beforeThread = pr(sameFiles(), { number: 2, createdAt: "2024-01-10T00:00:00Z", mergedAt: "2024-01-12T00:00:00Z" });
    const afterThread = pr(sameFiles(), { number: 3, createdAt: "2024-01-25T00:00:00Z", mergedAt: "2024-01-26T00:00:00Z" });
    const late = commentHistoryRates([merged, beforeThread, afterThread]);

    const [hotBefore, coldBefore] = late.get(2)!;
    expect(hotBefore).toBe(coldBefore);
    const [hotAfter, coldAfter] = late.get(3)!;
    expect(hotAfter).toBeGreaterThan(coldAfter!);
  });
});

describe("evaluate", () => {
  const prs = Array.from({ length: 12 }, (_unused, n) =>
    pr(
      Array.from({ length: 6 }, (_alsoUnused, i) => file(`src/${n}/${i}.ts`, i === 3 ? 50 : 5, i === 3)),
      { number: n + 1 },
    ),
  );
  const results = evaluate(rankedPrs(prs, DEFAULT_PATHS));
  const quality = (name: string) => results.find((result) => result.name === name)!.summary.rankingQuality;

  it("brackets the orderings between chance and perfect", () => {
    expect(results.map((result) => result.name)).toEqual([RANDOM, ...ORDERINGS.map((o) => o.name), PERFECT]);
    expect(quality(RANDOM)).toBeGreaterThan(0.4);
    expect(quality(RANDOM)).toBeLessThan(0.6);
    expect(quality(PERFECT)).toBe(1);
    expect(quality("Largest change first")).toBe(1);
    expect(quality("Diff order")).toBeCloseTo(0.4);
  });

  it("gives the same random result for the same seed", () => {
    expect(evaluate(rankedPrs(prs, DEFAULT_PATHS))).toEqual(results);
  });

  it("renders the three tables", () => {
    const repository = { slug: "o/r", usablePrs: 12, results };
    const text = renderOrderings({ ...repository, slug: "all" }, [repository]);
    expect(text).toContain("Scored on 12 PRs from 1 repositories.");
    expect(text).toContain("| Largest change first | 1.00 ± 0.00 | 100% | 100% |");
    expect(text).toContain("| Ordering | o/r (12) |");
    expect(text).toContain("| Ordering | typescript (12) |");
  });
});
