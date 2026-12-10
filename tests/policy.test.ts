import { describe, expect, it } from "vitest";
import { decideVerdict, scoreLevel, type PolicyConfig } from "../src/policy.ts";
import type { Answer } from "../src/providers/types.ts";
import type { Floor } from "../src/types.ts";

const config: PolicyConfig = { calibration: null, reviewThreshold: 0.3, concernThreshold: 0.5 };
const noFloor: Floor = { requireHuman: false, minRisk: "low", reasons: [] };

const score = (level: 0 | 1 | 2): Answer => ({
  type: "score",
  score: level,
  legend: { "0": "low", "1": "medium", "2": "high" },
  probabilities: { "0": level === 0 ? 0.8 : 0.1, "1": level === 1 ? 0.8 : 0.1, "2": level === 2 ? 0.8 : 0.1 },
  confidence: 0.7,
});
const noul = (p: number): Answer => ({ type: "noul", noul: p });

function answers(overrides: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    review_needed: noul(0.1),
    product_decision: noul(0.1),
    hard_to_verify: noul(0.1),
    irreversible: noul(0.1),
    concern_security: noul(0.1),
    concern_breaking: noul(0.1),
    cat_bug_fix: noul(0.9),
    cat_docs: noul(0.1),
    blast_radius: score(0),
    complexity: score(0),
    potential_damage: score(0),
    ...overrides,
  };
}

describe("decideVerdict", () => {
  it("clears a small, simple change on both verdicts", () => {
    const v = decideVerdict(noFloor, answers(), config);
    expect(v.reviewNeeded).toEqual({ recommended: false, probability: 0.1, rawProbability: 0.1 });
    expect(v.humanSignoff).toEqual({ recommended: false, reasons: [] });
    expect(v.risk).toBe("low");
    expect(v.categories).toEqual(["bug fix"]);
  });

  it("keeps the two verdicts independent", () => {
    const v = decideVerdict(noFloor, answers({ review_needed: noul(0.9) }), config);
    expect(v.reviewNeeded.recommended).toBe(true);
    expect(v.humanSignoff.recommended).toBe(false);
  });

  it("asks for a human when any factor is high", () => {
    const v = decideVerdict(noFloor, answers({ complexity: score(2) }), config);
    expect(v.humanSignoff.reasons).toEqual(["complexity: high"]);
  });

  it("asks for a human when blast radius and complexity are both medium, but not for one of them", () => {
    expect(decideVerdict(noFloor, answers({ complexity: score(1) }), config).humanSignoff.recommended).toBe(false);
    const both = decideVerdict(noFloor, answers({ complexity: score(1), blast_radius: score(1) }), config);
    expect(both.humanSignoff.reasons).toEqual(["blast radius and complexity: both medium"]);
  });

  it("asks for a human on product decisions and irreversible changes, and irreversible makes risk high", () => {
    const v = decideVerdict(noFloor, answers({ product_decision: noul(0.8), irreversible: noul(0.7) }), config);
    expect(v.humanSignoff.reasons).toEqual(["hard to undo once released", "rests on a product or policy decision"]);
    expect(v.risk).toBe("high");
  });

  it("never lowers a rule floor", () => {
    const floor: Floor = { requireHuman: true, minRisk: "high", reasons: ["critical-path:lib/a.js"] };
    const v = decideVerdict(floor, answers(), config);
    expect(v.humanSignoff).toEqual({ recommended: true, reasons: ["critical-path:lib/a.js"] });
    expect(v.risk).toBe("high");
  });

  it("recommends both verdicts when the model gives no answer", () => {
    const v = decideVerdict(noFloor, null, config, "SubQ 503");
    expect(v.reviewNeeded.recommended).toBe(true);
    expect(v.humanSignoff.reasons).toEqual(["model-unavailable"]);
    expect(v.modelError).toBe("SubQ 503");
  });

  it("applies calibration before the threshold", () => {
    const calibrated = { ...config, calibration: { slope: 1, intercept: 2 } };
    const v = decideVerdict(noFloor, answers({ review_needed: noul(0.1) }), calibrated);
    expect(v.reviewNeeded.probability).toBeCloseTo(1 / (1 + Math.exp(-(2 + Math.log(0.1 / 0.9)))));
    expect(v.reviewNeeded.recommended).toBe(true);
  });
});

describe("scoreLevel", () => {
  it("reads the most probable level, not the weighted score", () => {
    expect(scoreLevel({ type: "score", score: 1.2, legend: {}, probabilities: { "0": 0.45, "1": 0.1, "2": 0.45 }, confidence: 0 })).toBe("low");
    expect(scoreLevel(undefined)).toBe("low");
  });
});
