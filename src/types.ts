export type ReviewState =
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "COMMENTED"
  | "DISMISSED"
  | "PENDING";

export interface MinedReview {
  author: string;
  authorIsBot: boolean;
  state: ReviewState;
  submittedAt: string | null;
  /** The head commit the reviewer was looking at. */
  commitOid: string | null;
  /** Inline (line-level) comments submitted with this review. */
  inlineComments: number;
}

/** The PR fields that features and floors read, all known when the PR opened. */
export type PrBasics = Pick<MinedPr, "number" | "title" | "body" | "authorAssociation" | "createdAt">;

export interface MinedPr {
  number: number;
  title: string;
  /** Current body. Authors can edit it after review, a known small leak. */
  body: string;
  author: string;
  authorIsBot: boolean;
  /** Association as GitHub reports it today, not when the PR was opened. */
  authorAssociation: string;
  createdAt: string;
  mergedAt: string;
  baseRefOid: string;
  headRefOid: string;
  mergeCommitOid: string | null;
  reviews: MinedReview[];
}

/** Which commit the cached diff was taken at. */
export type DiffSource =
  | "first-review" // the head commit the first non-author review saw
  | "head" // the final head commit (PR had no non-author review)
  | "pr-final" // fallback: the PR's final diff, because the compare call failed
  | "files-api" // the Action's fallback: rebuilt from per-file patches, may be incomplete
  | "none"; // no diff could be fetched

export interface DiffRecord {
  number: number;
  source: DiffSource;
  commitOid: string | null;
  error?: string;
}

export interface Label {
  number: number;
  positive: boolean;
  reasons: string[];
}

export type RiskLevel = "low" | "medium" | "high";

export interface Floor {
  /** Rules that require human sign-off whatever the model says. */
  requireHuman: boolean;
  minRisk: RiskLevel;
  reasons: string[];
}

export interface FeatureRow {
  number: number;
  createdAt: string;
  /** Numeric features for the baseline model, all known when the PR opened. */
  features: Record<string, number>;
  /** Facts passed to the decision model as a trusted block. */
  facts: TrustedFacts;
  floor: Floor;
  diffSource: DiffSource;
}

export interface TrustedFacts {
  additions: number;
  deletions: number;
  filesChanged: number;
  filesAdded: number;
  filesDeleted: number;
  filesRenamed: number;
  topLevelDirs: string[];
  distinctDirs: number;
  testsChanged: boolean;
  docsOnly: boolean;
  criticalPathMatches: string[];
  sharedDirMatches: string[];
  /** Null when the count could not be fetched. */
  authorPriorMergedPrs: number | null;
  authorIsMaintainer: boolean;
}
