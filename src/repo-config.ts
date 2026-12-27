/**
 * Trusted path context for one repository. The Action reads it from a config
 * file on the default branch; the harness fixes it per evaluated repository.
 */
export interface PathConfig {
  /** A match sets the potential-damage floor to high and requires human sign-off. */
  criticalPaths: string[];
  /** Shared code that many callers depend on, a blast-radius proxy. */
  sharedDirs: string[];
  testPaths: string[];
  docsPaths: string[];
  /**
   * Extra paths that always require human sign-off, on top of CI workflows,
   * CODEOWNERS and action metadata. The Action adds its own config file here.
   */
  protectedPaths: string[];
}

/** Generic defaults for repositories that set no paths of their own. */
export const DEFAULT_PATHS: PathConfig = {
  criticalPaths: [],
  sharedDirs: [],
  testPaths: ["test/**", "tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/fixtures/**"],
  docsPaths: ["docs/**", "**/*.md", "**/*.mdx", "**/*.markdown"],
  protectedPaths: [],
};

/** A repository evaluated by the harness. */
export interface RepoConfig extends PathConfig {
  owner: string;
  name: string;
  /** PRs created from this date feed the author-history feature only. */
  historySince: string;
  /** PRs created from this date are labelled and evaluated. */
  evalSince: string;
}

/**
 * eslint/eslint. The critical paths are a judgement call made for this
 * evaluation (the linter core, config loading, the public API and the CLI),
 * not a list the ESLint team publishes.
 */
export const eslintConfig: RepoConfig = {
  owner: "eslint",
  name: "eslint",
  historySince: "2022-01-01T00:00:00Z",
  evalSince: "2024-01-01T00:00:00Z",
  criticalPaths: [
    "lib/linter/**",
    "lib/config/**",
    "lib/eslint/**",
    "lib/languages/**",
    "lib/cli-engine/**",
    "lib/cli.js",
    "lib/api.js",
    "lib/options.js",
    "bin/**",
  ],
  sharedDirs: ["lib/shared/", "lib/services/", "lib/types/"],
  testPaths: ["tests/**", "**/*.test.js", "**/fixtures/**"],
  docsPaths: ["docs/**", "**/*.md", "**/*.markdown"],
  protectedPaths: [],
};

/**
 * A repository evaluated on the generic default paths, which is how a new
 * adopter of the Action starts.
 */
function onDefaultPaths(owner: string, name: string, historySince: string, evalSince: string): RepoConfig {
  return { owner, name, historySince, evalSince, ...DEFAULT_PATHS };
}

/**
 * Every repository the harness can evaluate. Beyond eslint, each was chosen
 * with `screen` for a file type eslint lacks. Evaluation windows are sized to
 * about 1,500 PRs written by people, eslint's size, so the busy repositories
 * have short windows and the quiet ones long windows. History starts six
 * months before evaluation for the three busy repositories and a year before
 * for the two quiet ones.
 */
export const REPOS: readonly RepoConfig[] = [
  eslintConfig,
  // HTML templates and Sass: two design systems, each small alone.
  onDefaultPaths("alphagov", "govuk-frontend", "2021-01-01T00:00:00Z", "2022-01-01T00:00:00Z"),
  onDefaultPaths("uswds", "uswds", "2019-01-01T00:00:00Z", "2020-01-01T00:00:00Z"),
  // TypeScript with some Sass, in a large application.
  onDefaultPaths("WordPress", "gutenberg", "2026-05-10T00:00:00Z", "2026-11-10T00:00:00Z"),
  // Go with HTML templates.
  onDefaultPaths("go-gitea", "gitea", "2026-01-15T00:00:00Z", "2026-07-15T00:00:00Z"),
  // Rust.
  onDefaultPaths("bevyengine", "bevy", "2025-10-20T00:00:00Z", "2026-04-20T00:00:00Z"),
];

const SLUG = /^([\w.-]+)\/([\w.-]+)$/;

/** Split "owner/name", or throw when the text is not a repository slug. */
export function parseSlug(slug: string): { owner: string; name: string } {
  const match = SLUG.exec(slug);
  if (!match) throw new Error(`"${slug}" is not a repository in the form owner/name.`);
  return { owner: match[1]!, name: match[2]! };
}

/** The evaluation config for "owner/name", or throw when the harness has none. */
export function repoConfig(slug: string): RepoConfig {
  const { owner, name } = parseSlug(slug);
  const found = REPOS.find((repo) => repo.owner === owner && repo.name === name);
  if (!found) {
    const known = REPOS.map((repo) => `${repo.owner}/${repo.name}`).join(", ");
    throw new Error(`No evaluation config for ${slug}. Add one to REPOS in src/repo-config.ts. Known: ${known}.`);
  }
  return found;
}
