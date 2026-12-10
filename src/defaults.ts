import type { PolicyConfig } from "./policy.ts";

/**
 * Policy defaults fitted on eslint/eslint (prompt v2, subq-snap-1.3): Platt
 * calibration and the threshold that reached 80% recall on its calibration
 * split. They describe eslint's reviewers; another repository should refit
 * them once it has enough feedback.
 */
export const DEFAULT_POLICY: PolicyConfig = {
  calibration: { slope: 0.7035, intercept: 0.3831 },
  reviewThreshold: 0.2682,
  concernThreshold: 0.5,
};

export const ACTION_VERSION = "0.2.0";

/**
 * Changes only when the rules that turn answers into verdicts change, so the
 * observation log can tell a tooling release from a change in judgment.
 */
export const POLICY_VERSION = "1";
