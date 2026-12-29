import { describe, expect, it } from "vitest";
import type { ChangedFile, PrFiles } from "../src/commented-files.ts";
import { fileFeatures, fitFileModel, fittedOrdering, withPredictions } from "../src/file-model.ts";
import { FITTED_HERE, qualityDifference, renderFitted } from "../src/file-report.ts";
import { evaluate, ORDERINGS, rankedPrs, readingOrder, type OrderingResult, type RankedPr } from "../src/orderings.ts";
import { DEFAULT_PATHS } from "../src/repo-config.ts";

function file(path: string, overrides: Partial<ChangedFile> = {}): ChangedFile {
  const merged = { path, previousPath: null, status: "modified" as const, additions: 10, deletions: 0, commented: false, ...overrides };
  return { ...merged, commentedAt: merged.commented ? "2000-01-01T00:00:00Z" : null };
}

function pr(number: number, files: ChangedFile[]): PrFiles {
  const day = String(number).padStart(2, "0");
  return { number, createdAt: `2024-03-${day}T00:00:00Z`, mergedAt: `2024-03-${day}T12:00:00Z`, files };
}

describe("fileFeatures", () => {
  const item: RankedPr = {
    pr: pr(1, [
      file("src/a.ts", { additions: 30, deletions: 10 }),
      file("tests/a.test.ts", { status: "added", additions: 50 }),
      file("docs/deep/guide.md", { additions: 0, deletions: 10, status: "deleted" }),
      file("logo.png", { additions: 0 }),
    ]),
    context: { config: DEFAULT_PATHS, historyRates: [0.4, 0.1, 0, 0] },
  };
  const [source, test, docs, binary] = fileFeatures(item.pr, item.context);

  it("describes size within the PR", () => {
    // 40, 50, 10 and 1 lines: 101 in all.
    expect(source?.share_of_pr_lines).toBeCloseTo(40 / 101);
    expect(source?.log_lines).toBeCloseTo(Math.log(41));
    expect([test?.size_rank, source?.size_rank, docs?.size_rank, binary?.size_rank]).toEqual([0, 1 / 3, 2 / 3, 1]);
    expect(source?.added_share).toBe(0.75);
    expect(binary?.added_share).toBe(0);
  });

  it("describes status, group, type, depth and history", () => {
    expect(test).toMatchObject({ status_added: 1, group_tests: 1, group_docs: 0, kind_typescript: 1, path_depth: 1 });
    expect(docs).toMatchObject({ status_deleted: 1, group_docs: 1, kind_docs: 1, path_depth: 2, past_comment_rate: 0 });
    expect(source).toMatchObject({ group_tests: 0, kind_typescript: 1, past_comment_rate: 0.4 });
    expect(binary).toMatchObject({ kind_typescript: 0, kind_docs: 0, path_depth: 0 });
    expect(binary).not.toHaveProperty("kind_other");
  });
});

describe("fitFileModel", () => {
  // In every PR the reviewer comments on the one new stylesheet, which is never the largest file.
  const prs = Array.from({ length: 30 }, (_unused, n) =>
    pr(n + 1, [
      file(`src/${n}/big.ts`, { additions: 80 }),
      file(`src/${n}/a.ts`),
      file(`src/${n}/b.ts`),
      file(`src/${n}/c.ts`, { additions: 5 }),
      file(`src/${n}/new.css`, { status: "added", additions: 20, commented: true }),
      file(`src/${n}/d.ts`),
    ]),
  );
  const items = rankedPrs(prs, DEFAULT_PATHS);
  const model = fitFileModel(items.slice(0, 20));
  const test = items.slice(20).map((item) => withPredictions(item, { [FITTED_HERE]: model }));

  it("learns to put the commented kind of file first on PRs it has not seen", () => {
    const ordering = fittedOrdering(FITTED_HERE);
    for (const { pr: scored, context } of test) expect(readingOrder(scored, ordering, context)[0]).toBe(4);
    const results = evaluate(test, 1, [...ORDERINGS, ordering]);
    const quality = (name: string) => results.find((result) => result.name === name)!.summary.rankingQuality;
    expect(quality(FITTED_HERE)).toBe(1);
    expect(quality("Largest change first")).toBeCloseTo(0.8);
  });

  it("refuses to order a PR that carries no predictions", () => {
    const { pr: scored, context } = items[0]!;
    expect(() => readingOrder(scored, fittedOrdering(FITTED_HERE), context)).toThrow(/No predictions/);
  });

  it("renders the comparison, the per-repository table and the weights", () => {
    const results = evaluate(test, 1, [...ORDERINGS, fittedOrdering(FITTED_HERE)]);
    const repository = { slug: "o/r", usablePrs: test.length, trainPrs: 20, model, results };
    const text = renderFitted({ slug: "all", usablePrs: test.length, results }, [repository]);
    expect(text).toContain("scored on the same 10 PRs");
    expect(text).toContain(`"${FITTED_HERE}" against "Largest change first", PR by PR: +0.20 ± 0.00 ranking quality over 10 PRs.`);
    expect(text).toContain("| Ordering | o/r (10) |");
    expect(text).toContain("| Feature | o/r (20 PRs) |");
    expect(text).toMatch(/\| kind_styles \| \d/);
  });
});

describe("qualityDifference", () => {
  const result = (qualityByPr: number[]) => ({ qualityByPr }) as OrderingResult;

  it("compares PR by PR and skips PRs without a ranking quality", () => {
    const difference = qualityDifference(result([0.9, 0.7, Number.NaN, 0.5]), result([0.6, 0.6, 0.5, Number.NaN]));
    expect(difference.prs).toBe(2);
    expect(difference.mean).toBeCloseTo(0.2);
    expect(difference.error).toBeCloseTo(0.1);
  });
});
