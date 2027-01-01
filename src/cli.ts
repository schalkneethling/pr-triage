import { parseArgs } from "node:util";
import { FILE_VARIANTS, RequestBudget, runFileDecide, type FileVariant } from "./file-pipeline.ts";
import { runFileDecisionReport, runOrderings } from "./file-report.ts";
import { GitHubClient } from "./github.ts";
import { mine } from "./mine.ts";
import { runDecide, runFeatures, runLabel } from "./pipeline.ts";
import { createSubqProvider, SNAP_MODEL } from "./providers/subq.ts";
import { parseSlug, repoConfig, REPOS } from "./repo-config.ts";
import { runReport } from "./report.ts";
import { mineReviewComments } from "./review-comments.ts";
import { renderScreen, screenRepo, summariseScreen } from "./screen.ts";
import { fileDecisionsReport, FILE_ORDERINGS_REPORT, writeText } from "./store.ts";

const USAGE = `Usage: node src/cli.ts <command> [options]

Every command but screen, orderings, decide-files and report-files works
on one repository, chosen with --repo <owner/name> (default eslint/eslint),
and keeps its data in data/<owner>/<name>/.

Commands:
  screen     Sample recent merged PRs of the repositories named after it and
             print how much measurable review each has (needs GITHUB_TOKEN)
             --limit <n>        PRs to sample per repository (default 400)
  mine       Fetch merged PRs, reviews and diffs from GitHub (needs GITHUB_TOKEN)
  comments   Record which files drew inline review comments (needs GITHUB_TOKEN)
  label      Compute proxy labels from review history
  features   Compute features and rule floors from cached diffs
  decide     Ask Snap every question for each PR (needs SUBQ_API_KEY)
             --limit <n>        decide at most n PRs this run
             --concurrency <n>  requests in flight (default 4)
  report     Write report.md in the repository's data folder
             --target-recall <x>  recall the threshold must reach (default 0.8)
  orderings  Score file orderings that use no model against the files
             reviewers commented on, for the repositories named after it
             (default: all that have a config), and write data/file-orderings.md
  decide-files  Ask Snap two questions about each changed file, for the held-out
             PRs of the repositories named after it (default: all that have a
             config). Needs SUBQ_API_KEY, and each request costs money
             --variant <name>      whole-pr (one request per PR) or one-file
             --max-requests <n>    the most requests this run may send, retries
                                   included (required)
             --part <name>         calibration (default) or test
             --limit <n>           decide at most n PRs per repository
             --concurrency <n>     requests in flight (default 4)
  report-files  Score Snap's per-file answers against the orderings above and
             write data/file-decisions-<part>.md
             --part <name>         calibration (default) or test
             --variant <name>      score only whole-pr or one-file (default: the
                                   PRs that have answers in both)`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    repo: { type: "string", default: "eslint/eslint" },
    limit: { type: "string" },
    concurrency: { type: "string" },
    "target-recall": { type: "string" },
    variant: { type: "string" },
    "max-requests": { type: "string" },
    part: { type: "string", default: "calibration" },
  },
});

const github = () => new GitHubClient(process.env.GITHUB_TOKEN ?? "", { userAgent: "pr-triage-eval" });
const config = () => repoConfig(values.repo);
const configsNamed = (slugs: readonly string[]) => (slugs.length ? slugs.map(repoConfig) : REPOS);

/** The variant named with --variant, or undefined when the flag was left out. */
function namedVariant(): FileVariant | undefined {
  if (values.variant === undefined) return undefined;
  const variant = FILE_VARIANTS.find((candidate): candidate is FileVariant => candidate === values.variant);
  if (!variant) throw new Error(`--variant must be one of ${FILE_VARIANTS.join(", ")}, not "${values.variant}".`);
  return variant;
}

/** The held-out part to work on. The training part is never sent to the model. */
function heldOutPart(): "calibration" | "test" {
  if (values.part === "calibration" || values.part === "test") return values.part;
  throw new Error(`--part must be calibration or test, not "${values.part}".`);
}

switch (positionals[0]) {
  case "screen": {
    const slugs = positionals.slice(1);
    if (!slugs.length) throw new Error("screen needs at least one repository, for example: screen eslint/eslint");
    const client = github();
    const rows = [];
    for (const slug of slugs) {
      const prs = await screenRepo(client, parseSlug(slug), values.limit ? Number(values.limit) : 400);
      rows.push({ slug, summary: summariseScreen(prs) });
      console.error(`screened ${slug}: ${prs.length} PRs`);
    }
    console.log(renderScreen(rows));
    break;
  }
  case "mine":
    await mine(github(), config());
    break;
  case "comments":
    await mineReviewComments(github(), config());
    break;
  case "label":
    await runLabel(config());
    break;
  case "features":
    await runFeatures(config());
    break;
  case "decide":
    await runDecide(createSubqProvider({ apiKey: process.env.SUBQ_API_KEY ?? "" }), config(), {
      ...(values.limit ? { limit: Number(values.limit) } : {}),
      ...(values.concurrency ? { concurrency: Number(values.concurrency) } : {}),
    });
    break;
  case "report":
    console.log(
      await runReport(config(), SNAP_MODEL, values["target-recall"] ? { targetRecall: Number(values["target-recall"]) } : {}),
    );
    break;
  case "orderings": {
    const report = await runOrderings(configsNamed(positionals.slice(1)));
    await writeText(FILE_ORDERINGS_REPORT, `${report}\n`);
    console.log(report);
    break;
  }
  case "decide-files": {
    const variant = namedVariant();
    if (!variant) throw new Error(`--variant is required: one of ${FILE_VARIANTS.join(", ")}.`);
    const maxRequests = Number(values["max-requests"]);
    if (!Number.isInteger(maxRequests) || maxRequests < 1) {
      throw new Error("--max-requests is required: the most requests this run may send, as a whole number.");
    }
    const budget = new RequestBudget(maxRequests);
    // A PR's answers are stored only when all its requests succeed, so wait out rate limits for longer than the default.
    // Every retry is a request too, so the provider charges it to the same budget.
    const provider = createSubqProvider({ apiKey: process.env.SUBQ_API_KEY ?? "", attempts: 10, beforeAttempt: budget.chargeAttempt });
    await runFileDecide(provider, configsNamed(positionals.slice(1)), {
      part: heldOutPart(),
      variant,
      budget,
      ...(values.limit ? { limit: Number(values.limit) } : {}),
      ...(values.concurrency ? { concurrency: Number(values.concurrency) } : {}),
    });
    break;
  }
  case "report-files": {
    const part = heldOutPart();
    const variant = namedVariant();
    const report = await runFileDecisionReport(configsNamed(positionals.slice(1)), SNAP_MODEL, part, variant ? [variant] : FILE_VARIANTS);
    await writeText(fileDecisionsReport(part), `${report}\n`);
    console.log(report);
    break;
  }
  default:
    console.error(USAGE);
    process.exitCode = 1;
}
