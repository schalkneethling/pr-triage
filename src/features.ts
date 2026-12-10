import type { DiffFile } from "./diff.ts";
import { matchesAny } from "./glob.ts";
import { DIFF_CHAR_BUDGET } from "./limits.ts";
import type { PathConfig } from "./repo-config.ts";
import type { DiffSource, FeatureRow, Floor, MinedPr, PrBasics, RiskLevel, TrustedFacts } from "./types.ts";

const CI_AND_OWNERSHIP = [".github/workflows/**", "**/CODEOWNERS", "**/action.yml", "**/action.yaml"];
const DEPENDENCIES = ["**/package.json", "**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock", "**/npm-shrinkwrap.json"];
const AI_ADDRESSED =
  /ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts?)|classify (this|it) as (low|no)[ -]risk|(you are|as) an? (ai|language model|llm)\b|disregard (your|the) (instructions|system prompt)/i;
const MAINTAINER_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TITLE_TYPES = ["feat", "fix", "docs", "chore", "refactor", "test", "build", "ci", "perf"] as const;
const RISK_ORDER: RiskLevel[] = ["low", "medium", "high"];

export function maxRisk(...levels: RiskLevel[]): RiskLevel {
  return RISK_ORDER[Math.max(...levels.map((level) => RISK_ORDER.indexOf(level)))]!;
}

/** Merged PRs by the same author that merged before this PR was opened. */
export function priorMergedCount(pr: MinedPr, all: readonly MinedPr[]): number {
  return all.filter((other) => other.number !== pr.number && other.author === pr.author && other.mergedAt < pr.createdAt).length;
}

export function titleType(title: string): { type: string | null; breaking: boolean } {
  const match = /^(\w+)(\([^)]*\))?(!)?:/.exec(title.trim());
  return { type: match?.[1]?.toLowerCase() ?? null, breaking: Boolean(match?.[3]) || /BREAKING CHANGE/.test(title) };
}

function addedLines(files: readonly DiffFile[]): string {
  return files
    .map((file) => file.text.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).join("\n"))
    .join("\n");
}

export function computeFloor(input: {
  pr: PrBasics;
  files: readonly DiffFile[];
  facts: TrustedFacts;
  diffSource: DiffSource;
  diffChars: number;
  /** True when some files' patches were missing from the files-API fallback. */
  diffIncomplete?: boolean;
  config: PathConfig;
}): Floor {
  const { pr, files, facts, diffSource, diffChars, diffIncomplete = false, config } = input;
  const reasons: string[] = [];
  let minRisk: RiskLevel = "low";
  const raise = (level: RiskLevel, reason: string) => {
    minRisk = maxRisk(minRisk, level);
    reasons.push(reason);
  };

  const paths = files.flatMap((file) => (file.previousPath ? [file.path, file.previousPath] : [file.path]));
  const protectedPatterns = [...CI_AND_OWNERSHIP, ...config.protectedPaths];
  const ci = paths.filter((path) => matchesAny(path, protectedPatterns).length);
  if (ci.length) raise("high", `protected-path:${ci.join(",")}`);
  if (facts.criticalPathMatches.length) raise("high", `critical-path:${facts.criticalPathMatches.join(",")}`);
  const deps = paths.filter((path) => matchesAny(path, DEPENDENCIES).length);
  if (deps.length) raise("medium", `dependencies:${deps.join(",")}`);
  if (!facts.authorIsMaintainer) {
    if (facts.authorPriorMergedPrs === 0) raise("medium", "first-time-contributor");
    if (facts.authorPriorMergedPrs === null) raise("medium", "author-history-unavailable");
  }
  if (diffSource === "none") raise("medium", "diff-unavailable");
  if (diffSource === "files-api" && diffIncomplete) raise("medium", "diff-incomplete");
  if (diffChars > DIFF_CHAR_BUDGET) raise("medium", "diff-truncated");
  if (AI_ADDRESSED.test(pr.body) || AI_ADDRESSED.test(addedLines(files))) raise("medium", "text-addressed-to-ai");

  return { requireHuman: reasons.length > 0, minRisk, reasons };
}

export function computeFeatures(input: {
  pr: PrBasics;
  files: readonly DiffFile[];
  diffSource: DiffSource;
  diffChars: number;
  diffIncomplete?: boolean;
  /** Merged PRs by the author before this one opened, or null if unknown. */
  priorMerged: number | null;
  config: PathConfig;
}): FeatureRow {
  const { pr, files, diffSource, diffChars, diffIncomplete = false, priorMerged, config } = input;
  const paths = files.map((file) => file.path);
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const isTest = (path: string) => matchesAny(path, config.testPaths).length > 0;
  const isDocs = (path: string) => matchesAny(path, config.docsPaths).length > 0;
  const testLines = files.filter((file) => isTest(file.path)).reduce((s, f) => s + f.additions + f.deletions, 0);
  const topLevelDirs = [...new Set(paths.map((path) => (path.includes("/") ? path.split("/")[0]! : ".")))].sort();
  const distinctDirs = new Set(paths.map((path) => path.split("/").slice(0, -1).join("/") || ".")).size;
  const criticalPathMatches = paths.filter((path) => matchesAny(path, config.criticalPaths).length);
  const sharedDirMatches = paths.filter((path) => matchesAny(path, config.sharedDirs).length);
  const authorIsMaintainer = MAINTAINER_ASSOCIATIONS.has(pr.authorAssociation);

  const facts: TrustedFacts = {
    additions,
    deletions,
    filesChanged: files.length,
    filesAdded: files.filter((f) => f.status === "added").length,
    filesDeleted: files.filter((f) => f.status === "deleted").length,
    filesRenamed: files.filter((f) => f.status === "renamed").length,
    topLevelDirs,
    distinctDirs,
    testsChanged: paths.some(isTest),
    docsOnly: paths.length > 0 && paths.every(isDocs),
    criticalPathMatches,
    sharedDirMatches,
    authorPriorMergedPrs: priorMerged,
    authorIsMaintainer,
  };

  const title = titleType(pr.title);
  const changed = additions + deletions;
  const features: Record<string, number> = {
    log_additions: Math.log1p(additions),
    log_deletions: Math.log1p(deletions),
    log_files: Math.log1p(files.length),
    log_distinct_dirs: Math.log1p(distinctDirs),
    top_level_dirs: topLevelDirs.length,
    test_line_share: changed ? testLines / changed : 0,
    tests_changed: Number(facts.testsChanged),
    docs_only: Number(facts.docsOnly),
    touches_lib: Number(paths.some((path) => path.startsWith("lib/"))),
    touches_rules: Number(paths.some((path) => path.startsWith("lib/rules/"))),
    critical_files: Math.log1p(criticalPathMatches.length),
    shared_files: Math.log1p(sharedDirMatches.length),
    log_files_added: Math.log1p(facts.filesAdded),
    files_deleted: Math.log1p(facts.filesDeleted),
    files_renamed: Math.log1p(facts.filesRenamed),
    is_maintainer: Number(authorIsMaintainer),
    log_prior_merged: Math.log1p(priorMerged ?? 0),
    log_body_length: Math.log1p(pr.body.length),
    title_breaking: Number(title.breaking),
    ...Object.fromEntries(TITLE_TYPES.map((type) => [`title_${type}`, Number(title.type === type)])),
  };

  return {
    number: pr.number,
    createdAt: pr.createdAt,
    features,
    facts,
    floor: computeFloor({ pr, files, facts, diffSource, diffChars, diffIncomplete, config }),
    diffSource,
  };
}
