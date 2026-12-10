import { mkdir, readFile, writeFile, appendFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";

export const DATA_DIR = process.env.PR_TRIAGE_DATA_DIR ?? join(import.meta.dirname, "..", "data");

export const paths = {
  prs: join(DATA_DIR, "prs.json"),
  diffIndex: join(DATA_DIR, "diffs.jsonl"),
  diff: (number: number) => join(DATA_DIR, "diffs", `${number}.diff`),
  labels: join(DATA_DIR, "labels.jsonl"),
  features: join(DATA_DIR, "features.jsonl"),
  decision: (model: string, promptVersion: string, number: number) =>
    join(DATA_DIR, "decisions", model, promptVersion, `${number}.json`),
  report: join(DATA_DIR, "report.md"),
  scores: join(DATA_DIR, "scores.jsonl"),
};

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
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
