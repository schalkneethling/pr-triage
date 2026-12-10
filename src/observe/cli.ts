/**
 * The observation log: what pr-triage said on your PRs, what happened, and
 * your judgment of each verdict. Kept in observations/log.json, which git
 * ignores, so notes about PRs stay on this machine.
 *
 *   npm run observe -- collect [owner/repo ...] [--since 2026-12-01]
 *   npm run observe -- judge owner/repo#331 --signoff right --review unsure --checks-sufficient no --wrong-reason dependencies --note "..."
 *   npm run observe -- list
 *   npm run observe -- summary
 *
 * Human sign-off is judged on the latest verdict, which covers the version
 * that merges. Review needed is judged on the first verdict, made before any
 * fixes from review.
 */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { GitHubClient } from "../github.ts";
import { exists, readJson, writeJson } from "../store.ts";
import { collectRepo } from "./collect.ts";
import { BATCH_SIZE, describeCi, emptyJudgment, mergeObservation, summarise, type Answer, type Call, type ObservationLog } from "./log.ts";

const LOG_PATH = process.env.PR_TRIAGE_OBSERVATIONS ?? join(import.meta.dirname, "..", "..", "observations", "log.json");
const CALLS = new Set(["right", "wrong", "unsure"]);
const ANSWERS = new Set(["yes", "no", "unsure"]);

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    since: { type: "string", default: "2026-12-01T00:00:00Z" },
    signoff: { type: "string" },
    review: { type: "string" },
    "checks-sufficient": { type: "string" },
    "wrong-reason": { type: "string", multiple: true },
    "missing-reason": { type: "string", multiple: true },
    note: { type: "string" },
  },
});

async function load(): Promise<ObservationLog> {
  return (await exists(LOG_PATH)) ? readJson<ObservationLog>(LOG_PATH) : { repos: [], observations: [] };
}

function parseCall(name: string, value: string | undefined): Call | undefined {
  if (value === undefined) return undefined;
  if (!CALLS.has(value)) throw new Error(`--${name} must be right, wrong or unsure`);
  return value as Call;
}

function parseAnswer(name: string, value: string | undefined): Answer | undefined {
  if (value === undefined) return undefined;
  if (!ANSWERS.has(value)) throw new Error(`--${name} must be yes, no or unsure`);
  return value as Answer;
}

/** Accept a PR URL or owner/repo#number. */
function parsePrRef(ref: string): { repo: string; number: number } {
  const match = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(ref) ?? /^([^/\s]+\/[^#\s]+)#(\d+)$/.exec(ref);
  if (!match) throw new Error(`Not a PR reference: ${ref}. Use a PR URL or owner/repo#number.`);
  return { repo: match[1]!, number: Number(match[2]) };
}

const [command, ...args] = positionals;
let log = await load();

switch (command) {
  case "collect": {
    log.repos = [...new Set([...log.repos, ...args])];
    if (!log.repos.length) throw new Error("Name at least one repository: npm run observe -- collect owner/repo");
    const client = new GitHubClient(process.env.GITHUB_TOKEN ?? "", { userAgent: "pr-triage-observe" });
    for (const repo of log.repos) {
      const found = await collectRepo(client, repo, values.since);
      for (const observation of found) log = mergeObservation(log, observation);
      console.log(`${repo}: ${found.length} assessed PR${found.length === 1 ? "" : "s"}`);
    }
    await writeJson(LOG_PATH, log);
    break;
  }
  case "judge": {
    const { repo, number } = parsePrRef(args[0] ?? "");
    const observation = log.observations.find((o) => o.repo === repo && o.number === number);
    if (!observation) throw new Error(`${repo}#${number} is not in the log yet. Run collect first.`);
    const j = (observation.judgment = { ...emptyJudgment(), ...observation.judgment });
    j.checksSufficient = parseAnswer("checks-sufficient", values["checks-sufficient"]) ?? j.checksSufficient;
    j.signoff = parseCall("signoff", values.signoff) ?? j.signoff;
    j.review = parseCall("review", values.review) ?? j.review;
    if (values["wrong-reason"]) j.wrongReasons = values["wrong-reason"];
    if (values["missing-reason"]) j.missingReasons = values["missing-reason"];
    if (values.note !== undefined) j.note = values.note;
    j.judgedHeadSha = observation.headSha;
    j.judgedAt = new Date().toISOString();
    await writeJson(LOG_PATH, log);
    console.log(`Judged ${repo}#${number}: sign-off ${j.signoff ?? "-"}, review ${j.review ?? "-"}, checks sufficient ${j.checksSufficient ?? "-"}${j.wrongReasons.length ? `, wrong reasons ${j.wrongReasons.join(", ")}` : ""}.`);
    break;
  }
  case "list": {
    console.log("| PR | Sign-off (latest) | Review needed (first) | Reasons | Checks on latest commit | Outcome | Judged |");
    console.log("|---|---|---|---|---|---|---|");
    for (const o of log.observations) {
      const v = o.verdict;
      const f = o.first;
      const review = f.reviewedBefore
        ? "n/a: reviewed before first run"
        : `${f.reviewNeeded ? "likely" : "unlikely"}${f.reviewProbability === null ? "" : ` ${Math.round(100 * f.reviewProbability)}%`}${o.assessments > 1 ? ` (${o.assessments} runs)` : ""}`;
      const outcome = `${o.outcome.state}, ${o.outcome.reviews} reviews${o.outcome.changesRequested ? ", changes requested" : ""}, +${o.outcome.commitsAfterAssessment ?? "?"} commits`;
      const judged = o.judgment.judgedAt
        ? `sign-off ${o.judgment.signoff ?? "-"}, review ${o.judgment.review ?? "-"}, checks sufficient ${o.judgment.checksSufficient ?? "-"}`
        : "not yet";
      console.log(`| ${o.repo}#${o.number} | ${v.humanSignoff ? "yes" : "no"} | ${review} | ${v.signoffReasons.map((r) => r.split(":")[0]).join(", ") || "-"} | ${describeCi(o.ci)} | ${outcome} | ${judged} |`);
    }
    break;
  }
  case "summary": {
    const s = summarise(log);
    console.log(`Judged ${s.judged} of ${BATCH_SIZE} PRs needed for a batch${s.ready ? ": ready to review changes." : "."}`);
    if (s.versions.length > 1) console.log(`Warning: the log mixes versions (${s.versions.join("; ")}).`);
    if (s.stale.length) console.log(`Judgments made before a later push (judge again): ${s.stale.join(", ")}`);
    console.log("\nRule misfires (change a rule at 2 or more):");
    if (!s.misfires.length) console.log("  none");
    for (const m of s.misfires) console.log(`  ${m.code}: ${m.count}${m.triggered ? "  <- meets the trigger" : ""}`);
    console.log("\nWrong verdicts (change a threshold or question at 3 or more in one direction):");
    for (const v of s.verdicts) console.log(`  ${v.verdict}, ${v.direction}: ${v.count}${v.triggered ? "  <- meets the trigger" : ""}`);
    const c = s.checks;
    console.log(`\nWould passing checks have been enough to skip sign-off? (no trigger; informs a later rule)`);
    console.log(`  yes: ${c.yes.length}, no: ${c.no}, unsure: ${c.unsure}, not answered: ${c.unanswered}`);
    for (const line of c.yes) console.log(`  yes on ${line}`);
    if (s.missing.length) console.log(`\nMissing reasons you noted:\n${s.missing.map((m) => `  ${m}`).join("\n")}`);
    break;
  }
  default:
    console.error("Usage: npm run observe -- collect [owner/repo ...] | judge <pr> [options] | list | summary");
    process.exitCode = 1;
}
