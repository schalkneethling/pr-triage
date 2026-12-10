import { DEFAULT_POLICY } from "../defaults.ts";
import type { PolicyConfig } from "../policy.ts";
import { DEFAULT_PATHS, type PathConfig } from "../repo-config.ts";

export interface ActionConfig {
  paths: PathConfig;
  policy: PolicyConfig;
  skipDrafts: boolean;
}

const PATH_KEYS = ["criticalPaths", "sharedDirs", "testPaths", "docsPaths", "protectedPaths"] as const;
const KNOWN_KEYS = new Set<string>([...PATH_KEYS, "reviewThreshold", "concernThreshold", "calibration", "skipDrafts"]);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const isProbability = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;

/**
 * Parse the repository's config file. Missing keys keep their defaults; the
 * config file itself always becomes a protected path, so a PR that edits the
 * thresholds always asks for human sign-off.
 */
export function parseConfig(text: string | null, configPath: string): { config: ActionConfig; warnings: string[] } {
  const warnings: string[] = [];
  let raw: Record<string, unknown> = {};
  if (text !== null) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      raw = parsed as Record<string, unknown>;
    } catch (error) {
      throw new ConfigError(`${configPath} is not a JSON object: ${(error as Error).message}`);
    }
  }
  for (const key of Object.keys(raw)) if (!KNOWN_KEYS.has(key)) warnings.push(`${configPath}: unknown key "${key}" ignored`);

  const paths: PathConfig = { ...DEFAULT_PATHS };
  for (const key of PATH_KEYS) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
      throw new ConfigError(`${configPath}: "${key}" must be an array of glob strings`);
    }
    paths[key] = value;
  }
  paths.protectedPaths = [...paths.protectedPaths, configPath];

  const policy: PolicyConfig = { ...DEFAULT_POLICY };
  for (const key of ["reviewThreshold", "concernThreshold"] as const) {
    if (raw[key] === undefined) continue;
    if (!isProbability(raw[key])) throw new ConfigError(`${configPath}: "${key}" must be a number from 0 to 1`);
    policy[key] = raw[key];
  }
  if (raw.calibration !== undefined) {
    const c = raw.calibration as { slope?: unknown; intercept?: unknown } | null;
    if (c === null) policy.calibration = null;
    else if (typeof c === "object" && typeof c.slope === "number" && typeof c.intercept === "number") {
      policy.calibration = { slope: c.slope, intercept: c.intercept };
    } else {
      throw new ConfigError(`${configPath}: "calibration" must be null or { "slope": number, "intercept": number }`);
    }
  }

  let skipDrafts = true;
  if (raw.skipDrafts !== undefined) {
    if (typeof raw.skipDrafts !== "boolean") throw new ConfigError(`${configPath}: "skipDrafts" must be true or false`);
    skipDrafts = raw.skipDrafts;
  }
  return { config: { paths, policy, skipDrafts }, warnings };
}
