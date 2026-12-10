import { HttpError, type GitHubClient } from "../github.ts";

/** The fields of a `pull_request` webhook payload (or REST PR object) the Action reads. */
export interface PullRequest {
  number: number;
  title: string;
  body: string | null;
  draft?: boolean;
  created_at: string;
  author_association: string;
  user: { login: string; type: string };
  head: { sha: string; repo: { full_name: string } | null };
  base: { repo: { full_name: string; default_branch: string } };
}

export interface FetchedDiff {
  text: string;
  source: "head" | "files-api";
  /** Files whose patch GitHub omitted (binary or too large), only with the files API. */
  missingPatches: string[];
}

interface PullFile {
  filename: string;
  previous_filename?: string;
  status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
  patch?: string;
}

const MAX_FILE_PAGES = 30; // 30 pages of 100: the files API's 3,000-file cap

/** Rebuild a unified diff from the files API, which works when the diff endpoint returns 406. */
export function diffFromFiles(files: readonly PullFile[]): { text: string; missingPatches: string[] } {
  const missingPatches: string[] = [];
  const sections = files.map((file) => {
    const from = file.previous_filename ?? file.filename;
    const header = [`diff --git a/${from} b/${file.filename}`];
    if (file.status === "added") header.push("new file mode 100644");
    if (file.status === "removed") header.push("deleted file mode 100644");
    if (file.status === "renamed") header.push(`rename from ${from}`, `rename to ${file.filename}`);
    if (file.patch === undefined) {
      missingPatches.push(file.filename);
      return `${header.join("\n")}\n`;
    }
    return `${header.join("\n")}\n--- a/${from}\n+++ b/${file.filename}\n${file.patch}\n`;
  });
  return { text: sections.join(""), missingPatches };
}

export async function fetchDiff(client: GitHubClient, repo: string, number: number): Promise<FetchedDiff> {
  try {
    const text = await client.getText(`/repos/${repo}/pulls/${number}`, "application/vnd.github.diff");
    return { text, source: "head", missingPatches: [] };
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 406)) throw error;
  }
  const files: PullFile[] = [];
  for (let page = 1; page <= MAX_FILE_PAGES; page++) {
    const batch = await client.getJson<PullFile[]>(`/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  const { text, missingPatches } = diffFromFiles(files);
  return { text, source: "files-api", missingPatches };
}

/** Merged PRs by `login` in `repo`, or null when the search API does not answer. */
export async function fetchPriorMergedCount(client: GitHubClient, repo: string, login: string, before: string): Promise<number | null> {
  const query = `repo:${repo} is:pr is:merged author:${login} merged:<${before}`;
  try {
    const result = await client.getJson<{ total_count: number }>(`/search/issues?q=${encodeURIComponent(query)}&per_page=1`);
    return result.total_count;
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

/** The config file's text on the default branch, or null when it does not exist. */
export async function fetchConfigText(client: GitHubClient, repo: string, path: string, ref: string): Promise<string | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  try {
    return await client.getText(`/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, "application/vnd.github.raw+json");
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}
