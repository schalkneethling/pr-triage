import { parseArgs } from "node:util";
import { GitHubClient } from "./github.ts";
import { mine } from "./mine.ts";
import { runDecide, runFeatures, runLabel } from "./pipeline.ts";
import { createSubqProvider, SNAP_MODEL } from "./providers/subq.ts";
import { eslintConfig } from "./repo-config.ts";
import { runReport } from "./report.ts";

const USAGE = `Usage: node src/cli.ts <command> [options]

Commands:
  mine       Fetch merged PRs, reviews and diffs from GitHub (needs GITHUB_TOKEN)
  label      Compute proxy labels from review history
  features   Compute features and rule floors from cached diffs
  decide     Ask Snap every question for each PR (needs SUBQ_API_KEY)
             --limit <n>        decide at most n PRs this run
             --concurrency <n>  requests in flight (default 4)
  report     Write data/report.md
             --target-recall <x>  recall the threshold must reach (default 0.8)`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    limit: { type: "string" },
    concurrency: { type: "string" },
    "target-recall": { type: "string" },
  },
});

const config = eslintConfig;

switch (positionals[0]) {
  case "mine":
    await mine(new GitHubClient(process.env.GITHUB_TOKEN ?? "", { userAgent: "pr-triage-eval" }), config);
    break;
  case "label":
    await runLabel(config);
    break;
  case "features":
    await runFeatures(config);
    break;
  case "decide":
    await runDecide(createSubqProvider({ apiKey: process.env.SUBQ_API_KEY ?? "" }), config, {
      ...(values.limit ? { limit: Number(values.limit) } : {}),
      ...(values.concurrency ? { concurrency: Number(values.concurrency) } : {}),
    });
    break;
  case "report":
    console.log(
      await runReport(SNAP_MODEL, values["target-recall"] ? { targetRecall: Number(values["target-recall"]) } : {}),
    );
    break;
  default:
    console.error(USAGE);
    process.exitCode = 1;
}
