import { describe, expect, it } from "vitest";
import { fitLogistic, fitPlatt, predictLogistic } from "../src/logistic.ts";
import {
  auroc,
  brier,
  confusionAt,
  pairedBootstrapDifference,
  reliabilityBins,
  seededRandom,
  thresholdForRecall,
  thresholdForReviewRate,
} from "../src/metrics.ts";
import { splitByTime } from "../src/split.ts";

describe("auroc", () => {
  it("is 1 for a perfect ranking, 0.5 for ties, and handles ties by averaging", () => {
    expect(auroc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
    expect(auroc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1])).toBe(0.5);
    expect(auroc([0.1, 0.4, 0.35, 0.8], [0, 0, 1, 1])).toBe(0.75);
  });
});

describe("thresholds", () => {
  const scores = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4];
  const labels = [1, 0, 1, 0, 1, 0];

  it("picks the highest threshold that reaches the target recall", () => {
    expect(thresholdForRecall(scores, labels, 2 / 3)).toBe(0.7);
    expect(confusionAt(scores, labels, 0.7)).toMatchObject({ recall: 2 / 3, precision: 2 / 3, reviewRate: 0.5 });
  });

  it("flags the requested share of PRs", () => {
    expect(thresholdForReviewRate(scores, 0.5)).toBe(0.7);
  });
});

describe("brier and reliability", () => {
  it("computes the mean squared error", () => {
    expect(brier([1, 0, 0.5], [1, 0, 1])).toBeCloseTo(0.25 / 3);
  });

  it("puts equal numbers of PRs in each bin", () => {
    const bins = reliabilityBins([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], [0, 0, 0, 1, 1, 1], 3);
    expect(bins.map((b) => b.count)).toEqual([2, 2, 2]);
    expect(bins.map((b) => b.observedRate)).toEqual([0, 0.5, 1]);
  });
});

describe("logistic regression", () => {
  it("learns a known relationship", () => {
    const random = seededRandom(7);
    const rows: Record<string, number>[] = [];
    const labels: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const x = random() * 4 - 2;
      const noise = random();
      rows.push({ x, noise });
      labels.push(random() < 1 / (1 + Math.exp(-(2 * x - 0.5))) ? 1 : 0);
    }
    const model = fitLogistic(rows, labels, { l2: 0.01 });
    const xWeight = model.weights[model.names.indexOf("x")]! / model.std[model.names.indexOf("x")]!;
    expect(xWeight).toBeGreaterThan(1.6);
    expect(xWeight).toBeLessThan(2.4);
    expect(Math.abs(model.weights[model.names.indexOf("noise")]!)).toBeLessThan(0.2);
    expect(predictLogistic(model, { x: 2, noise: 0.5 })).toBeGreaterThan(0.9);
  });

  it("predicts the one answer it saw when every label is the same", () => {
    const rows = [{ x: 1 }, { x: 2 }, { x: 3 }];
    const allYes = fitLogistic(rows, [1, 1, 1]);
    expect(allYes.weights).toEqual([0]);
    expect(predictLogistic(allYes, { x: -50 })).toBeGreaterThan(0.99);
    expect(predictLogistic(allYes, { x: 50 })).toBeGreaterThan(0.99);

    const allNo = fitLogistic(rows, [0, 0, 0]);
    expect(allNo.weights).toEqual([0]);
    expect(predictLogistic(allNo, { x: 50 })).toBeLessThan(0.01);
  });

  it("Platt scaling corrects an overconfident score", () => {
    const random = seededRandom(3);
    const raw: number[] = [];
    const labels: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const truth = random();
      labels.push(random() < truth ? 1 : 0);
      raw.push(truth > 0.5 ? 0.99 : 0.01); // overconfident
    }
    const calibrate = fitPlatt(raw, labels);
    expect(calibrate(0.99)).toBeGreaterThan(0.65);
    expect(calibrate(0.99)).toBeLessThan(0.85);
  });
});

describe("splitByTime", () => {
  it("keeps the newest PRs for testing", () => {
    const examples = Array.from({ length: 10 }, (_, i) => ({ row: { createdAt: `2024-01-${String(10 - i).padStart(2, "0")}` } }));
    const split = splitByTime(examples, (example) => example.row.createdAt);
    expect(split.train.length).toBe(6);
    expect(split.test.map((e) => e.row.createdAt)).toEqual(["2024-01-09", "2024-01-10"]);
  });
});

describe("pairedBootstrapDifference", () => {
  it("reports zero difference for identical models and a positive one for a better model", () => {
    const y = [0, 0, 0, 0, 1, 1, 1, 1];
    const weak = [0.1, 0.6, 0.3, 0.7, 0.4, 0.8, 0.2, 0.9];
    const strong = [0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9];
    expect(pairedBootstrapDifference(weak, weak, y, auroc).difference).toBe(0);
    const d = pairedBootstrapDifference(weak, strong, y, auroc, 500);
    expect(d.difference).toBeCloseTo(1 - auroc(weak, y));
    // The strong model ranks perfectly, so no resample can favour the weak one.
    expect(d.interval[0]).toBeGreaterThanOrEqual(0);
    expect(d.shareAboveZero).toBeGreaterThan(0.5);
  });
});
