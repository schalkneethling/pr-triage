import type { RiskLevel } from "../types.ts";

/** What the Action said, read from the hidden data block of its comment. */
export interface AssessedVerdict {
  humanSignoff: boolean;
  signoffReasons: string[];
  reviewNeeded: boolean;
  reviewProbability: number | null;
  risk: RiskLevel;
  categories: string[];
  modelError: string | null;
}

/** What happened to the PR, read from GitHub at collection time. */
export interface Outcome {
  state: "open" | "merged" | "closed";
  /** Reviews by someone other than the author, bots included (agent reviewers are often bots). */
  reviews: number;
  changesRequested: boolean;
  /** Commits pushed after the assessed commit; null when GitHub could not compare them. */
  commitsAfterAssessment: number | null;
}

export type Call = "right" | "wrong" | "unsure";

/** Your judgment. Collection never overwrites it. */
export interface Judgment {
  signoff: Call | null;
  review: Call | null;
  /** Reason codes that were wrong, such as `dependencies`. */
  wrongReasons: string[];
  /** Reasons the Action should have given, in your words. */
  missingReasons: string[];
  note: string;
  /** The commit the judged verdict was assessed at, to spot judgments made stale by a later push. */
  judgedHeadSha: string | null;
  judgedAt: string | null;
}

/**
 * The first verdict on the PR. Review needed is judged against this one,
 * because later verdicts describe a version that may already include fixes
 * from review.
 */
export interface FirstAssessment {
  headSha: string;
  /** When the comment was created, which is when the first assessment ran. */
  assessedAt: string;
  reviewNeeded: boolean;
  reviewProbability: number | null;
  /** True when someone other than the author reviewed before the first assessment, so review needed cannot be judged. */
  reviewedBefore: boolean;
}

export interface Observation {
  url: string;
  repo: string;
  number: number;
  title: string;
  commentUrl: string;
  assessedAt: string;
  headSha: string;
  version: string;
  model: string;
  promptVersion: string;
  policyVersion: string;
  /** How many commits the Action assessed, including the latest. */
  assessments: number;
  first: FirstAssessment;
  /** The latest verdict, which applies to the version that merges. */
  verdict: AssessedVerdict;
  reactions: { up: number; down: number };
  outcome: Outcome;
  judgment: Judgment;
}

export interface ObservationLog {
  /** Repositories `collect` scans when given none. */
  repos: string[];
  observations: Observation[];
}

export const emptyJudgment = (): Judgment => ({
  signoff: null,
  review: null,
  wrongReasons: [],
  missingReasons: [],
  note: "",
  judgedHeadSha: null,
  judgedAt: null,
});

/** Replace collected fields, keep the judgment. */
export function mergeObservation(log: ObservationLog, collected: Omit<Observation, "judgment">): ObservationLog {
  const existing = log.observations.find((o) => o.url === collected.url);
  const merged: Observation = { ...collected, judgment: existing?.judgment ?? emptyJudgment() };
  const observations = existing ? log.observations.map((o) => (o.url === collected.url ? merged : o)) : [...log.observations, merged];
  return { ...log, observations: observations.sort((a, b) => a.assessedAt.localeCompare(b.assessedAt)) };
}

/** The reason code before any `:details`, such as `dependencies` for `dependencies:package.json`. */
export const reasonCode = (reason: string) => reason.split(":")[0]!.trim();

export const BATCH_SIZE = 10;
export const RULE_MISFIRE_TRIGGER = 2;
export const VERDICT_WRONG_TRIGGER = 3;

export interface Summary {
  judged: number;
  stale: string[];
  versions: string[];
  misfires: { code: string; count: number; triggered: boolean }[];
  verdicts: { verdict: "human sign-off" | "review needed"; direction: "false alarm" | "miss"; count: number; triggered: boolean }[];
  missing: string[];
  ready: boolean;
}

/**
 * Apply the rules agreed before collecting: change a rule only when it
 * misfires on 2 or more judged PRs, and a threshold or question only when a
 * verdict is wrong 3 or more times in the same direction.
 */
export function summarise(log: ObservationLog): Summary {
  const judged = log.observations.filter((o) => o.judgment.judgedAt !== null);
  const misfireCounts = new Map<string, number>();
  for (const o of judged) for (const code of new Set(o.judgment.wrongReasons.map(reasonCode))) misfireCounts.set(code, (misfireCounts.get(code) ?? 0) + 1);

  const wrong = (pick: (o: Observation) => [Call | null, boolean]) => {
    let falseAlarms = 0;
    let misses = 0;
    for (const o of judged) {
      const [call, recommended] = pick(o);
      if (call !== "wrong") continue;
      if (recommended) falseAlarms++;
      else misses++;
    }
    return { falseAlarms, misses };
  };
  const signoff = wrong((o) => [o.judgment.signoff, o.verdict.humanSignoff]);
  const review = wrong((o) => [o.judgment.review, o.first.reviewNeeded]);

  return {
    judged: judged.length,
    stale: judged.filter((o) => o.judgment.judgedHeadSha !== o.headSha).map((o) => o.url),
    // Tooling releases do not split the batch; a new model, prompt or policy does.
    versions: [...new Set(log.observations.map((o) => `${o.model}, prompt ${o.promptVersion}, policy ${o.policyVersion}`))],
    misfires: [...misfireCounts]
      .sort((a, b) => b[1] - a[1])
      .map(([code, count]) => ({ code, count, triggered: count >= RULE_MISFIRE_TRIGGER })),
    verdicts: [
      { verdict: "human sign-off" as const, direction: "false alarm" as const, count: signoff.falseAlarms },
      { verdict: "human sign-off" as const, direction: "miss" as const, count: signoff.misses },
      { verdict: "review needed" as const, direction: "false alarm" as const, count: review.falseAlarms },
      { verdict: "review needed" as const, direction: "miss" as const, count: review.misses },
    ].map((v) => ({ ...v, triggered: v.count >= VERDICT_WRONG_TRIGGER })),
    missing: judged.flatMap((o) => o.judgment.missingReasons.map((r) => `${o.repo}#${o.number}: ${r}`)),
    ready: judged.length >= BATCH_SIZE,
  };
}
