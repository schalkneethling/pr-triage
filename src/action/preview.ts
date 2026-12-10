/**
 * Run the Action's assessment against any PR you can read and print the
 * comment it would post, without posting anything.
 *
 *   npm run preview -- eslint/eslint 20000
 */
import { parseArgs } from "node:util";
import { GitHubClient } from "../github.ts";
import { createSubqProvider } from "../providers/subq.ts";
import { parseConfig } from "./config.ts";
import { fetchConfigText, type PullRequest } from "./pr-data.ts";
import { triage } from "./triage.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { config: { type: "string" } } });
const [repo, number] = positionals;
if (!repo || !number || !/^\d+$/.test(number)) {
  console.error("Usage: npm run preview -- <owner/repo> <pr-number> [--config <path>]");
  process.exit(1);
}

const client = new GitHubClient(process.env.GITHUB_TOKEN ?? "", { userAgent: "pr-triage-preview" });
const pr = await client.getJson<PullRequest>(`/repos/${repo}/pulls/${number}`);
const configPath = values.config ?? ".github/pr-triage.json";
const { config, warnings } = parseConfig(await fetchConfigText(client, repo, configPath, pr.base.repo.default_branch), configPath);
warnings.forEach((w) => console.error(`warning: ${w}`));
const result = await triage({ client, provider: createSubqProvider({ apiKey: process.env.SUBQ_API_KEY ?? "" }), repo, pr, config });
console.log(result.comment);
console.error(`\n${result.inputTokens} input tokens${result.truncated ? ", diff truncated" : ""}`);
