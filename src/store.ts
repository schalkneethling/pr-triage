import { mkdir, readFile, rename, rm, writeFile, appendFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Holds one folder per repository: `<root>/<owner>/<name>/`. */
export const DATA_ROOT = process.env.PR_TRIAGE_DATA_DIR ?? join(import.meta.dirname, "..", "data");

export interface RepoRef {
  owner: string;
  name: string;
}

/** The file-ordering report, which covers several repositories. */
export const FILE_ORDERINGS_REPORT = join(DATA_ROOT, "file-orderings.md");

/** The report on the decision model's per-file answers for one part of the date split. It also covers several repositories. */
export const fileDecisionsReport = (part: "calibration" | "test") => join(DATA_ROOT, `file-decisions-${part}.md`);

/** Where one repository's cached data lives. */
export function dataPaths(repo: RepoRef) {
  const dir = join(DATA_ROOT, repo.owner, repo.name);
  return {
    screen: join(dir, "screen.json"),
    prs: join(dir, "prs.json"),
    diffIndex: join(dir, "diffs.jsonl"),
    diff: (number: number) => join(dir, "diffs", `${number}.diff`),
    reviewComments: join(dir, "review-comments.jsonl"),
    labels: join(dir, "labels.jsonl"),
    features: join(dir, "features.jsonl"),
    decision: (model: string, promptVersion: string, number: number) =>
      join(dir, "decisions", model, promptVersion, `${number}.json`),
    decisionErrors: join(dir, "decision-errors.jsonl"),
    fileDecision: (model: string, promptVersion: string, variant: string, number: number) =>
      join(dir, "file-decisions", model, promptVersion, variant, `${number}.json`),
    fileDecisionErrors: join(dir, "file-decision-errors.jsonl"),
    report: join(dir, "report.md"),
    scores: join(dir, "scores.jsonl"),
  };
}

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes the whole file or none of it: the text goes to a temporary file that
 * takes the final name only once it is complete. Commands skip work whose
 * cache file exists, so a half-written file would be taken for a finished one.
 */
export async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function writeJsonl(path: string, rows: readonly unknown[]): Promise<void> {
  await writeText(path, rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
}

export async function appendJsonl(path: string, row: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(row)}\n`);
}

export async function readJsonl<T>(path: string): Promise<T[]> {
  if (!(await exists(path))) return [];
  const text = await readFile(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as T);
}
