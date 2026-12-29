import { LARGE_PR_FILES } from "./commented-files.ts";
import type { GitHubClient } from "./github.ts";
import { median } from "./metrics.ts";
import { isBot } from "./mine.ts";
import { dataPaths, exists, readJson, writeJson, type RepoRef } from "./store.ts";

/**
 * Screening answers "is this repository worth mining?" from a sample of its
 * recent merged PRs, before any diff is fetched. Per-file flags can only be
 * measured on PRs that touch several files and where a person started a
 * review thread, so those are the numbers it reports, with the file types
 * involved.
 */

/** The most changed files and review threads read per PR. Screening is an estimate, so the rest are not paged through. */
const SCREEN_LIMIT = 100;

const SCREEN_QUERY = `
query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, orderBy: {field: CREATED_AT, direction: DESC}, first: 25, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number createdAt changedFiles
        author { login __typename }
        files(first: ${SCREEN_LIMIT}) { nodes { path } }
        reviewThreads(first: ${SCREEN_LIMIT}) {
          nodes {
            path
            comments(first: 1) { nodes { author { login __typename } } }
          }
        }
      }
    }
  }
}`;

interface Actor {
  login: string;
  __typename: string;
}

interface ScreenNode {
  number: number;
  createdAt: string;
  changedFiles: number;
  author: Actor | null;
  files: { nodes: { path: string }[] } | null;
  reviewThreads: { nodes: { path: string; comments: { nodes: { author: Actor | null }[] } }[] };
}

interface ScreenPage {
  repository: { pullRequests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ScreenNode[] } };
}

export interface ScreenedThread {
  path: string;
  startedBy: string;
  startedByBot: boolean;
}

export interface ScreenedPr {
  number: number;
  createdAt: string;
  author: string;
  authorIsBot: boolean;
  /** GitHub's count of changed files, which can exceed `paths.length`. */
  changedFiles: number;
  /** The first 100 changed paths. */
  paths: string[];
  /** The first 100 review threads. */
  threads: ScreenedThread[];
}

export function toScreenedPr(node: ScreenNode): ScreenedPr {
  return {
    number: node.number,
    createdAt: node.createdAt,
    author: node.author?.login ?? "ghost",
    authorIsBot: isBot(node.author),
    changedFiles: node.changedFiles,
    paths: (node.files?.nodes ?? []).map((file) => file.path),
    threads: node.reviewThreads.nodes.map((thread) => {
      const starter = thread.comments.nodes[0]?.author ?? null;
      return { path: thread.path, startedBy: starter?.login ?? "ghost", startedByBot: isBot(starter) };
    }),
  };
}

/** The newest `limit` merged PRs of a repository, cached in its data folder. */
export async function screenRepo(client: GitHubClient, repo: RepoRef, limit: number): Promise<ScreenedPr[]> {
  const path = dataPaths(repo).screen;
  if (await exists(path)) {
    const cached = await readJson<ScreenedPr[]>(path);
    if (cached.length >= limit) return cached.slice(0, limit);
  }
  const prs: ScreenedPr[] = [];
  let after: string | null = null;
  while (prs.length < limit) {
    const page: ScreenPage = await client.graphql<ScreenPage>(SCREEN_QUERY, { owner: repo.owner, name: repo.name, after });
    const { nodes, pageInfo } = page.repository.pullRequests;
    prs.push(...nodes.map(toScreenedPr));
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  const sample = prs.slice(0, limit);
  await writeJson(path, sample);
  return sample;
}

/** The file types the screen tells apart, in the order the table shows them. */
export const FILE_KINDS = ["markup", "styles", "component", "typescript", "javascript", "go", "rust", "docs", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const EXTENSIONS: Record<Exclude<FileKind, "other">, string[]> = {
  markup: ["html", "htm", "njk", "tmpl", "twig", "jinja", "jinja2", "j2", "ejs", "hbs", "handlebars", "erb", "liquid", "pug", "mustache"],
  styles: ["css", "scss", "sass", "less", "styl", "pcss"],
  // Single-file components hold markup, styles and script together.
  component: ["vue", "svelte", "astro"],
  typescript: ["ts", "tsx", "mts", "cts"],
  javascript: ["js", "jsx", "mjs", "cjs"],
  go: ["go"],
  rust: ["rs"],
  docs: ["md", "mdx", "markdown", "rst", "txt"],
};

const KIND_BY_EXTENSION = new Map(
  Object.entries(EXTENSIONS).flatMap(([kind, extensions]) => extensions.map((ext) => [ext, kind as FileKind] as const)),
);

export function fileKind(path: string): FileKind {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "other";
  return KIND_BY_EXTENSION.get(name.slice(dot + 1).toLowerCase()) ?? "other";
}

export interface ScreenSummary {
  sampled: number;
  /** PRs by people; every share below is of these. */
  humanAuthored: number;
  oldest: string | null;
  newest: string | null;
  humanPrsPerMonth: number;
  /** Share with at least LARGE_PR_FILES changed files. */
  large: number;
  /** Share where a person other than the author started a review thread. */
  reviewerThreads: number;
  /** Share where a bot started a review thread. */
  botThreads: number;
  /** PRs that are large and have a reviewer thread: the ones file flags can be measured on. */
  usable: number;
  usablePerMonth: number;
  /** Among usable PRs. */
  medianFiles: number;
  medianCommentedFiles: number;
  /** Share of changed files of each kind, across human-authored PRs. */
  changedByKind: Record<FileKind, number>;
  /** Share of the files reviewers started threads on, of each kind. */
  commentedByKind: Record<FileKind, number>;
  commentedFiles: number;
  /** PRs by people whose changed files or review threads were cut at the limit, so their numbers are incomplete. */
  truncated: number;
}

const DAYS_PER_MONTH = 30.44;

function shares(paths: readonly string[]): Record<FileKind, number> {
  const counts = Object.fromEntries(FILE_KINDS.map((kind) => [kind, 0])) as Record<FileKind, number>;
  for (const path of paths) counts[fileKind(path)]++;
  for (const kind of FILE_KINDS) counts[kind] = paths.length ? counts[kind] / paths.length : 0;
  return counts;
}

/** The distinct files where someone other than the author, and not a bot, started a thread. */
export function reviewerCommentedPaths(pr: ScreenedPr): string[] {
  return [...new Set(pr.threads.filter((t) => !t.startedByBot && t.startedBy !== pr.author).map((t) => t.path))];
}

export function summariseScreen(prs: readonly ScreenedPr[]): ScreenSummary {
  const human = prs.filter((pr) => !pr.authorIsBot);
  const dates = prs.map((pr) => pr.createdAt).sort();
  const oldest = dates[0] ?? null;
  const newest = dates.at(-1) ?? null;
  const months = oldest && newest ? Math.max((Date.parse(newest) - Date.parse(oldest)) / 86_400_000 / DAYS_PER_MONTH, 1 / DAYS_PER_MONTH) : 0;
  const share = (count: number) => (human.length ? count / human.length : 0);

  const commented = new Map(human.map((pr) => [pr.number, reviewerCommentedPaths(pr)]));
  const usable = human.filter((pr) => pr.changedFiles >= LARGE_PR_FILES && commented.get(pr.number)!.length > 0);
  const commentedPaths = human.flatMap((pr) => commented.get(pr.number)!);

  return {
    sampled: prs.length,
    humanAuthored: human.length,
    oldest,
    newest,
    humanPrsPerMonth: months ? human.length / months : 0,
    large: share(human.filter((pr) => pr.changedFiles >= LARGE_PR_FILES).length),
    reviewerThreads: share(human.filter((pr) => commented.get(pr.number)!.length > 0).length),
    botThreads: share(human.filter((pr) => pr.threads.some((t) => t.startedByBot)).length),
    usable: usable.length,
    usablePerMonth: months ? usable.length / months : 0,
    medianFiles: median(usable.map((pr) => pr.changedFiles)),
    medianCommentedFiles: median(usable.map((pr) => commented.get(pr.number)!.length)),
    changedByKind: shares(human.flatMap((pr) => pr.paths)),
    commentedByKind: shares(commentedPaths),
    commentedFiles: commentedPaths.length,
    truncated: human.filter((pr) => pr.changedFiles > SCREEN_LIMIT || pr.threads.length >= SCREEN_LIMIT).length,
  };
}

const pct = (x: number) => `${Math.round(100 * x)}%`;

/** Two Markdown tables: how much measurable review each repository has, and in which file types. */
export function renderScreen(rows: readonly { slug: string; summary: ScreenSummary }[]): string {
  const out: string[] = [];
  out.push(
    `Shares are of PRs written by people. "Large" means ${LARGE_PR_FILES} or more changed files. "Usable" PRs are large and have a review thread started by a person other than the author.`,
    "",
    "| Repository | Sampled | From | PRs/month | Large | Reviewer threads | Bot threads | Usable | Usable/month | Median files | Median commented |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const { slug, summary: s } of rows) {
    out.push(
      `| ${slug} | ${s.humanAuthored} of ${s.sampled} | ${s.oldest?.slice(0, 10) ?? "n/a"} | ${s.humanPrsPerMonth.toFixed(0)} | ${pct(s.large)} | ${pct(s.reviewerThreads)} | ${pct(s.botThreads)} | ${s.usable} | ${s.usablePerMonth.toFixed(1)} | ${s.medianFiles} | ${s.medianCommentedFiles} |`,
    );
  }
  for (const [title, pick] of [
    ["Changed files by type", (s: ScreenSummary) => s.changedByKind],
    ["Files reviewers started threads on, by type", (s: ScreenSummary) => s.commentedByKind],
  ] as const) {
    out.push("", `${title}:`, "", `| Repository | ${FILE_KINDS.join(" | ")} |`, `|---|${FILE_KINDS.map(() => "---").join("|")}|`);
    for (const { slug, summary } of rows) out.push(`| ${slug} | ${FILE_KINDS.map((kind) => pct(pick(summary)[kind])).join(" | ")} |`);
  }
  for (const { slug, summary } of rows.filter((row) => row.summary.truncated > 0)) {
    out.push(
      "",
      `${slug}: ${summary.truncated} of the sampled PRs have more than ${SCREEN_LIMIT} changed files or at least ${SCREEN_LIMIT} review threads. Only the first ${SCREEN_LIMIT} of each are counted.`,
    );
  }
  return out.join("\n");
}
