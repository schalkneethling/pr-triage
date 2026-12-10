import { maxRisk } from "./features.ts";
import { applyPlatt, type PlattParams } from "./logistic.ts";
import type { Answer } from "./providers/types.ts";
import type { Floor, RiskLevel } from "./types.ts";

export interface PolicyConfig {
  /** Calibration for `review_needed`, or null to use the raw probability. */
  calibration: PlattParams | null;
  /** Calibrated probability at or above which review is recommended. */
  reviewThreshold: number;
  /** Probability at or above which a yes/no concern counts as present. */
  concernThreshold: number;
}

export interface Factors {
  blastRadius: RiskLevel;
  complexity: RiskLevel;
  potentialDamage: RiskLevel;
}

export interface Verdict {
  reviewNeeded: {
    recommended: boolean;
    /** Calibrated probability; null when the model gave no answer. */
    probability: number | null;
    rawProbability: number | null;
  };
  humanSignoff: { recommended: boolean; reasons: string[] };
  risk: RiskLevel;
  factors: Factors | null;
  /** Category and concern flags answered yes, without their prefixes. */
  categories: string[];
  modelError: string | null;
}

const LEVELS: RiskLevel[] = ["low", "medium", "high"];

/** The level with the highest probability, read from per-level probabilities rather than the weighted score. */
export function scoreLevel(answer: Answer | undefined): RiskLevel {
  if (answer?.type !== "score") return "low";
  const [index] = Object.entries(answer.probabilities).sort((a, b) => b[1] - a[1])[0] ?? ["0"];
  return LEVELS[Math.min(LEVELS.length - 1, Number(index))] ?? "low";
}

const noul = (answers: Record<string, Answer>, name: string): number => {
  const answer = answers[name];
  return answer?.type === "noul" ? answer.noul : 0;
};

const FACTOR_LABELS: Record<keyof Factors, string> = {
  blastRadius: "blast radius",
  complexity: "complexity",
  potentialDamage: "potential damage",
};

const CONCERNS: [question: string, reason: string][] = [
  ["irreversible", "hard to undo once released"],
  ["product_decision", "rests on a product or policy decision"],
  ["concern_breaking", "may be a breaking change"],
  ["concern_security", "security-relevant"],
  ["hard_to_verify", "correctness is hard to verify from the PR"],
];

/**
 * Combine rule floors and model answers into the two verdicts. Every model
 * output can only add reasons or raise levels above the floor, never remove
 * them, and a missing answer means "recommend both".
 */
export function decideVerdict(floor: Floor, answers: Record<string, Answer> | null, config: PolicyConfig, modelError: string | null = null): Verdict {
  const reasons = [...floor.reasons];
  if (!answers) {
    return {
      reviewNeeded: { recommended: true, probability: null, rawProbability: null },
      humanSignoff: { recommended: true, reasons: [...reasons, "model-unavailable"] },
      risk: maxRisk(floor.minRisk, "medium"),
      factors: null,
      categories: [],
      modelError: modelError ?? "no answers",
    };
  }

  const raw = noul(answers, "review_needed");
  const probability = config.calibration ? applyPlatt(config.calibration, raw) : raw;

  const factors: Factors = {
    blastRadius: scoreLevel(answers.blast_radius),
    complexity: scoreLevel(answers.complexity),
    potentialDamage: scoreLevel(answers.potential_damage),
  };
  for (const [key, level] of Object.entries(factors) as [keyof Factors, RiskLevel][]) {
    if (level === "high") reasons.push(`${FACTOR_LABELS[key]}: high`);
  }
  // A change that is both hard to reason about and reaches beyond one feature
  // needs a person even when neither factor is high on its own.
  if (factors.blastRadius === "medium" && factors.complexity === "medium") {
    reasons.push("blast radius and complexity: both medium");
  }
  for (const [question, reason] of CONCERNS) {
    if (noul(answers, question) >= config.concernThreshold) reasons.push(reason);
  }

  const irreversible = noul(answers, "irreversible") >= config.concernThreshold;
  const risk = maxRisk(floor.minRisk, factors.potentialDamage, irreversible ? "high" : "low");

  const categories = Object.keys(answers)
    .filter((name) => /^(cat|concern)_/.test(name) && noul(answers, name) >= config.concernThreshold)
    .map((name) => name.replace(/^(cat|concern)_/, "").replace(/_/g, " "));

  return {
    reviewNeeded: { recommended: probability >= config.reviewThreshold, probability, rawProbability: raw },
    // High risk always implies human sign-off, so the comment never says "high risk, no human needed".
    humanSignoff: { recommended: reasons.length > 0 || risk === "high", reasons },
    risk,
    factors,
    categories,
    modelError,
  };
}
