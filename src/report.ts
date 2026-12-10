import { applyPlatt, fitLogistic, fitPlattParams, logit, predictLogistic, type PlattParams } from "./logistic.ts";
import { decideVerdict } from "./policy.ts";
import {
  auroc,
  bootstrapInterval,
  brier,
  confusionAt,
  confusionFromFlags,
  logLoss,
  pairedBootstrapDifference,
  reliabilityBins,
  thresholdForRecall,
  thresholdForReviewRate,
  type Confusion,
} from "./metrics.ts";
import { titleType } from "./features.ts";
import { loadDecisions, type StoredDecision } from "./pipeline.ts";
import { PROMPT_VERSION } from "./questions.ts";
import { paths, readJson, readJsonl, writeJsonl, writeText } from "./store.ts";
import type { FeatureRow, Label, MinedPr } from "./types.ts";

interface Example {
  row: FeatureRow;
  title: string;
  label: Label;
  y: number;
  decision: StoredDecision | undefined;
}

/** Oldest 60% to train, next 20% to calibrate and pick thresholds, newest 20% to test. */
export function splitByTime<T extends { row: { createdAt: string } }>(examples: readonly T[]): { train: T[]; calibration: T[]; test: T[] } {
  const sorted = [...examples].sort((a, b) => a.row.createdAt.localeCompare(b.row.createdAt));
  const a = Math.floor(sorted.length * 0.6);
  const b = Math.floor(sorted.length * 0.8);
  return { train: sorted.slice(0, a), calibration: sorted.slice(a, b), test: sorted.slice(b) };
}

const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : "n/a");
const num = (x: number, digits = 3) => (Number.isFinite(x) ? x.toFixed(digits) : "n/a");
const snapP = (e: Example) => (e.decision?.answers.review_needed as { noul: number } | undefined)?.noul;

interface Scorer {
  name: string;
  /** Score for one example, or undefined when the model has no answer for it. */
  score: (e: Example) => number | undefined;
}

interface ScorerResult {
  name: string;
  auroc: number;
  aurocInterval: [number, number];
  brier: number;
  logLoss: number;
  atTargetRecall: Confusion;
  withFloors: Confusion;
  budgets: { share: number; confusion: Confusion }[];
}

function evaluate(scorer: Scorer, calibration: Example[], test: Example[], targetRecall: number): ScorerResult {
  const calScores = calibration.map(scorer.score) as number[];
  const threshold = thresholdForRecall(calScores, calibration.map((e) => e.y), targetRecall);
  const s = test.map(scorer.score) as number[];
  const y = test.map((e) => e.y);
  return {
    name: scorer.name,
    auroc: auroc(s, y),
    aurocInterval: bootstrapInterval(s, y, auroc),
    brier: brier(s, y),
    logLoss: logLoss(s, y),
    atTargetRecall: confusionAt(s, y, threshold),
    withFloors: confusionFromFlags(
      test.map((e, i) => e.row.floor.requireHuman || s[i]! >= threshold),
      y,
      threshold,
    ),
    budgets: [0.2, 0.5].map((share) => ({ share, confusion: confusionAt(s, y, thresholdForReviewRate(s, share)) })),
  };
}

function confusionCells(c: Confusion): string {
  return `${pct(c.recall)} | ${pct(c.precision)} | ${pct(c.reviewRate)}`;
}

export async function runReport(model: string, options: { targetRecall?: number } = {}): Promise<string> {
  const targetRecall = options.targetRecall ?? 0.8;
  const rows = await readJsonl<FeatureRow>(paths.features);
  const labels = new Map((await readJsonl<Label>(paths.labels)).map((l) => [l.number, l]));
  const decisions = await loadDecisions(model, rows.map((r) => r.number));
  const titles = new Map((await readJson<MinedPr[]>(paths.prs)).map((pr) => [pr.number, pr.title]));
  const examples: Example[] = rows
    .filter((row) => labels.has(row.number))
    .map((row) => {
      const label = labels.get(row.number)!;
      return { row, title: titles.get(row.number) ?? "", label, y: label.positive ? 1 : 0, decision: decisions.get(row.number) };
    });
  const split = splitByTime(examples);
  const out: string[] = [];
  const line = (text = "") => out.push(text);

  // --- Data -----------------------------------------------------------------
  line(`# Evaluation report: review_needed on ${new Date().toISOString().slice(0, 10)}`);
  line();
  line(`Decision model \`${model}\`, prompt version \`${PROMPT_VERSION}\`. Thresholds are chosen on the calibration split to reach ${pct(targetRecall)} recall, then applied unchanged to the test split.`);
  line();
  line("## Data and labels");
  line();
  line("| Split | PRs | Positive | Created from | Created to | With Snap answer |");
  line("|---|---|---|---|---|---|");
  for (const [name, part] of Object.entries(split)) {
    const pos = part.filter((e) => e.y === 1).length;
    line(`| ${name} | ${part.length} | ${pos} (${pct(pos / part.length)}) | ${part[0]?.row.createdAt.slice(0, 10) ?? "-"} | ${part.at(-1)?.row.createdAt.slice(0, 10) ?? "-"} | ${part.filter((e) => e.decision).length} |`);
  }
  line();
  const reasonCounts = new Map<string, number>();
  for (const e of examples) for (const r of e.label.reasons) reasonCounts.set(r.split(":")[0]!, (reasonCounts.get(r.split(":")[0]!) ?? 0) + 1);
  line(`Label reasons (a PR can have several): ${[...reasonCounts].map(([r, n]) => `${r} ${n}`).join(", ")}.`);
  line();
  line("| Diff taken at | PRs | Positive rate |");
  line("|---|---|---|");
  for (const source of ["first-review", "head", "pr-final", "none"] as const) {
    const part = examples.filter((e) => e.row.diffSource === source);
    if (part.length) line(`| ${source} | ${part.length} | ${pct(part.filter((e) => e.y).length / part.length)} |`);
  }
  line();

  // --- Models ---------------------------------------------------------------
  const featureModel = fitLogistic(split.train.map((e) => e.row.features), split.train.map((e) => e.y));
  const scorers: Scorer[] = [{ name: "Features: logistic regression", score: (e) => predictLogistic(featureModel, e.row.features) }];

  let plattParams: PlattParams | null = null;
  const calWithSnap = split.calibration.filter((e) => snapP(e) !== undefined);
  const trainWithSnap = split.train.filter((e) => snapP(e) !== undefined);
  if (calWithSnap.length) {
    plattParams = fitPlattParams(calWithSnap.map((e) => snapP(e)!), calWithSnap.map((e) => e.y));
    const params = plattParams;
    scorers.push({ name: "Snap: raw probability", score: snapP });
    scorers.push({ name: "Snap: Platt-calibrated", score: (e) => (snapP(e) === undefined ? undefined : applyPlatt(params, snapP(e)!)) });
  }
  let stackedNote = "";
  if (trainWithSnap.length >= split.train.length * 0.5) {
    const withSnap = (e: Example) => ({ ...e.row.features, snap_logit: logit(snapP(e)!) });
    const stacked = fitLogistic(trainWithSnap.map(withSnap), trainWithSnap.map((e) => e.y));
    scorers.push({ name: "Features + Snap: logistic regression", score: (e) => (snapP(e) === undefined ? undefined : predictLogistic(stacked, withSnap(e))) });
  } else {
    stackedNote = `Features + Snap was skipped: only ${trainWithSnap.length} of ${split.train.length} training PRs have a Snap answer.`;
  }

  // Compare every model on the same PRs: those every scorer can score.
  const covered = (part: Example[]) => part.filter((e) => scorers.every((s) => s.score(e) !== undefined));
  const testSet = covered(split.test);
  const calSet = covered(split.calibration);
  const results = scorers.map((s) => evaluate(s, calSet, testSet, targetRecall));
  const floorsOnly = confusionFromFlags(testSet.map((e) => e.row.floor.requireHuman), testSet.map((e) => e.y));

  line("## Results on the test split");
  line();
  line(`${testSet.length} test PRs (${testSet.filter((e) => e.y).length} positive), calibrated on ${calSet.length}. Every row uses the same PRs. ${stackedNote}`);
  line();
  line("| Model | AUROC [95% CI] | Brier | Log loss |");
  line("|---|---|---|---|");
  for (const r of results) line(`| ${r.name} | ${num(r.auroc)} [${num(r.aurocInterval[0])}, ${num(r.aurocInterval[1])}] | ${num(r.brier)} | ${num(r.logLoss)} |`);
  line();
  const baseline = scorers[0]!;
  if (scorers.length > 1) {
    const y = testSet.map((e) => e.y);
    const baseScores = testSet.map((e) => baseline.score(e)!);
    line(`Paired bootstrap of the AUROC difference against "${baseline.name}" (2,000 resamples of the same test PRs). An interval that contains 0 means the test set cannot tell the two apart.`);
    line();
    line("| Model | AUROC difference [95% CI] | Resamples where it is better |");
    line("|---|---|---|");
    for (const s of scorers.slice(1)) {
      const d = pairedBootstrapDifference(baseScores, testSet.map((e) => s.score(e)!), y, auroc);
      line(`| ${s.name} | ${d.difference >= 0 ? "+" : ""}${num(d.difference)} [${num(d.interval[0])}, ${num(d.interval[1])}] | ${pct(d.shareAboveZero)} |`);
    }
    line();
  }
  line(`At the threshold that gave ${pct(targetRecall)} recall on the calibration split. "Review rate" is the share of all PRs flagged.`);
  line();
  line("| Policy | Threshold | Recall | Precision | Review rate |");
  line("|---|---|---|---|---|");
  line(`| Rule floors only | - | ${confusionCells(floorsOnly)} |`);
  for (const r of results) {
    line(`| ${r.name} | ${num(r.atTargetRecall.threshold)} | ${confusionCells(r.atTargetRecall)} |`);
    line(`| ${r.name} OR rule floor | ${num(r.withFloors.threshold)} | ${confusionCells(r.withFloors)} |`);
  }
  line();
  line("Recall when only a fixed share of PRs can be reviewed (the top-scored ones):");
  line();
  line("| Model | Recall at 20% reviewed | Recall at 50% reviewed |");
  line("|---|---|---|");
  for (const r of results) line(`| ${r.name} | ${pct(r.budgets[0]!.confusion.recall)} | ${pct(r.budgets[1]!.confusion.recall)} |`);
  line(`| Random order | 20.0% | 50.0% |`);
  line();

  line("## Calibration on the test split");
  line();
  line("Equal-mass bins: each row holds about the same number of PRs. A calibrated model has \"predicted\" close to \"observed\".");
  line();
  for (const s of scorers) {
    const bins = reliabilityBins(testSet.map((e) => s.score(e)!), testSet.map((e) => e.y), 6);
    line(`**${s.name}**`);
    line();
    line("| PRs | Predicted range | Mean predicted | Observed positive |");
    line("|---|---|---|---|");
    for (const b of bins) line(`| ${b.count} | ${num(b.low, 2)}–${num(b.high, 2)} | ${pct(b.meanPredicted)} | ${pct(b.observedRate)} |`);
    line();
  }

  if (plattParams) {
    const calibrated = scorers.find((s) => s.name === "Snap: Platt-calibrated")!;
    const threshold = results.find((r) => r.name === calibrated.name)!.atTargetRecall.threshold;
    line("## Human sign-off on the test split");
    line();
    line("The eslint label measures review needed, not whether a human was needed, so this section reports how often the second verdict fires and why. It cannot say whether those calls were right.");
    line();
    const verdicts = testSet.map((e) =>
      decideVerdict(e.row.floor, e.decision!.answers, { calibration: plattParams, reviewThreshold: threshold, concernThreshold: 0.5 }),
    );
    const signoff = verdicts.filter((v) => v.humanSignoff.recommended).length;
    const modelOnly = verdicts.filter((v, i) => v.humanSignoff.recommended && !testSet[i]!.row.floor.requireHuman).length;
    line(`Human sign-off recommended for ${signoff} of ${testSet.length} PRs (${pct(signoff / testSet.length)}); ${modelOnly} of those come from model answers alone, without a rule floor.`);
    line();
    const reasonCounts = new Map<string, number>();
    for (const v of verdicts) {
      for (const r of new Set(v.humanSignoff.reasons.map((reason) => reason.split(":")[0]!))) reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
    }
    line("| Reason (a PR can have several) | PRs |");
    line("|---|---|");
    for (const [r, n] of [...reasonCounts].sort((a, b) => b[1] - a[1])) line(`| ${r} | ${n} |`);
    line();
    const both = verdicts.map((v) => `${v.reviewNeeded.recommended ? "review" : "no review"} / ${v.humanSignoff.recommended ? "human" : "no human"}`);
    line("| Review needed / human sign-off | PRs | Review label positive |");
    line("|---|---|---|");
    for (const key of ["review / human", "review / no human", "no review / human", "no review / no human"]) {
      const idx = both.map((b, i) => (b === key ? i : -1)).filter((i) => i >= 0);
      line(`| ${key} | ${idx.length} | ${idx.length ? pct(idx.filter((i) => testSet[i]!.y).length / idx.length) : "n/a"} |`);
    }
    line();
    line("## Defaults for the Action");
    line();
    line("Fitted on the calibration split. They describe eslint and are only a starting point for other repositories.");
    line();
    line("```json");
    line(JSON.stringify({ calibration: { slope: Number(plattParams.slope.toFixed(4)), intercept: Number(plattParams.intercept.toFixed(4)) }, reviewThreshold: Number(threshold.toFixed(4)) }, null, 2));
    line("```");
    line();
  }

  line("## Feature weights (standardised, training split)");
  line();
  line("| Feature | Weight |");
  line("|---|---|");
  featureModel.names
    .map((name, j) => [name, featureModel.weights[j]!] as const)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .forEach(([name, w]) => line(`| ${name} | ${num(w, 2)} |`));
  line();

  // --- Snap's other answers ---------------------------------------------------
  const decided = examples.filter((e) => e.decision);
  if (decided.length) {
    line("## Snap's factor scores against the label (all splits)");
    line();
    line("Each PR is placed at the level with the highest probability. If a factor carries signal, the positive rate rises with the level.");
    line();
    line("| Factor | Level | PRs | Positive rate |");
    line("|---|---|---|---|");
    for (const factor of ["blast_radius", "complexity", "potential_damage"]) {
      // Keyed by level index so rows print lowest level first.
      const byLevel = new Map<number, { name: string; ys: number[] }>();
      for (const e of decided) {
        const answer = e.decision!.answers[factor];
        if (answer?.type !== "score") continue;
        const [level] = Object.entries(answer.probabilities).sort((a, b) => b[1] - a[1])[0]!;
        const entry = byLevel.get(Number(level)) ?? { name: (answer.legend[level] ?? level).split(":")[0]!, ys: [] };
        entry.ys.push(e.y);
        byLevel.set(Number(level), entry);
      }
      for (const [, { name, ys }] of [...byLevel].sort((a, b) => a[0] - b[0])) {
        line(`| ${factor} | ${name} | ${ys.length} | ${pct(ys.reduce((s, v) => s + v, 0) / ys.length)} |`);
      }
    }
    const irreversible = decided.filter((e) => (e.decision!.answers.irreversible as { noul: number }).noul >= 0.5);
    line(`| irreversible | p ≥ 0.5 | ${irreversible.length} | ${pct(irreversible.filter((e) => e.y).length / (irreversible.length || 1))} |`);
    line();

    line("## Category sanity check against Conventional Commits title prefixes");
    line();
    line("ESLint titles start with a type such as `fix:`. Snap sees the title, so this checks the plumbing, not accuracy.");
    line();
    line("| Title type | Category question | PRs | Answered yes (p ≥ 0.5) |");
    line("|---|---|---|---|");
    const mapping: Record<string, string> = { feat: "cat_feature", fix: "cat_bug_fix", docs: "cat_docs", refactor: "cat_refactor", test: "cat_tests", build: "cat_build_ci", ci: "cat_build_ci", perf: "cat_performance" };
    for (const [type, question] of Object.entries(mapping)) {
      const matching = decided.filter((e) => titleType(e.title).type === type);
      if (!matching.length) continue;
      const yes = matching.filter((e) => (e.decision!.answers[question] as { noul: number }).noul >= 0.5).length;
      line(`| ${type} | ${question} | ${matching.length} | ${pct(yes / matching.length)} |`);
    }
    line();
    const truncated = decided.filter((e) => e.decision!.truncated).length;
    const tokens = decided.reduce((s, e) => s + e.decision!.inputTokens, 0);
    line(`Snap usage: ${decided.length} PRs, ${truncated} with a truncated diff, ${tokens.toLocaleString("en")} input tokens in total (median ${median(decided.map((e) => e.decision!.inputTokens)).toLocaleString("en")} per PR).`);
    line();
  }

  await writeJsonl(
    paths.scores,
    examples.map((e) => ({
      number: e.row.number,
      createdAt: e.row.createdAt,
      split: split.train.includes(e) ? "train" : split.calibration.includes(e) ? "calibration" : "test",
      y: e.y,
      floor: e.row.floor.reasons,
      ...Object.fromEntries(scorers.map((s) => [s.name, s.score(e) ?? null])),
    })),
  );
  const report = out.join("\n");
  await writeText(paths.report, report);
  return report;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
