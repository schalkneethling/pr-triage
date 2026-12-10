import { GitHubClient } from "../github.ts";
import { createSubqProvider, SNAP_MODEL } from "../providers/subq.ts";
import { ACTION_VERSION } from "../defaults.ts";
import { carryHistory, decodeData, findComment, writeComment } from "./comment.ts";
import { ConfigError, parseConfig } from "./config.ts";
import { fetchConfigText, type PullRequest } from "./pr-data.ts";
import { appendSummary, getInput, log, readEvent, setOutput } from "./runtime.ts";
import { triage } from "./triage.ts";

const SUPPORTED_EVENTS = new Set(["pull_request"]);

async function run(): Promise<void> {
  const event = readEvent();
  if (!SUPPORTED_EVENTS.has(event.name)) {
    throw new Error(`pr-triage runs on pull_request events, not "${event.name}".`);
  }
  const pr = event.payload.pull_request as PullRequest | undefined;
  if (!pr) throw new Error("The event payload has no pull_request.");
  const repo = pr.base.repo.full_name;

  if (pr.user.type === "Bot") {
    log.notice(`Skipping PR #${pr.number}: opened by the bot ${pr.user.login}.`);
    return;
  }
  if (pr.head.repo?.full_name !== repo) {
    log.notice(`Skipping PR #${pr.number}: PRs from forks are not supported yet.`);
    return;
  }
  const apiKey = getInput("subq-api-key");
  if (!apiKey) {
    log.warning("No SubQ API key is available, so the PR was not assessed. Dependabot PRs and fork PRs do not receive secrets.");
    return;
  }

  const client = new GitHubClient(getInput("github-token", { required: true }), {
    apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
    userAgent: `pr-triage/${ACTION_VERSION}`,
  });
  const configPath = getInput("config-path") || ".github/pr-triage.json";
  // Read from the default branch, so a PR cannot loosen its own assessment.
  const configText = await fetchConfigText(client, repo, configPath, pr.base.repo.default_branch);
  const { config, warnings } = parseConfig(configText, configPath);
  warnings.forEach(log.warning);
  if (pr.draft && config.skipDrafts) {
    log.notice(`Skipping draft PR #${pr.number}; it will be assessed when marked ready for review.`);
    return;
  }

  const provider = createSubqProvider({ apiKey, model: getInput("model") || SNAP_MODEL });
  const existing = await findComment(client, repo, pr.number);
  const history = carryHistory(existing ? decodeData(existing.body) : null, pr.head.sha);
  const result = await triage({ client, provider, repo, pr, config, history });
  const action = await writeComment(client, repo, pr.number, existing?.id ?? null, result.comment);

  const { verdict } = result;
  log.info(`PR #${pr.number}: comment ${action}. Human sign-off ${verdict.humanSignoff.recommended ? "recommended" : "not needed"}, review ${verdict.reviewNeeded.recommended ? "likely needed" : "unlikely needed"}, risk ${verdict.risk}, ${result.inputTokens} input tokens.`);
  if (verdict.modelError) log.warning(`Decision model failed: ${verdict.modelError}`);
  setOutput("human-signoff", String(verdict.humanSignoff.recommended));
  setOutput("review-needed", String(verdict.reviewNeeded.recommended));
  setOutput("review-probability", verdict.reviewNeeded.probability === null ? "" : verdict.reviewNeeded.probability.toFixed(4));
  setOutput("risk", verdict.risk);
  appendSummary(result.comment);
}

try {
  await run();
} catch (error) {
  log.error(error instanceof ConfigError ? error.message : `pr-triage failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
