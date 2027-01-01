/**
 * L2-regularised logistic regression fitted by Newton's method (IRLS).
 * Features are standardised on the training data; the intercept is not
 * penalised. Small and dependency-free, which suits a ~1,000-row baseline.
 */
export interface LogisticModel {
  names: string[];
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
export const logit = (p: number, eps = 1e-6) => {
  const q = Math.min(1 - eps, Math.max(eps, p));
  return Math.log(q / (1 - q));
};

/** Solve A x = b by Gaussian elimination with partial pivoting. */
export function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const p = m[col]![col]!;
    if (Math.abs(p) < 1e-12) throw new Error("Singular matrix in logistic fit");
    for (let row = col + 1; row < n; row++) {
      const factor = m[row]![col]! / p;
      for (let k = col; k <= n; k++) m[row]![k]! -= factor * m[col]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = m[row]![n]!;
    for (let k = row + 1; k < n; k++) sum -= m[row]![k]! * x[k]!;
    x[row] = sum / m[row]![row]!;
  }
  return x;
}

export function fitLogistic(
  rows: readonly Record<string, number>[],
  labels: readonly number[],
  options: { l2?: number; iterations?: number } = {},
): LogisticModel {
  const l2 = options.l2 ?? 1;
  const names = Object.keys(rows[0] ?? {}).sort();
  const n = rows.length;
  const mean = names.map((name) => rows.reduce((s, r) => s + r[name]!, 0) / n);
  const std = names.map((name, j) => {
    const variance = rows.reduce((s, r) => s + (r[name]! - mean[j]!) ** 2, 0) / n;
    return Math.sqrt(variance) || 1; // constant columns stay at 0 after centring
  });
  // When every label is the same, the best fit has no finite answer: the
  // weights stay at 0 and the intercept runs off to infinity, which leaves
  // Newton's method a matrix it cannot solve. Return that fit's limit, a
  // model that predicts the one label it saw, whatever the features are.
  const first = labels[0];
  if (first !== undefined && labels.every((label) => label === first)) {
    return { names, mean, std, bias: logit(first), weights: names.map(() => 0) };
  }

  // Design matrix with a leading 1 for the intercept.
  const x = rows.map((r) => [1, ...names.map((name, j) => (r[name]! - mean[j]!) / std[j]!)]);
  const d = names.length + 1;
  let beta = new Array<number>(d).fill(0);

  for (let iter = 0; iter < (options.iterations ?? 50); iter++) {
    const gradient = new Array<number>(d).fill(0);
    const hessian = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (let i = 0; i < n; i++) {
      const row = x[i]!;
      const p = sigmoid(row.reduce((s, v, k) => s + v * beta[k]!, 0));
      const w = p * (1 - p);
      for (let a = 0; a < d; a++) {
        gradient[a]! += (p - labels[i]!) * row[a]!;
        for (let b = a; b < d; b++) hessian[a]![b]! += w * row[a]! * row[b]!;
      }
    }
    for (let a = 0; a < d; a++) {
      for (let b = 0; b < a; b++) hessian[a]![b] = hessian[b]![a]!;
      if (a > 0) {
        gradient[a]! += l2 * beta[a]!;
        hessian[a]![a]! += l2;
      }
    }
    const step = solve(hessian, gradient);
    beta = beta.map((v, k) => v - step[k]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { names, mean, std, bias: beta[0]!, weights: beta.slice(1) };
}

export function predictLogistic(model: LogisticModel, row: Record<string, number>): number {
  let z = model.bias;
  model.names.forEach((name, j) => {
    z += model.weights[j]! * (((row[name] ?? 0) - model.mean[j]!) / model.std[j]!);
  });
  return sigmoid(z);
}

/** Platt scaling parameters: calibrated p = sigmoid(intercept + slope * logit(raw p)). */
export interface PlattParams {
  slope: number;
  intercept: number;
}

export function applyPlatt(params: PlattParams, p: number): number {
  return sigmoid(params.intercept + params.slope * logit(p));
}

/** Platt scaling: a one-feature logistic fit on logit(p), unstandardised for reuse. */
export function fitPlattParams(probabilities: readonly number[], labels: readonly number[]): PlattParams {
  const model = fitLogistic(
    probabilities.map((p) => ({ z: logit(p) })),
    labels,
    { l2: 1e-3 },
  );
  const slope = model.weights[0]! / model.std[0]!;
  return { slope, intercept: model.bias - slope * model.mean[0]! };
}

export function fitPlatt(probabilities: readonly number[], labels: readonly number[]): (p: number) => number {
  const params = fitPlattParams(probabilities, labels);
  return (p) => applyPlatt(params, p);
}
