import { readFile } from "node:fs/promises";
import { parseUnifiedDiff, type DiffFile, type FileStatus } from "./diff.ts";
import { isEvalCandidate } from "./labels.ts";
import type { RepoConfig } from "./repo-config.ts";
import { dataPaths, readJson, readJsonl } from "./store.ts";
import type { DiffRecord, MinedPr, ReviewCommentRecord } from "./types.ts";

/**
 * The ground truth for per-file flags: which files of a PR a reviewer started
 * an inline thread on. The files are those of the cached diff, the one the
 * first reviewer saw, so a file that only appeared in a later commit is not
 * counted even when it drew comments.
 */

export interface ChangedFile {
  path: string;
  previousPath: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  /** A person other than the author, and not a bot, started a review thread on it. */
  commented: boolean;
}

export interface PrFiles {
  number: number;
  createdAt: string;
  mergedAt: string;
  /** In the order of the diff, which is the order GitHub shows them in. */
  files: ChangedFile[];
}

/** A PR with this many changed files is large enough for file flags to matter. */
export const LARGE_PR_FILES = 5;

/** The paths where someone other than the author, and not a bot, started a thread. */
export function reviewerThreadPaths(record: ReviewCommentRecord, prAuthor: string): Set<string> {
  return new Set(
    record.comments
      .filter((comment) => comment.inReplyToId === null && !comment.authorIsBot && comment.author !== prAuthor)
      .map((comment) => comment.path),
  );
}

/** A renamed file counts as commented when the thread is on either of its names. */
export function markCommented(files: readonly DiffFile[], commentedPaths: ReadonlySet<string>): ChangedFile[] {
  return files.map((file) => ({
    path: file.path,
    previousPath: file.previousPath,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    commented: commentedPaths.has(file.path) || (file.previousPath !== null && commentedPaths.has(file.previousPath)),
  }));
}

/** File flags can be measured on a PR that is large and has at least one commented file. */
export function isUsable(pr: PrFiles): boolean {
  return pr.files.length >= LARGE_PR_FILES && pr.files.some((file) => file.commented);
}

/** Every evaluation PR that has both a cached diff and a review-comment record. */
export async function loadPrFiles(config: RepoConfig): Promise<PrFiles[]> {
  const paths = dataPaths(config);
  const prs = (await readJson<MinedPr[]>(paths.prs)).filter((pr) => isEvalCandidate(pr, config));
  const comments = new Map((await readJsonl<ReviewCommentRecord>(paths.reviewComments)).map((record) => [record.number, record]));
  const diffs = new Map((await readJsonl<DiffRecord>(paths.diffIndex)).map((record) => [record.number, record]));
  const result: PrFiles[] = [];
  for (const pr of prs) {
    const record = comments.get(pr.number);
    const diff = diffs.get(pr.number);
    if (!record || !diff || diff.source === "none") continue;
    const files = parseUnifiedDiff(await readFile(paths.diff(pr.number), "utf8"));
    result.push({
      number: pr.number,
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt,
      files: markCommented(files, reviewerThreadPaths(record, pr.author)),
    });
  }
  return result;
}
