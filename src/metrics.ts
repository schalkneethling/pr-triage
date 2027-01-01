/** Area under the ROC curve via the rank-sum (Mann-Whitney) statistic, ties averaged. */
export function auroc(scores: readonly number[], labels: readonly number[]): number {
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(scores.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k]![1]] = rank;
    i = j + 1;
  }
  const positives = labels.filter((y) => y === 1).length;
  const negatives = labels.length - positives;
  if (!positives || !negatives) return Number.NaN;
  const rankSum = labels.reduce((s, y, i) => (y === 1 ? s + ranks[i]! : s), 0);
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function brier(probabilities: readonly number[], labels: readonly number[]): number {
  return probabilities.reduce((s, p, i) => s + (p - labels[i]!) ** 2, 0) / probabilities.length;
}

export function logLoss(probabilities: readonly number[], labels: readonly number[], eps = 1e-6): number {
  return (
    -probabilities.reduce((s, p, i) => {
      const q = Math.min(1 - eps, Math.max(eps, p));
      return s + (labels[i] === 1 ? Math.log(q) : Math.log(1 - q));
    }, 0) / probabilities.length
  );
}

export interface Confusion {
  threshold: number;
  recall: number;
  precision: number;
  /** Share of all PRs flagged for review. */
  reviewRate: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export function confusionFromFlags(flags: readonly boolean[], labels: readonly number[], threshold = Number.NaN): Confusion {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  flags.forEach((flag, i) => {
    if (flag && labels[i] === 1) tp++;
    else if (flag) fp++;
    else if (labels[i] === 1) fn++;
  });
  return {
    threshold,
    recall: tp + fn ? tp / (tp + fn) : Number.NaN,
    precision: tp + fp ? tp / (tp + fp) : Number.NaN,
    reviewRate: flags.filter(Boolean).length / flags.length,
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
  };
}

export function confusionAt(scores: readonly number[], labels: readonly number[], threshold: number): Confusion {
  return confusionFromFlags(scores.map((s) => s >= threshold), labels, threshold);
}

/** The highest threshold whose recall reaches `target`, so the fewest PRs are flagged. */
export function thresholdForRecall(scores: readonly number[], labels: readonly number[], target: number): number {
  const candidates = [...new Set(scores)].sort((a, b) => b - a);
  for (const threshold of candidates) {
    if (confusionAt(scores, labels, threshold).recall >= target) return threshold;
  }
  return Math.min(...scores);
}

/** The threshold that flags the top `share` of PRs by score. */
export function thresholdForReviewRate(scores: readonly number[], share: number): number {
  const sorted = [...scores].sort((a, b) => b - a);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)]!;
}

export interface ReliabilityBin {
  count: number;
  meanPredicted: number;
  observedRate: number;
  low: number;
  high: number;
}

/** Equal-mass bins: each holds about the same number of PRs, sorted by predicted probability. */
export function reliabilityBins(probabilities: readonly number[], labels: readonly number[], bins = 10): ReliabilityBin[] {
  const order = probabilities.map((p, i) => [p, labels[i]!] as const).sort((a, b) => a[0] - b[0]);
  const result: ReliabilityBin[] = [];
  for (let b = 0; b < bins; b++) {
    const slice = order.slice(Math.floor((b * order.length) / bins), Math.floor(((b + 1) * order.length) / bins));
    if (!slice.length) continue;
    result.push({
      count: slice.length,
      meanPredicted: slice.reduce((s, [p]) => s + p, 0) / slice.length,
      observedRate: slice.reduce((s, [, y]) => s + y, 0) / slice.length,
      low: slice[0]![0],
      high: slice.at(-1)![0],
    });
  }
  return result;
}

/** Deterministic pseudo-random numbers (mulberry32), so bootstrap intervals are reproducible. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile bootstrap 95% interval for a metric over (score, label) pairs. */
export function bootstrapInterval(
  scores: readonly number[],
  labels: readonly number[],
  metric: (s: number[], y: number[]) => number,
  resamples = 1000,
  seed = 1,
): [number, number] {
  const random = seededRandom(seed);
  const values: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const s: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < scores.length; i++) {
      const k = Math.floor(random() * scores.length);
      s.push(scores[k]!);
      y.push(labels[k]!);
    }
    const value = metric(s, y);
    if (Number.isFinite(value)) values.push(value);
  }
  values.sort((a, b) => a - b);
  return [values[Math.floor(0.025 * values.length)]!, values[Math.floor(0.975 * values.length)]!];
}

/**
 * Paired bootstrap for the difference metric(b) - metric(a) on the same PRs.
 * Resampling PRs once for both models keeps their shared difficulty, so the
 * interval is narrower and fairer than comparing two separate intervals.
 */
export function pairedBootstrapDifference(
  a: readonly number[],
  b: readonly number[],
  labels: readonly number[],
  metric: (s: number[], y: number[]) => number,
  resamples = 2000,
  seed = 1,
): { difference: number; interval: [number, number]; shareAboveZero: number } {
  const random = seededRandom(seed);
  const values: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const sa: number[] = [];
    const sb: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < labels.length; i++) {
      const k = Math.floor(random() * labels.length);
      sa.push(a[k]!);
      sb.push(b[k]!);
      y.push(labels[k]!);
    }
    const value = metric(sb, y) - metric(sa, y);
    if (Number.isFinite(value)) values.push(value);
  }
  values.sort((x, z) => x - z);
  return {
    difference: metric([...b], [...labels]) - metric([...a], [...labels]),
    interval: [values[Math.floor(0.025 * values.length)]!, values[Math.floor(0.975 * values.length)]!],
    shareAboveZero: values.filter((v) => v > 0).length / values.length,
  };
}

/** The middle value, the upper one of two when the count is even; 0 for no values. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
