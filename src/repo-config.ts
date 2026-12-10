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
