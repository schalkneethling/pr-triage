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
  /** When the first such thread started, or null when there is none. It can be after the PR merged. */
  commentedAt: string | null;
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

/** The paths where someone other than the author, and not a bot, started a thread, each with when the first one started. */
export function reviewerThreadStarts(record: ReviewCommentRecord, prAuthor: string): Map<string, string> {
  const starts = new Map<string, string>();
  for (const comment of record.comments) {
    if (comment.inReplyToId !== null || comment.authorIsBot || comment.author === prAuthor) continue;
    const earliest = starts.get(comment.path);
    if (earliest === undefined || comment.createdAt < earliest) starts.set(comment.path, comment.createdAt);
  }
  return starts;
}

/** A renamed file counts as commented when the thread is on either of its names. */
export function markCommented(files: readonly DiffFile[], threadStarts: ReadonlyMap<string, string>): ChangedFile[] {
  return files.map((file) => {
    const starts = [file.path, file.previousPath]
      .map((path) => (path === null ? undefined : threadStarts.get(path)))
      .filter((start) => start !== undefined)
      .sort();
    return {
      path: file.path,
      previousPath: file.previousPath,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      commented: starts.length > 0,
      commentedAt: starts[0] ?? null,
    };
  });
}

/**
 * Whether a PR has what its ground truth needs: a diff, and every one of its
 * review comments. A record cut short is left out, because a thread that was
 * not fetched would make its file read as uncommented.
 */
export function hasGroundTruth(record: ReviewCommentRecord | undefined, diff: DiffRecord | undefined): boolean {
  return record !== undefined && !record.incomplete && diff !== undefined && diff.source !== "none";
}

/** File flags can be measured on a PR that is large and has at least one commented file. */
export function isUsable(pr: PrFiles): boolean {
  return pr.files.length >= LARGE_PR_FILES && pr.files.some((file) => file.commented);
}

/** Every evaluation PR that has both a cached diff and a complete review-comment record. */
export async function loadPrFiles(config: RepoConfig): Promise<PrFiles[]> {
  const paths = dataPaths(config);
  const prs = (await readJson<MinedPr[]>(paths.prs)).filter((pr) => isEvalCandidate(pr, config));
  const comments = new Map((await readJsonl<ReviewCommentRecord>(paths.reviewComments)).map((record) => [record.number, record]));
  const diffs = new Map((await readJsonl<DiffRecord>(paths.diffIndex)).map((record) => [record.number, record]));
  const result: PrFiles[] = [];
  for (const pr of prs) {
    const record = comments.get(pr.number);
    if (!record || !hasGroundTruth(record, diffs.get(pr.number))) continue;
    const files = parseUnifiedDiff(await readFile(paths.diff(pr.number), "utf8"));
    result.push({
      number: pr.number,
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt,
      files: markCommented(files, reviewerThreadStarts(record, pr.author)),
    });
  }
  return result;
}
