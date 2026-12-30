import { describe, expect, it } from "vitest";
import type { ChangedFile, PrFiles } from "../src/commented-files.ts";
import { fittedOrdering } from "../src/file-model.ts";
import {
  averagedOrderingName,
  averageRanks,
  combinedOrderingName,
  decisionOrderingName,
  FITTED_ELSEWHERE,
  FITTED_HERE,
  fitRepositories,
  orderingsReport,
  renderFileDecisions,
} from "../src/file-report.ts";
import { evaluate, ORDERINGS, rankedPrs, type RankedPr } from "../src/orderings.ts";
import { DEFAULT_PATHS, type RepoConfig } from "../src/repo-config.ts";

const file = (path: string, commented: boolean): ChangedFile => ({
  path,
  previousPath: null,
  status: "modified",
  additions: 10,
  deletions: 0,
  commented,
  commentedAt: commented ? "2000-01-01T00:00:00Z" : null,
});

describe("averageRanks", () => {
  it("scores each file by its mean position across the lists, 1 for first and 0 for last", () => {
    // Positions in the first list: 0, 1, 0.5. In the second: 0.5, 1, 0.
    expect(averageRanks([[0.9, 0.1, 0.5], [0.2, 0.1, 0.9]])).toEqual([0.75, 0, 0.75]);
  });

  it("gives tied files the same position", () => {
    expect(averageRanks([[1, 1, 0]])).toEqual([0.75, 0.75, 0]);
  });

  it("scores the only file of a list 1", () => {
    expect(averageRanks([[5], [2]])).toEqual([1]);
  });
});

describe("renderFileDecisions", () => {
  const pr = (number: number): PrFiles => ({
    number,
    createdAt: `2024-03-0${number}T00:00:00Z`,
    mergedAt: `2024-03-0${number}T12:00:00Z`,
    files: [file("a.ts", false), file("b.ts", true), file("c.ts", false), file("d.ts", false), file("e.ts", false)],
  });
  const names = [
    FITTED_HERE,
    FITTED_ELSEWHERE,
    decisionOrderingName("whole-pr", "comment"),
    decisionOrderingName("whole-pr", "judgement"),
    averagedOrderingName("whole-pr"),
    combinedOrderingName("whole-pr"),
  ];
  // The baselines put the commented file last; every Snap ordering puts it first.
  const baseline = [0.9, 0.1, 0.8, 0.7, 0.6];
  const snap = [0.1, 0.9, 0.2, 0.3, 0.4];
  const items: RankedPr[] = [1, 2].map((number) => ({
    pr: pr(number),
    context: {
      config: DEFAULT_PATHS,
      historyRates: [0, 0, 0, 0, 0],
      predictions: Object.fromEntries(names.map((name, index) => [name, index < 2 ? baseline : snap])),
    },
  }));
  const results = evaluate(items, 1, [...ORDERINGS, ...names.map(fittedOrdering)]);
  const pooled = { slug: "all", usablePrs: 2, results };
  const text = renderFileDecisions({
    part: "test",
    model: "subq-snap-1.3",
    variants: ["whole-pr"],
    pooled,
    repositories: [{ slug: "o/r", usablePrs: 2, results }],
    unanswered: 1,
    usage: [{ variant: "whole-pr", prs: 2, requests: 2, inputTokens: 12_345, cutFiles: 0 }],
  });

  it("says which PRs and variants it scores", () => {
    expect(text).toContain("Scored on 2 PRs: the test part");
    expect(text).toContain("1 more PRs have no answers yet and are left out.");
    expect(text).toContain("with the whole PR in one request.");
    expect(text).not.toContain("one file per request");
  });

  it("compares every Snap ordering with both fitted baselines, PR by PR", () => {
    for (const name of names.slice(2)) {
      expect(text).toContain(`| ${name} | +1.00 ± 0.00 | +1.00 ± 0.00 |`);
    }
    expect(text).toContain(`| Ordering | Against "${FITTED_HERE}" | Against "${FITTED_ELSEWHERE}" |`);
  });

  it("reports what the answers cost", () => {
    expect(text).toContain("| whole PR | 2 | 2 | 12,345 | 0 |");
  });
});

describe("a repository too small to fit a baseline", () => {
  const only: PrFiles = {
    number: 1,
    createdAt: "2024-03-01T00:00:00Z",
    mergedAt: "2024-03-02T00:00:00Z",
    files: [file("a.ts", true), file("b.ts", false), file("c.ts", false), file("d.ts", false), file("e.ts", false)],
  };
  const config = { ...DEFAULT_PATHS, owner: "o", name: "tiny" } as RepoConfig;
  const loaded = [{ slug: "o/tiny", config, items: rankedPrs([only], DEFAULT_PATHS) }];

  it("says which repository it is, instead of failing inside the fit", () => {
    expect(() => fitRepositories(loaded)).toThrow(/o\/tiny has 1 scorable PR/);
  });

  it("still reports the orderings that need no fit, and says why the baseline is missing", () => {
    const text = orderingsReport(loaded);
    expect(text).toContain("| Largest change first |");
    expect(text).toContain("# A fitted baseline");
    expect(text).toContain("Not fitted: o/tiny has 1 scorable PR");
  });
});

describe("a repository whose training PRs drew a comment on every file", () => {
  const paths = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"];
  // The older PR is the only one fitted on, so the fit sees no file without a comment.
  const older: PrFiles = {
    number: 1,
    createdAt: "2024-03-01T00:00:00Z",
    mergedAt: "2024-03-02T00:00:00Z",
    files: paths.map((path) => file(path, true)),
  };
  const newer: PrFiles = {
    number: 2,
    createdAt: "2024-03-03T00:00:00Z",
    mergedAt: "2024-03-04T00:00:00Z",
    files: paths.map((path, index) => file(path, index === 0)),
  };
  const config = { ...DEFAULT_PATHS, owner: "o", name: "all-commented" } as RepoConfig;
  const loaded = [{ slug: "o/all-commented", config, items: rankedPrs([older, newer], DEFAULT_PATHS) }];

  it("fits a baseline that expects a comment on every file", () => {
    const [split] = fitRepositories(loaded);
    const scores = split!.test[0]!.context.predictions![FITTED_HERE]!;
    expect(scores).toHaveLength(5);
    for (const score of scores) expect(score).toBeGreaterThan(0.99);
  });

  it("reports the simple orderings and the fitted baseline", () => {
    const text = orderingsReport(loaded);
    expect(text).toContain("| Largest change first |");
    expect(text).toContain(`| ${FITTED_HERE} |`);
    expect(text).not.toContain("Not fitted");
  });
});
