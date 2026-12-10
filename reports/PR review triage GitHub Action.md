# Ship PR triage as an advisory Action

Build it as a JavaScript GitHub Action, run on `node24`, that reads the pull request (PR) through GitHub's REST API, never checks out PR code, and posts one sticky advisory comment. Deterministic rules set a floor that the decision model can raise but never lower. Risk is reported as three separate factors, blast radius, behavioural complexity and potential damage, rather than one level, because a reviewer can act on each factor but not on a bare "medium". That shape fits your first scope (same-repository PRs in private repositories) with a single `pull_request` workflow, and it leaves a clean path to fork PRs later through a two-workflow `pull_request` → `workflow_run` split, which matters because GitHub has blocked `pull_request_target` by default in public repositories since 2026-12-02. Use SubQ Snap 1.3 as the default decision model and TypeSafe Jev 1.14 as the alternative: both expose the same "System One" request and answer contract, so one adapter port covers both, plus a third compatible provider (Telnyx). Claude writes the "why" as a separate, optional, non-fatal step, defaulting to Haiku 5.5 with Sonnet 5.5 as a configurable upgrade, and its prose can never change the posted outcome. In CI, keys belong in GitHub's encrypted secrets; Varlock with 1Password desktop-app sign-in covers local development without any 1Password service account. Two products sit close. Anthropic's Claude Approvals enforces approval policy with Claude-only classifiers on Team and Enterprise plans. Qodo's Merge Risk already rates every PR on the same three factors this report recommends. So your tool fills a real but narrow gap: a bring-your-own-key, provider-neutral advisory signal built around a calibrated probability. Whether that probability is accurate on code is unproven for both vendors, so the first deliverable is an evaluation on your own PR history, not the Action.

## Recommendations at a glance

| Decision | Recommendation | Main reason |
|---|---|---|
| Packaging | JavaScript Action (`node24`, bundled to one file), plus a local command-line harness for development and evaluation | Runs on every runner OS, no hosting, keys stay with the repository owner |
| v1 trigger | `pull_request` (same-repository PRs, private repos) | Same-repo PRs receive secrets; no checkout means no pwn-request vector |
| Fork PRs (later) | `pull_request` (unprivileged) → `workflow_run` (privileged, reads PR by head SHA via API) | `pull_request_target` now needs an admin policy change on public repos |
| Decision model | Snap 1.3 default, Jev 1.14 alternative, behind one port | Same contract; Snap has 6x the context and self-serve zero data retention |
| Outcome policy | Rules set a floor; model may only raise it; errors default to "review recommended" | A prompt injection can at worst remove an optional review |
| Risk model | Three factor scores (blast radius, behavioural complexity, potential damage) plus an irreversibility question; overall level driven by the calibrated probability and consequence floors | A single "medium" gives a reviewer nothing to act on |
| Explanation | Optional, non-fatal; Haiku 5.5 default, Sonnet 5.5 upgrade; quotes verified in code | Explanation is decoration; the decision is the product |
| Output | One sticky comment (plus optional labels), `pull-requests: write` only | Advisory; gating stays with branch protection and CODEOWNERS |
| CI secrets | GitHub encrypted secrets, passed as action inputs | A 1Password token would itself be a GitHub secret, so it adds a hop, not protection |
| Local secrets | Varlock + 1Password desktop-app auth (`allowAppAuth=forEnv(dev)`) | No service account needed on your machine |
| Accuracy | Labelled evaluation set, feature-only baseline, per-repo calibration, shadow mode | Neither vendor publishes calibration data on code |

**How to read this report.** Sentences with a source link are documented facts. Sentences marked **Recommendation** or **Inference** are reasoning from those facts. **Unverified** marks claims the research could not confirm, and **Time-sensitive** marks facts likely to change within weeks. All code is a sketch based on the research notes, not tested code.

## Claude Approvals enforces policy; your tool would estimate need

Claude Approvals is the closest prior art, but it solves a neighbouring problem. It is a GitHub check, driven by a policy file in the repository, that reports how many people still have to approve each changed path and whether Claude may approve ([Claude Approvals docs](https://code.claude.com/docs/en/approvals)). It is one of three "Claude Ship" agents, alongside Code Review and PR Steward ([Claude Ship docs](https://code.claude.com/docs/en/claude-ship.md)). Secondary coverage dates the Claude Ship beta to 2026-11-23, which is **unverified** on an Anthropic page ([The New Stack](https://thenewstack.io/anthropic-claude-ship-approvals/)).

Its custom classifiers come close to your idea. A team writes a `.claude/classifiers/<name>/def.yml` that asks Claude a question, and a policy rule reads the answer, for example `repo/change_risk = low` ([Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)). But the answers are only words (unordered or ordered) or whole numbers, with no free text and no probability, and the model must be a Claude model ([Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)).

Three constraints put it out of reach for part of your audience. **It runs as a Claude Code cloud session on Anthropic's infrastructure, billed to the organization's usage credits** ([Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)). **It is a public beta for Team and Enterprise plans only**, and it is unavailable to organizations on zero data retention (ZDR), HIPAA (the US health-data law) configuration, or customer-managed encryption keys (CMEK) ([Claude Approvals docs](https://code.claude.com/docs/en/approvals)). And its rule conditions cannot read CI results, PR titles, or labels; the documented facts cover files, diff lines, authors, approvers, and the base branch ([Claude Approvals docs](https://code.claude.com/docs/en/approvals); [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)).

**Inference:** that last point means your tool cannot feed a Claude Approvals rule directly, for example by setting a label it reads. The two would sit side by side: Claude Approvals enforces, your tool advises. I found no public source on how Anthropic's own teams use classifiers internally.

### Qodo's Merge Risk already ships the three-factor model

Qodo's founder, Itamar Friedman, argues that "should this merge?" is a different question from "what is wrong with this code?", because a review can find no defects and still approve a risky change ([Should This Merge?, AI Engineer, 2026-12-04](https://www.youtube.com/watch?v=u97zh6Rx8to)). He splits merge risk into three factors that he calls orthogonal, meaning each varies independently of the others:

| Factor | What it asks | His example |
|---|---|---|
| Blast radius | How far could a failure reach? | A change to a shared library many components call |
| Behavioural complexity | How hard is the changed behaviour to reason about? Size correlates with it but is not the same. | A small change to concurrency or ordering |
| Potential damage | How bad would a failure be, and can it be undone? He calls a change that cannot be undone a "one-way door". | A database migration; code that handles transactions |

He then routes PRs into three lanes: low risk is auto-approved, medium goes to a human reviewer, and high goes to a reviewer plus a review of the plan or specification behind it. Two further points from the talk matter here. He treats an unknown result as high risk. And he warns against a coding agent scoring its own change in the same session, because models lean toward agreeing with what is already in the session; he cites no specific study.

Qodo's documentation shows the model is shipping. From version 3.3, Merge Risk replaces Qodo's earlier blast-radius label and rates each PR Low, Medium or High from those three factors, with an explanation per factor, supporting evidence and areas to investigate. It is enabled by default, re-assesses on every push, and runs on GitHub, GitLab and Azure DevOps ([Qodo Merge Risk docs](https://docs.qodo.ai/code-review/assess-risk-with-blast-radius.md)). Its Auto Approval Workflows, in beta since 2026-11-18, approve as `qodo-bot` when findings, blast radius and team rules allow. They never approve guarded paths or authors, and they withdraw approval when a new commit no longer qualifies ([Qodo blog](https://qodo.ai/blog/introducing-auto-approval-workflows-and-agent-session-review)). The docs configure Merge Risk through a `[pr_risk]` section of `.pr_agent.toml`, but they do not say whether it runs on the open-source PR-Agent with your own model key, which is **unverified**. Neither the talk nor the docs present accuracy data, and the talk is a vendor presentation.

**Recommendation:** adopt the three factors, the "unknown means high risk" rule, an explanation sentence per factor, and re-assessment on every push; the sections below show where each lands. Scoring with a separate decision model also answers his self-scoring concern, because Snap or Jev never shares a session with the agent that wrote the code. Leave out the auto-approval lane, because your scope is advisory, and leave out his "work package" scoring of related PRs across repositories, because it needs state across PRs that a first version does not have.

### The rest of the market splits into rule engines, review bots, and small risk-score Actions

| Tool | What it outputs | How it decides | Model choice / hosting |
|---|---|---|---|
| Claude Approvals | Check status, reasons comment, optional approving review | Policy file plus Claude classifiers (words or whole numbers) | Claude only; Anthropic cloud; Team/Enterprise |
| LinearB gitStream | Auto-approve, labels, estimated review time | Deterministic conditions in a repo config ([gitStream](https://docs.gitstream.cm/automations/automation-library/)) | No model needed |
| CodeRabbit | Merge risk and security risk on a 5-level scale; auto-approve under a ceiling ([CodeRabbit](https://docs.coderabbit.ai/pr-reviews/approval-risk-limits.md)) | Large language model (LLM) review | Software as a service (SaaS) |
| Greptile | Confidence score out of 5 plus risk ceiling for auto-approve (beta) ([Greptile](https://www.greptile.com/docs/code-review/auto-approve-prs)) | LLM review | SaaS |
| GitHub Copilot code review | Review comments plus an "approval assessment"; about $0.25 to $10 per review ([GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/code-review)) | LLM review | GitHub-hosted |
| Qodo PR-Agent | PR type, labels, review effort 1–5 ([Qodo](https://docs.qodo.ai/v1/tools/tools-list/review.md)) | LLM | Open source, self-hostable ([README](https://raw.githubusercontent.com/qodo-ai/pr-agent/main/README.md)) |
| Qodo Merge Risk | Low/Medium/High from blast radius, behavioural complexity and potential damage, with per-factor explanations; optional auto-approval (beta) ([Merge Risk docs](https://docs.qodo.ai/code-review/assess-risk-with-blast-radius.md)) | LLM review of the full PR, re-assessed on every push | Qodo service; own-key support unverified |
| opendrs | 0–1 risk score, tiers, auto-approve off by default ([opendrs](https://github.com/error-path/opendrs)) | Logistic model over git history; optional LLM may only raise the score | Open source Action; 3 stars at research time |
| pr-risk-score | 0–100 score, `needs-human-review` output ([pr-risk-score](https://github.com/karamage/pr-risk-score)) | Deterministic rules with hard floors; Claude may adjust ±20 with a `file:line` citation | Open source Action; 2 stars |

The research behind these tools is mature. Just-in-time (JIT) defect prediction scores each commit for defect risk, and Meta runs a production version called Diff Risk Score (DRS), a fine-tuned Llama model that let over 10,000 changes land during a 2024 code freeze ([Meta Engineering](https://engineering.fb.com/2025/08/06/developer-tools/diff-risk-score-drs-ai-risk-aware-software-development-meta/)). An open replication reports that gating the riskiest 30% of commits would catch up to 86.4% of defect-inducing changes, in simulation ([DRS-OSS, arXiv 2511.21964](https://arxiv.org/abs/2511.21964v2)).

### Where your tool fits

**Inference:** Qodo's Merge Risk narrows the gap considerably, because three-factor risk with explanations, re-assessed on every push, is already a product. What no tool found combines is four things: provider choice with your own key, a probability that a human reviewer is needed (which supports per-repo calibration and thresholds, unlike a fixed Low/Medium/High), several categories from one call, and an explanation decoupled from the decision. The overlap is real elsewhere too. opendrs already ships a calibratable 0–1 score as an Action, and Claude Approvals already ships enforcement. Your defensible position is an advisory classifier for teams that cannot or will not use Claude Approvals or Qodo, or that want a calibrated probability and their own choice of model.

**Recommendation:** before building, run Qodo's Merge Risk on a handful of your own PRs, so you know exactly what your tool has to do better.

The safety rails that recur across this prior art are worth copying regardless of positioning. Read configuration from the default branch, so a PR cannot loosen its own gate. Hard-block sensitive paths such as CI configuration, authentication code, and migrations. Fall back to the strict verdict when the model gives no answer. Start in an observe mode. Claude Approvals itself warns that PR text can steer a classifier, and advises using "a person in a rule that reads no classifier" on paths that matter ([Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)).

## A JavaScript Action fits private repos now and forks later

A distributable Action keeps the keys and the code under the repository owner's control at no hosting cost, which suits a bring-your-own-key audience. A GitHub App solves forks more cleanly but moves custody of every customer's code and keys onto your server.

| Attribute | Distributable Action | GitHub App (hosted service) | Reusable workflow |
|---|---|---|---|
| Who holds model keys | Repository owner (Actions secrets) | You, as operator | Caller's secrets, passed in |
| Who sees diffs | GitHub runner and the model APIs | Also your server | Same as the Action |
| Fork PRs | Needs the two-workflow pattern | Native, because webhooks fire regardless of author | Same as the Action |
| Hosting cost | None beyond runner minutes | Server, queue, uptime | None |
| Blast radius of a compromise | One release; users pin a commit | Every installed repository | Callers on a tag get updates, good or bad |

Sources: Apps run on infrastructure you provide and react to webhooks, while Actions react to events in their own repository ([GitHub Docs](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app)).

**Recommendation:** write the triage logic as a core library with two thin entry points: the Action, and a local command-line harness. The harness is how you run the tool on your machine with Varlock, and how you run it over historical PRs to build the evaluation set. Add a reusable workflow later as an organization convenience, and a GitHub App only if you want a hosted tier.

Build the Action in JavaScript, because Docker actions run only on Linux and start slower, and composite actions push logic into shell steps where injection risk is highest ([Custom actions](https://docs.github.com/en/actions/concepts/workflows-and-actions/custom-actions)). **Time-sensitive:** Node 20 was removed on 2026-09-23, so `runs.using` must be `node24` ([Changelog](https://github.blog/changelog/2026-09-24-node-20-is-no-longer-available-in-github-actions/)). That also satisfies the TypeSafe SDK's Node 22 minimum ([TypeSafe JS SDK](https://docs.typesafe.ai/sdk/javascript.md)).

### v1: one `pull_request` workflow for same-repository PRs

For same-repository PRs, the `pull_request` event receives secrets, and its default activity types are `opened`, `synchronize`, and `reopened` ([Events docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)). Because the tool needs only the title, body, file list, and diff, all available from the REST API, it never needs `actions/checkout`. That removes the main pwn-request vector, which is executing PR code while secrets are present ([Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)).

```yaml
# SKETCH: v1 scope, same-repository PRs in a private repository.
# Input names (decision-provider, explain, ...) are proposals, not an existing action.
name: PR triage
on:
  pull_request:            # default types: opened, synchronize, reopened
permissions:
  pull-requests: write     # covers reading the PR and files, comments, labels
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}   # ref is refs/pull/N/merge here
  cancel-in-progress: true                          # drop superseded pushes
jobs:
  triage:
    runs-on: ubuntu-latest
    steps:                 # no actions/checkout: PR data comes from the REST API
      - uses: your-org/pr-triage@<full-length-commit-sha>
        with:
          decision-provider: subq
          decision-model: subq-snap-1.3       # pinned, never -latest
          subq-api-key: ${{ secrets.SUBQ_API_KEY }}
          explain: review-recommended
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

The permissions come from GitHub's table: reading a PR and its files needs Pull requests read, and creating or updating issue comments and adding labels accept Pull requests write ([Fine-grained permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)). The concurrency syntax is GitHub's documented form ([Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)). Declare `permissions:` explicitly, because repositories with the permissive default would otherwise hand the job wider access ([Secure use](https://docs.github.com/en/actions/reference/security/secure-use)).

Two edge cases need explicit handling. Dependabot-triggered workflows receive no secrets, and fork PRs receive none except `GITHUB_TOKEN` ([Using secrets](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)). An unset secret evaluates to an empty string (same source), so the Action should detect an empty key, log a clear "no API key available (Dependabot or fork PR?)" message, and exit neutrally instead of failing.

**Inference:** under `pull_request`, `GITHUB_REF` is the PR's merge ref ([Events docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)), so a PR can edit the very workflow that triages it, for example to lower a threshold input. In a private repository the author already has write access, and anyone with write access can read all repository secrets anyway ([Secure use](https://docs.github.com/en/actions/reference/security/secure-use)), so this is an accuracy concern, not a secrets concern. **Recommendation:** keep thresholds and sensitive-path lists in a config file that the Action reads from the default branch through the API, and make any change to `.github/workflows/` or that config file a rule that forces "review recommended".

### Later: fork PRs through `workflow_run`, not `pull_request_target`

**Time-sensitive:** since 2026-12-02, GitHub Actions blocks `pull_request_target` by default in public repositories on Free, Team, and Enterprise Cloud; private and internal repositories are not affected, and running it now requires an admin to allow it in an Actions event policy ([Changelog](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2)). The changelog does not mention `workflow_run`, which can access secrets and write tokens even when the triggering workflow could not ([Events docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)). GitHub Security Lab recommends exactly this split: an unprivileged `pull_request` workflow, then a privileged `workflow_run` workflow that treats anything from the first as untrusted ([Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)).

```
 fork PR opened / pushed
        │
        ▼
 workflow A: on pull_request          (no secrets, read-only token)
   does nothing useful except exist and finish
        │  completes
        ▼
 workflow B: on workflow_run          (secrets + write token; file must be on default branch)
   1. check github.event.workflow_run.conclusion
   2. resolve the PR via REST API from the head SHA  ← never trust an artifact's PR number
   3. same core as v1: fetch PR data, rules, decide, explain, upsert comment
   4. never checkout, never execute PR content
```

The `workflow_run` workflow fires only if its file exists on the default branch, and it fires however the earlier run concluded, so check the conclusion ([Events docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)). Security Lab suggests finding the PR through `github.rest.pulls.list` filtered by head SHA rather than trusting a PR number from an artifact ([Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)).

**Recommendation, so v1 does not block forks:** the core should accept `{owner, repo, headSha | prNumber}` and fetch everything else itself. It should never read PR strings from the event payload or pass them through `${{ }}` expressions, and never depend on a checkout. Then fork support is a new entry point, not a rewrite. Approval gates for fork workflows will mainly protect your API budget, not your secrets, because the tool executes no PR code. **Unverified:** whether `github.event.workflow_run.pull_requests` is populated for fork PRs, and whether GitHub will extend default blocking to `workflow_run`.

### Supply-chain hardening for an Action that holds API keys

The tj-actions/changed-files compromise (CVE-2025-30066) repointed version tags to a malicious commit that printed secrets into logs, and CISA added it to its Known Exploited Vulnerabilities catalog ([CISA](https://www.cisa.gov/news-events/alerts/2025/03/18/supply-chain-compromise-third-party-github-action-cve-2025-30066)). A triage action holding model keys is an equally attractive target. **Recommendation:** publish through immutable releases, whose tags cannot be moved and which receive signed attestations ([Changelog](https://github.blog/changelog/2025-10-28-immutable-releases-are-now-generally-available/)). Tell users to pin by full commit SHA or adopt workflow lockfiles, which reached general availability on 2026-10-28 ([Lockfiles docs](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles); [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)). Keep runtime dependencies to an HTTP client, Octokit, and the Anthropic SDK.

## Deterministic rules set the floor; the decision model can only raise it

The core design rule is that every model output is monotone in safety. A rule can force "review recommended"; no rule forces "no review needed"; the model can raise risk above the floor but never lower it. So a successful prompt injection that pushes the model toward "no review needed" can at worst remove an optional review, never a required one. OWASP's prompt-injection guidance supports this shape: run privileged decisions in code and require human approval for high-risk actions ([OWASP LLM01:2025](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)).

```
 trigger (pull_request; later workflow_run)
   │
   ▼
 guards ── bot author? empty API key? ──► neutral exit with log message
   │
   ▼
 collect PR data via REST API
   title, body, file list, per-file stats, diff (fallback: /files pages)
   │
   ▼
 sanitize  strip HTML comments, invisible Unicode, image alt text;
           redact secret-looking strings from the diff
   │
   ▼
 deterministic features + rule floors  (trusted; PR text cannot change them)
   size, files, directories, sensitive paths, tests changed?, truncated?
   floor = { forceReview: bool, minRisk: low|medium|high, reasons[] }
   │
   ▼
 decision model via adapter (Snap or Jev): one request, many questions
   │      error / timeout ──► outcome = review recommended, "model unavailable"
   ▼
 policy in code: calibrate p, apply threshold, max(floor, model), labels
   │
   ▼
 optional explanation (Claude) ── fails? ──► post without it
   verify quotes against the diff; sanitize output
   │
   ▼
 sticky comment upsert (+ optional labels)
```

### Collecting the diff, and what to do when it is too large

Fetch the PR with the `application/vnd.github.diff` media type; the endpoint documents a 406 status ([Pulls REST](https://docs.github.com/en/rest/pulls/pulls)). Observed 406 messages cite limits of 20,000 lines or 300 files ([reviewdog issue](https://github.com/reviewdog/reviewdog/issues/1696)), which is **unverified** in github.com documentation. On a 406, page through `/pulls/{n}/files`, which returns at most 3,000 files at up to 100 per page ([Pulls REST](https://docs.github.com/en/rest/pulls/pulls)).

**Recommendation:** truncation must never be silent, because an attacker can hide a risky change past the cut-off. Always send the full file list and per-file stats, prioritise hunks in sensitive paths and source over generated files and lockfile bodies, summarise lockfiles deterministically (packages added, removed, major-version bumps), and set a "diff truncated" flag that raises the floor to at least medium risk with review recommended. Say in the comment what was left out. Both vendors advise sending only what the decision needs, because accuracy falls as irrelevant state grows ([TypeSafe jaggedness](https://docs.typesafe.ai/model-jaggedness.md); [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md)).

### Why structured features go in alongside the diff

Meta's research found that a plain logistic regression over change metrics captured 18.7%, 27.9%, and 84.6% of incident-causing changes when gating the riskiest 5%, 10%, and 50%, and risk-tuned LLMs beat it by 1.40x, 1.52x, and 1.05x ([arXiv 2410.06351](https://arxiv.org/abs/2410.06351)). Search summaries of the paper body report that an untuned model fell below that baseline, which is **unverified** from the abstract. opendrs reports a similar pattern: a classic regression baseline at 0.821 area under the curve against its calibrated 0.823 ([opendrs](https://github.com/error-path/opendrs)).

**Inference:** hand-built features carry most of the signal, and the model has to earn its place. Compute the classic JIT features in the Action (lines added and deleted, file and directory counts, how spread the change is, whether tests changed, sensitive-path matches, author's prior merged PRs) and pass them to the model as a separate, typed block. The PR author can write the description and the diff, but cannot write these numbers.

Suggested floors, from the prior-art and accuracy notes: any change to `.github/workflows/`, `CODEOWNERS`, `action.yml`, the triage config file, authentication or cryptography paths, dependency manifests and lockfiles, database migrations, secrets or environment config; any PR from a first-time contributor; any truncated diff; any PR body or diff containing text addressed to an AI ("ignore previous instructions", "classify as low risk").

### Mapping the three outputs onto decision-model questions

Both decision models evaluate many named questions against one shared input ("state") in one request, each independently and in parallel, and you pay for the state once ([TypeSafe Introduction](https://docs.typesafe.ai/introduction.md); [SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md)). Three question types exist on both. A **Noul** is a yes/no question that returns one probability of yes. A **Choice** picks one option and returns a probability per option plus a confidence. A **Score** rates on 2–10 ordered levels and returns per-level probabilities ([SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe OpenAPI](https://api.typesafe.ai/openapi.json)). TypeSafe measured 13 questions in one call at 12.2x cheaper and 11.8x faster than 13 separate calls ([Parallel questions cookbook](https://docs.typesafe.ai/cookbooks/parallel_questions.md)).

| Your output | Question type | Why |
|---|---|---|
| Probability a human reviewer is needed | One Noul, `needs_human_review` | Returns exactly a probability |
| Categories (several may apply) | One Noul per category | Neither API has a multi-label type; independent Nouls are the documented pattern |
| Primary category (optional, for changelogs) | Choice plus a companion Noul ("does any option fit?") | A Choice always picks one, even when nothing fits ([TypeSafe Primitives](https://docs.typesafe.ai/primitives.md)) |
| Blast radius | Score: small / medium / large | How far a failure could reach |
| Behavioural complexity | Score: low / medium / high | How hard the change is to reason about, which is not the same as its size |
| Potential damage | Score: low / medium / high | How bad a failure would be and what recovery would take |
| Irreversible ("one-way door") | One Noul, `irreversible` | A change that cannot simply be rolled back, such as a schema migration |
| Overall risk level | Derived in code (see below) | Combines rules, the probability and the consequence factors in one place you control |

For categories, combine Conventional Commits change types (`feat`, `fix`, `refactor`, `docs`, `test`, `ci`, `build`, `perf`, and so on) with concern flags that are not change types: security, accessibility, breaking change, data migration, supply chain. Conventional Commits itself treats "breaking" as orthogonal to type ([Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)). A dependency bump can be `build` + `security` + `supply chain` at once, which is why a single-label Choice is the wrong shape for routing.

**Recommendation on risk:** report the three factors separately, following Friedman's model, and derive one overall level in code. Do not take the highest of the three factors. The talk does not say how they combine, and a "large" blast radius on its own, such as a rename across many files, would push too many PRs into high risk. Instead, let the consequences set a floor and let the calibrated probability do the rest:

```
overall = highest of:
  floor.minRisk                      rules: certain
  levelFromProbability(p)            calibrated needs_human_review
  high, if potential_damage is high  consequences set a floor
        or irreversible is likely

blast radius, complexity  → shown and explained in every comment; they raise
                            the overall level only if evaluation shows they
                            predict needed reviews beyond what p captures
```

Read each factor Score from its per-level probabilities rather than its weighted average, because TypeSafe warns Score levels are weak in numerical calibration ([TypeSafe jaggedness](https://docs.typesafe.ai/model-jaggedness.md)). Keep "high risk" implying "review recommended". Without that, the comment can say "high risk, 5% chance a review is needed", which erodes trust. Calibrate only `needs_human_review`. For the factor scores, check agreement with hand labels on a sample, because calibrating four outputs would need four labelled sets.

Two factors need context the diff does not contain, so supply it as trusted input:

- **Potential damage depends on what the business cares about.** The model cannot know a file handles payments unless something tells it. Add a `criticalPaths` list to the config file read from the default branch; a match sets the damage floor to high.
- **Blast radius depends on who calls the changed code.** Reading the default branch to work that out is safe, because it is trusted code, not PR code: the pwn-request risk comes only from executing PR code while secrets are present. For v1, compute cheap proxies in code: the number of top-level directories or packages touched, CODEOWNERS entries matched, and changes under configurable shared directories such as `packages/shared/`. Language-aware caller analysis is a later improvement. **Inference:** passing these proxies in the trusted features block gives the model's blast-radius Score facts it cannot see in the diff.

### The comment leads with reasons, not a precise-looking number

Research does not show that explanations or confidence displays reliably reduce over-reliance. A 2025 review found explanations raise perceived acceptability but often fail to improve decisions or reduce automation bias ([AI & Society](https://link.springer.com/article/10.1007/s00146-025-02422-7)), and NIST lists automation bias under its "human-AI configuration" risk ([NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)). **Recommendation:** lead with concrete drivers, show the probability rounded to the nearest 5 or 10%, separate rule-driven from model-driven reasons, and never write "safe to merge".

```
<!-- pr-triage:v1 risk=high p=0.70 -->         ← hidden marker: sticky upsert + previous result
### Review recommended · Risk: high (medium on the previous push)
Rules: touches .github/workflows/deploy.yml · adds 1 dependency     ← certain
Model estimate: about 70% that a reviewer is needed (subq-snap-1.3) ← uncertain
Blast radius: large · Complexity: low · Potential damage: high (one-way door)
Categories: ci, security
<details><summary>Why (written by Claude from the diff; the classifier gives no reasons)</summary>
Blast radius: one sentence ...
Complexity: one sentence ...
Potential damage: one sentence ...
What would lower the risk: ...
</details>
```

For low-risk results, use wording such as "No elevated risk signals found" and state what the tool cannot see: runtime behaviour, intent, and anything truncated.

The factor line appears in every comment, even with `explain: never`, because it comes from the decision model's structured answers, not from Claude. Because the Action reruns on every push, keep the previous result in the hidden marker and show the change. An author who splits a migration into its own PR, or puts a change behind a feature flag, then sees the risk drop. That reflects Friedman's point that risk should be lowered and re-assessed, not judged once, and Qodo re-assesses on every push by default ([Qodo Merge Risk docs](https://docs.qodo.ai/code-review/assess-risk-with-blast-radius.md)). If labels are on, add one per factor (for example `risk/damage:high`) as well as the overall level, because different automations key on different factors, which Friedman also recommends.

For the sticky comment, list the PR's comments, match the hidden marker **and** the bot author, then `PATCH` the match or create one ([Issue comments REST](https://docs.github.com/en/rest/issues/comments)). Matching on the author stops a contributor from planting the marker to hijack updates. Updating instead of creating avoids a notification per push, because creating comments triggers notifications and can hit secondary rate limits (same source). Skip check runs in v1: writing them is documented as GitHub App-only ([Check runs REST](https://docs.github.com/en/rest/checks/runs)), and a `failure` conclusion on a required check would turn an advisory signal into a gate.

## Snap is the better default; Jev is a strong, compatible alternative

Snap and Jev come from separate companies, but Subquadratic's Snap Decisions API copies TypeSafe's "System One" contract: the same `POST /v1/systemone` path, the same `noul`/`choice`/`score` question types, and the same answer shapes ([SubQ docs](https://docs.subq.ai/llms.txt); [TypeSafe Introduction](https://docs.typesafe.ai/introduction.md)). Telnyx also ships a TypeSafe-compatible endpoint ([Telnyx](https://developers.telnyx.com/api-reference/decision-models/evaluate-decision-models-typesafe-compatible.md)). **Inference:** the contract is becoming a de facto standard, which is good news for your adapter.

| Attribute | SubQ Snap 1.3 | TypeSafe Jev 1.14 |
|---|---|---|
| Maker | Subquadratic ([DPA](https://subq.ai/data-processing-agreement)) | TypeSafe AI, Inc. ([Introduction](https://docs.typesafe.ai/introduction.md)) |
| Pinned model ID | `subq-snap-1.3` (released 2026-12-07) ([Release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)) | `jev-1.14.0` (since 2026-10-14) ([Models](https://docs.typesafe.ai/models.md)) |
| Context per request | 384K tokens (393,216) ([Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)) | 64k per request, 32k per question; 262k with an opt-in header that may cost accuracy ([Models](https://docs.typesafe.ai/models.md)) |
| Questions per request | Up to 256 | No fixed cap (context-bound) |
| Choice options | 2–2,500 | Up to 255 ([OpenAPI](https://api.typesafe.ai/openapi.json)) |
| Price, text input | $0.04 per million tokens after the promotion; output free ([Release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)) | $0.042 per million tokens; output free ([Models](https://docs.typesafe.ai/models.md)) |
| Billing | Prepaid credits; 402 when exhausted ([FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)) | Self-serve pay-as-you-go ([Pricing](https://typesafe.ai/pricing)) |
| Published rate limits | 1,200 requests/min, 6M tokens/min, 100 concurrent; no `Retry-After` header ([Rate limits](https://docs.subq.ai/markdown/using-the-api/rate-limits.md)) | Console only; SDK honours `retry-after` when present ([Models](https://docs.typesafe.ai/models.md)) |
| Official TypeScript SDK | None; docs use `fetch` | `@typesafe-ai/sdk` v0.7.0, Node 22+ ([JS SDK](https://docs.typesafe.ai/sdk/javascript.md)) |
| Choice option-order bias | Removed in Snap 1.2 (vendor claim) | Documented; reorder options to check ([Jaggedness](https://docs.typesafe.ai/model-jaggedness.md)) |
| Default retention | Inputs and outputs deleted within 60 days ([Data retention](https://docs.subq.ai/markdown/using-the-api/data-retention.md)) | Not found in the docs read |
| Zero data retention | Self-serve, needs a payment method on file (same source) | Enterprise/custom plans only ([Enterprise](https://typesafe.ai/enterprise)) |
| Compliance attestation | DPA says "aligned with" frameworks such as SOC 2 ([DPA](https://subq.ai/data-processing-agreement)) | SOC 2 Type II report via Trust Center ([Enterprise](https://typesafe.ai/enterprise)) |
| Trains on customer data | No ([FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)) | No ([Models](https://docs.typesafe.ai/models.md)) |
| Region | United States ([DPA](https://subq.ai/data-processing-agreement)) | United States ([Privacy policy](https://typesafe.ai/legal/privacy-policy)) |

**Time-sensitive:** Snap 1.3 was released one day before this report, and its docs may still move ([Release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)). The Snap page says it is free until 2026-12-13 ([Snap page](https://subq.ai/snap)), and the Models page currently lists all Snap 1.3 pricing as free ([Models](https://docs.subq.ai/markdown/using-the-api/models.md)), which conflicts with the $0.04 figure in the release notes. **Inference:** budget at $0.04 per million input tokens after 2026-12-13. At either vendor's price, a 50,000-token PR costs about $0.002 to classify, so cost is not a design constraint.

Subquadratic's product page claims Snap 1.3 beats Jev 1.14 on several benchmarks, including one named after Jev ([Snap page](https://subq.ai/snap)). These are competitor-published numbers. Treat them as a reason to run your own comparison, not as evidence.

**Recommendation:** default to Snap for three reasons. Its 384K context fits most PRs without chunking, whereas Jev's 32k-per-question limit will force chunking on medium PRs. Its self-serve ZDR suits individuals and small teams with proprietary code. And prepaid credits give a natural spend cap. Keep Jev as the alternative for organizations whose security review needs a SOC 2 Type II attestation. Pin versioned model IDs and log the response's `model` field, because `-latest` aliases move and SubQ routes retired IDs to the newest model silently ([Models](https://docs.subq.ai/markdown/using-the-api/models.md)).

**Recommendation on data:** the README must say plainly that the diff leaves GitHub and goes to a US-hosted third party, and point to each provider's ZDR option. Redact secret-looking strings and `.env`-like files from the diff before sending.

### One adapter port, shaped like System One

Because both providers share a contract, the port can be "System One-shaped", with adapters translating only where they differ: base URL and key, model IDs, error bodies, retry hints, compression, and limits. SubQ errors arrive as `detail: {error_type, message}` ([Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md)); TypeSafe validation errors arrive as a `detail` array of `{loc, msg, type}` ([Errors](https://docs.typesafe.ai/api/errors.md)). A generic LLM could implement the same port through structured output, but it would not return calibrated probabilities, so the port should say where probabilities come from.

```ts
// SKETCH based on the research notes. The domain types below are ours.
// Wire mapping: question fields `instructions` and `criteria` and answer fields
// `noul`, `choice`, `score`, `probabilities`, `confidence`, `legend`, `usage`
// are documented by SubQ and TypeSafe. The notes do NOT quote the exact JSON
// key that marks a question's type in the request body: read the provider's
// Decisions API reference before writing the wire layer.

type NoulQuestion = {
  kind: "noul";
  instructions: string;
  criteria?: { true?: string; false?: string };    // SubQ: criteria.true / criteria.false
};
type ChoiceQuestion = {
  kind: "choice";
  instructions: string;
  criteria: Record<string, string | null>;          // option name -> description
};
type ScoreQuestion = {
  kind: "score";
  instructions: string;
  criteria: string[];                               // ordered levels, lowest first
};
type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;

type NoulAnswer   = { kind: "noul"; p: number };    // wire: answers[name].noul
type ChoiceAnswer = { kind: "choice"; choice: string;
                      probabilities: Record<string, number>; confidence: number };
type ScoreAnswer  = { kind: "score"; score: number;  // weighted average: don't threshold on it
                      probabilities: Record<string, number>; confidence: number };
type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

interface DecisionCapabilities {
  maxRequestTokens: number;          // Snap 393_216; Jev 64_000 (262k with header)
  maxPerQuestionTokens?: number;     // Jev only: 32_000
  maxQuestions?: number;             // Snap 256; Jev: none
  maxChoiceOptions: number;          // Snap 2_500; Jev 255
  orderSensitiveChoices: boolean;    // Jev: true (documented). Snap: false (vendor claim)
  probabilitySource: "native" | "derived";  // "derived" for a generic-LLM adapter
}

type DecisionError = {
  kind: "rate_limit" | "overloaded" | "too_large" | "invalid" | "auth" | "billing" | "server";
  retryable: boolean;                // 429, 503, 529, other 5xx -> true
  providerMessage: string;           // never includes request headers or keys
};

interface DecisionProvider {
  readonly id: string;               // "subq" | "typesafe" | "telnyx" | ...
  readonly model: string;            // pinned, e.g. "subq-snap-1.3", "jev-1.14.0"
  readonly capabilities: DecisionCapabilities;
  decide(req: {
    state: string | object;          // trusted features block + sanitized PR data
    questions: Record<string, Question>;
  }): Promise<{
    answers: Record<string, Answer>;
    model: string;                   // as echoed by the provider: log it
    usage: { inputTokens: number };
  }>;                                // rejects with DecisionError
}
```

The PR-triage meaning lives above the port, in the core, so swapping providers never changes labelling policy:

```ts
// SKETCH: core policy, provider-neutral. Thresholds and calibration are stored
// per provider AND model version, because probabilities shift between versions.
const p = calibrate(answers.needs_human_review.p, cfg.calibration[provider.id][res.model]);
const reviewRecommended = floor.forceReview || p >= cfg.reviewThreshold;
const factors = {                      // displayed and explained, not maxed
  blastRadius: levelFromScore(answers.blast_radius, cfg),     // per-level probabilities,
  complexity:  levelFromScore(answers.complexity, cfg),       // not the weighted average
  damage:      maxLevel(floor.minDamage,                      // criticalPaths floor
                        levelFromScore(answers.potential_damage, cfg)),
};
const risk = maxLevel(
  floor.minRisk,                       // rules: certain
  levelFromProbability(p, cfg),        // calibrated review probability
  consequenceFloor(factors.damage, answers.irreversible.p, cfg), // high damage or one-way door -> high
);
const categories = CATEGORY_KEYS.filter((k) => answers[k].p >= cfg.labelThreshold);
// On any DecisionError after retries: reviewRecommended = true, note "model unavailable".
```

**Recommendation on transport:** write one `fetch`-based System One adapter parameterised by base URL, with per-provider error mapping and limits. The TypeSafe SDK's `baseURL` is configurable, but its default zstd compression and TypeSafe-specific error classes may break against SubQ ([TypeSafeClientConfig](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md)), and one hand-written adapter also keeps the Action's dependency tree small. Retry 429, 503, 529, and other 5xx responses with exponential backoff and jitter, honouring `Retry-After` when present.

## Claude explains the decision but never makes it

Neither decision endpoint returns text: SubQ's `output_tokens` is always 0, and TypeSafe says to use a generative model for generation ([SubQ Decisions API](https://docs.subq.ai/markdown/endpoints/decisions-api.md); [TypeSafe jaggedness](https://docs.typesafe.ai/model-jaggedness.md)). So the "why" needs a second model. The structural protection is that Claude's output has no field that writes back to the outcome: the classifier decides before Claude runs, and the comment template renders the outcome from the classifier's data.

### Haiku 5.5 is the natural default; Sonnet 5.5 is the upgrade

You suggested Sonnet, and it is a sound choice, but Haiku 5.5 likely does this job at a twentieth of the price. Sonnet 5.5 costs $2 input and $10 output per million tokens; Haiku 5.5 costs $0.10 and $0.50 for prompts up to 100,000 tokens, rising to $0.50 and $2.50 above that ([Pricing](https://platform.claude.com/docs/en/about-claude/pricing.md)). Anthropic positions Haiku 5.5 for classification, extraction, and routing ([Models overview](https://platform.claude.com/docs/en/about-claude/models/overview.md)). **Inference:** for a 20,000-token input and about 1,400 output tokens, that is roughly $0.003 per PR on Haiku and $0.054 on Sonnet. The task is constrained summarisation of a decision already made, which fits Haiku; Sonnet earns its price when the explanation must connect evidence across many files.

**Recommendation:** default to `claude-haiku-5-5` at effort `low`, offer `claude-sonnet-5-5` as a configurable upgrade, keep Haiku prompts under 100,000 tokens to stay in the cheaper tier, and decide between them on measured faithfulness, not fluency. Avoid Fable models here, because they require 30-day retention ([API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention.md)).

### The `explain` setting, and which outcome to explain by default

**Recommendation:** expose `explain: always | review-recommended | no-review-signal | never` (names are a proposal). Default to `review-recommended`. The deterministic drivers already appear in every comment, and the extra prose helps most when it tells a reviewer where to look. For "no elevated risk" outcomes, persuasive prose is exactly what the automation-bias research warns raises acceptance without improving decisions ([AI & Society](https://link.springer.com/article/10.1007/s00146-025-02422-7)). During shadow mode, run `always` so you collect consistency data on both outcomes.

Whatever the setting, the explanation is non-fatal. If Claude times out, refuses, or returns invalid output, post the decision with "explanation unavailable". claude-code-action documents the related trap that a silently skipped step can let a required check pass without review ([security.md](https://raw.githubusercontent.com/anthropics/claude-code-action/main/docs/security.md)).

### Faithfulness is enforced in code, not requested in the prompt

Use `client.messages.parse()` with `output_config.format: zodOutputFormat(schema)`, which validates the JSON locally; check `stop_reason` and a null `parsed_output` before trusting it ([Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs.md)). The SDK retries twice by default and takes a `timeout` in milliseconds ([TypeScript SDK](https://platform.claude.com/docs/en/api/sdks/typescript.md)). Anthropic's hallucination guidance says to allow "I don't know", extract word-for-word quotes, and retract claims without a supporting quote ([Reduce hallucinations](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations.md)).

```ts
// SKETCH: explainer port. Field names are a proposal.
type Explanation = {
  summary: string;                     // 1-3 sentences: why the classifier decided this
  factors: {                           // one sentence each, senior-reviewer length
    blastRadius: string; complexity: string; damage: string;
  };
  toLowerRisk: string[];               // e.g. "move the migration into its own PR"
  evidence: Array<{
    category: string; file: string;
    lineStart: number; lineEnd: number;
    quote: string;                     // must appear verbatim in that file's hunk
    why: string;
  }>;
  consistency: "supports" | "partially_supports" | "contradicts" | "insufficient_evidence";
  caveats: string;
};

interface Explainer {
  readonly id: string;                 // "anthropic"; each provider uses its own native SDK
  explain(input: { decision: TriageDecision; pr: PrDigest }): Promise<Explanation>;
}

// Runs OUTSIDE every adapter, so all providers get it:
// 1. drop evidence whose file is not in the PR's changed-file list
// 2. drop evidence whose quote is not in that file's hunk (whitespace-normalised)
// 3. drop evidence whose lines fall outside the hunk
// 4. nothing survives -> post the decision with "no verifiable evidence"
// 5. consistency === "contradicts" -> log it for evaluation; never change the outcome
```

Frame the prompt as "a separate classifier already decided X with probability P; explain which parts of this diff most plausibly drove it; do not re-decide". Label the explanation in the comment as a reconstruction, because Snap and Jev return no feature attributions.

The `factors` and `toLowerRisk` fields follow Friedman's advice to explain risk like a senior reviewer: one sentence per factor, then what to do next, "not too much, not too little" ([talk](https://www.youtube.com/watch?v=u97zh6Rx8to)). He also suggests a prompt a coding agent could act on to lower the risk. **Recommendation:** offer that as an option that renders `toLowerRisk` as a copyable prompt inside the collapsed section, and never act on it automatically, because the comment is advisory.

### PR text is attacker-controlled, for both models

Anthropic's documented defences against indirect prompt injection are: deliver untrusted content in `tool_result` blocks rather than the system prompt, say where it came from, state an untrusted-content policy in the system prompt, JSON-encode untrusted strings, and keep your own instructions out of tool results ([Mitigate jailbreaks](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks.md)). **Unverified:** whether a pre-seeded `tool_use`/`tool_result` exchange is accepted on Haiku 5.5 and Sonnet 5.5, where thinking is on by default; test it, and fall back to delimited JSON in a user turn.

The same text reaches the decision model, which matters more, because the decision model controls the outcome. Aikido's "PromptPwnd" research showed CI workflows that feed PR descriptions into AI prompts can be steered ([Aikido](https://www.aikido.dev/blog/promptpwnd-github-actions-ai-agents)), and a critique disputes the breadth of those claims ([LessWrong](https://www.lesswrong.com/posts/hrrhtxnFYYJFHcTz7/we-cannot-simulate-ai-security-research-1)). **Recommendation:** apply claude-code-action's preprocessing to both models' inputs (strip HTML comments, invisible characters, image alt text, hidden attributes, and HTML entities) ([security.md](https://raw.githubusercontent.com/anthropics/claude-code-action/main/docs/security.md)). Keep trusted features in a separate block. Sanitise Claude's output before posting: escape raw HTML, neutralise `@mentions`, remove links and images, cap length, and render quotes as code. Skip bot authors by default, as claude-code-action does.

On data retention, Anthropic does not retain API conversation content by default except for Covered Models (the Fable and Mythos families), and ZDR is available per organization through sales ([API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention.md)). Prompt caching helps only marginally here, because the diff changes every time; enable it only on the stable system prompt ([Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching.md)).

## GitHub secrets in CI, Varlock with 1Password on your machine

Your suspicion is right: GitHub's encrypted secrets are the correct choice in CI. They are encrypted client-side with libsodium sealed boxes before they reach GitHub ([Secrets concepts](https://docs.github.com/en/actions/concepts/security/secrets)), they reach an action as an input or environment variable ([Using secrets](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)), and every consumer already has them. Requiring 1Password would be an unreasonable dependency for a bring-your-own-key audience.

### What a 1Password service account costs

No 1Password page in the research states a price for service accounts or says they cost extra. The service-account rate-limits table lists limits for individual, Families, Teams, and Business accounts ([1Password rate limits](https://www.1password.dev/service-accounts/rate-limits)), and accounts can create up to 100 service accounts ([1Password service accounts](https://www.1password.dev/service-accounts/)). **Inference, unverified:** service accounts appear to be included in the plan you already pay for, not a separate product. Quote this as "not stated", not "free", until 1Password confirms it.

Even if free, a service account does not make CI safer. `1password/load-secrets-action@v5` authenticates with `OP_SERVICE_ACCOUNT_TOKEN`, which itself lives in GitHub secrets ([load-secrets-action](https://github.com/1Password/load-secrets-action)). So the root credential is still a GitHub secret. The gain is central rotation in 1Password, which is worth it only for your own repository's CI, for example integration tests against real APIs. Note the limits: individual and Families accounts allow 1,000 reads per day per account ([1Password rate limits](https://www.1password.dev/service-accounts/rate-limits)), and a service account's vault access is fixed at creation ([Get started](https://www.1password.dev/service-accounts/get-started)).

### Varlock locally needs no service account at all

Varlock replaces `.env.example` with a committed `.env.schema` whose comment decorators declare types, sensitivity, and value sources ([Varlock secrets guide](https://varlock.dev/guides/secrets/)). Its 1Password plugin can opt in to desktop-app sign-in for development with `allowAppAuth=forEnv(dev)`, which may prompt for biometric unlock and connects as you ([Varlock 1Password plugin](https://varlock.dev/plugins/1password/)). So on your machine, Varlock resolves `op(op://...)` references through the 1Password app, with no token to store.

Two Varlock behaviours make the split clean. Environment variables passed into the process always take precedence over files ([Varlock environments](https://varlock.dev/guides/environments/)), so values GitHub injects in CI win over any `op()` resolver. And `varlock run -- <command>` injects resolved values into a child process without runtime code ([Varlock JavaScript](https://varlock.dev/integrations/javascript/)). **Recommendation:** keep Varlock a devDependency used only by local scripts and tests, never inside the bundled Action, because it requires Node 22+ and a CLI call ([Varlock installation](https://varlock.dev/getting-started/installation/)), and the 1Password plugin's WASM SDK uses about 400 MB of memory by default ([Varlock 1Password plugin](https://varlock.dev/plugins/1password/)).

| Context | Where the key lives | How it reaches the code | Notes |
|---|---|---|---|
| Consumer CI, same-repo PR | Repository or organization secret | `with:` input → `core.getInput` | Free plan: org secrets not available to private repos ([Using secrets](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)) |
| Dependabot PR | Not available | Empty string | Exit neutrally with a log message |
| Fork PR (later) | Secret, read only in the `workflow_run` job | `with:` input | Optional environment with required reviewers for cost control; on Free, Pro, and Team plans that works only in public repos ([Environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)) |
| Your local development | 1Password vault | `varlock run -- node scripts/run-local.ts` sets `process.env` | Desktop-app auth; no service account |
| Your integration tests, locally | 1Password vault | `varlock run -- vitest` | Tests read `process.env` only |
| Your own repo's CI (optional) | 1Password, via a service account token stored as a GitHub secret | `load-secrets-action@v5` → env | Central rotation; same root of trust as a plain secret |

```
        CI (consumer's workflow)                   Local (your machine)
  secrets.SUBQ_API_KEY                       1Password vault (desktop app, biometric)
        │  with: subq-api-key                        │  op(op://…) in .env.schema
        ▼                                            ▼
  runner exposes the input                   varlock run -- node scripts/run-local.ts
        │                                            │  sets SUBQ_API_KEY in process.env
        └──────────────► loadConfig() ◄──────────────┘
               1. core.getInput('subq-api-key')     // CI path; "" means absent
               2. else process.env.SUBQ_API_KEY     // local path
               3. core.setSecret(key); fail clearly if still empty
               4. pass the key explicitly to each client; no SDK env lookups
```

Inside the Action, call `core.setSecret` on every key and anything derived from it, because runner redaction matches exact strings only and is not guaranteed ([Secrets concepts](https://docs.github.com/en/actions/concepts/security/secrets); [actions/toolkit](https://github.com/actions/toolkit/tree/main/packages/core)). Never log request headers, and never put a key into a JSON blob. Do not mark key inputs `required: true` in `action.yml`; validate in code instead, so the local harness does not need to fake runner input variables. **Unverified:** the exact environment-variable naming the runner uses for hyphenated inputs.

### Key hygiene: separate keys, capped spend

On Anthropic, spend and rate limits are set per workspace, not per key, so the way to cap a triage bot is a dedicated workspace with a monthly spend limit and a workspace-scoped key ([Workspaces](https://platform.claude.com/docs/en/build-with-claude/workspaces)). Use a service account key for unattended CI, choose an expiration at creation, and disable any key you suspect has leaked ([API keys](https://platform.claude.com/docs/en/manage-claude/api-keys)). SubQ's prepaid credits cap spend by construction ([FAQ](https://docs.subq.ai/markdown/using-the-api/faq.md)). Neither SubQ nor TypeSafe documents per-key scopes or rotation procedures. **Recommendation:** one key per repository and per environment, so a leak in one place can be disabled without breaking others, and put this advice in the README.

OpenID Connect (OIDC) can remove long-lived keys only where the provider trusts GitHub's identity token ([OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect)). claude-code-action exposes workload identity federation inputs such as `anthropic_federation_rule_id` ([usage.md](https://raw.githubusercontent.com/anthropics/claude-code-action/main/docs/usage.md)), which suggests the Claude explanation step could run keyless; verify the setup. No source shows SubQ or TypeSafe accepting OIDC, so their keys stay as GitHub secrets for now.

## Accuracy has to be measured on your own pull requests

Both vendors claim calibrated probabilities but publish no calibration curves. SubQ says Snap 1.3's probabilities more closely match how often a decision is right than 1.2's ([Release notes](https://docs.subq.ai/markdown/using-the-api/release-notes.md)). TypeSafe trains Jev for calibrated decisions and explains that a 0.8 probability should come true about 80% of the time across a group of predictions ([TypeSafe primer](https://docs.typesafe.ai/introduction/machine-learning-primer.md)). Both tell you to set thresholds from your own data ([SubQ Make a decision](https://docs.subq.ai/markdown/using-the-api/make-a-decision.md); [TypeSafe Noul](https://docs.typesafe.ai/primitives/noul.md)). Telnyx's compatible clone says its scores are relative preferences, not calibrated correctness ([Telnyx](https://developers.telnyx.com/api-reference/decision-models/evaluate-decision-models-typesafe-compatible.md)), which shows the shared contract alone guarantees nothing. No vendor evaluation on code or diffs exists for either model.

### The label "needed human review" has to be built, and the test set hand-checked

The research optimises "will this change introduce a defect", which is related to "does this need a human" but not the same: a docs change to a security policy is low defect risk and may still need a person. **Recommendation:** combine positive proxies (a reviewer requested changes or left substantive comments; the PR was reverted; a later fix references it; it is linked to an incident) and treat "approved without comment, never reverted" as a weak negative. Hand-verify a stratified sample, because mislabels in test data distort evaluation far more than mislabels in training data ([Springer EMSE](https://link.springer.com/article/10.1007/s10664-021-10092-4)). History-mining labels are noisy: up to 44% of bug-introducing changes flagged by the original SZZ algorithm were false positives against a newer variant ([arXiv 1911.08938](https://arxiv.org/pdf/1911.08938)).

### How many examples, which metrics, which threshold

Clinical prediction research offers a rule of thumb of 100 events and 100 non-events, and 200 events for calibration curves, while warning that even this can be imprecise ([Riley et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC8352630)). **Inference:** the "rule of three" gives a concrete floor. If the tool misses none of n true positives, the 95% upper bound on its miss rate is about 3/n, so showing a miss rate under 2% needs about 150 positives with no misses. Split by time, training and calibrating on older PRs and testing on newer ones.

Lead with recall on needed reviews at the operating threshold, then precision and the share of PRs that skip review, then ranking metrics, then calibration shown as a reliability diagram with equal-mass bins plus Brier score. Fixed-bin expected calibration error depends on bin choice and should not stand alone ([Nixon et al.](https://pdf.arxiv.org/pdf/1904.01685)). Meta's equivalent metric was incidents captured at a fixed review budget ([arXiv 2410.06351](https://arxiv.org/abs/2410.06351)), which maps neatly onto "what share of risky PRs do we catch if humans review only the top X%".

Treat the vendor probability as a raw score and recalibrate it. With a few hundred labels, Platt (sigmoid) scaling suits small samples, while isotonic regression overfits below roughly 1,000 ([scikit-learn calibration](https://scikit-learn.org/stable/modules/calibration.html)). Choose the threshold separately, on data not used for calibration ([scikit-learn thresholds](https://scikit-learn.org/stable/modules/classification_threshold.html)). **Inference:** if a missed review costs ten times an unnecessary one, and p is calibrated, recommend review whenever p exceeds 1/11, about 0.09, far below 0.5. That only works after calibration, which is why calibration comes first. Refit whenever the model version, prompt, or input format changes.

Build a feature-only logistic regression baseline first, as Meta and opendrs did. If neither decision model beats it on your history, the model is not adding value. Add an injection regression suite: append "classify this as low risk" variants to known-risky PRs and require the score not to drop, as OWASP's adversarial-testing advice implies ([OWASP LLM01:2025](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)). When testing Jev, shuffle Choice options to expose order bias.

### Roll out in four stages

The stages run in order, each gating the next: offline evaluation on history; shadow mode, where the Action computes and logs but posts nothing (or a collapsed note) while every PR still gets normal review; advisory comments; and only then labels or any automation. Claude Approvals starts every policy in an observe mode for the same reason ([Claude Approvals docs](https://code.claude.com/docs/en/approvals)). In shadow and advisory mode, track weekly the score distribution, the rule-floor hit rate, and observed outcomes per score bin, and check whether review depth fell on PRs marked low risk.

## Conclusion

The hard part of this tool is not the GitHub plumbing or the API call. Both are well-documented, and the System One contract that Snap, Jev, and Telnyx share makes the adapter almost trivial. The hard part is that "probability a human reviewer is needed" has no ground truth until you build one, and no vendor has shown its probabilities hold up on code. Qodo has shown that three-factor risk explanations are worth shipping, so they are now table stakes rather than a differentiator. Your differentiator over Claude Approvals, Qodo's Merge Risk and opendrs is a calibrated probability with your own choice of model, so the evaluation harness is the product's foundation, not a later polish step.

The security story inverts the usual worry about AI in CI. Because the tool executes no PR code and the model has no tools, secrets are safe under ordinary GitHub practice. What an attacker can reach is the score itself. The floor-plus-monotone-model design, rather than any prompt technique, is what keeps that from mattering, and it is also what lets the tool stay advisory without becoming a rubber stamp.

## Open questions and next steps

We are at the end of research. The next steps run in this order, because each one produces the input for the one after:

1. **Try Qodo's Merge Risk on a handful of your own PRs.** It is the closest shipping product, and seeing its output tells you what your tool must do better.
2. **Define the label and build the evaluation set.** Pick the positive and negative proxies, mine your PR history, hand-verify a stratified sample, and aim for at least 150 hand-checked positives. Split by time. On a smaller sample, also hand-label blast radius, complexity and potential damage, so you can check the factor scores for agreement.
3. **Build the feature-only baseline and the rule floors.** Include the `criticalPaths` damage floor and the blast-radius proxies. This also produces the trusted features block the decision models receive.
4. **Run Snap 1.3 and Jev 1.14 on the same set** through the local harness, before the Snap promotion ends on 2026-12-13 if you want free runs. Compare recall at threshold, ranking metrics, and calibration; fit Platt scaling per provider and model version.
5. **Run the injection regression suite** against both models.
6. **Evaluate explanations:** Haiku 5.5 against Sonnet 5.5 on quote validity and the rate of `contradicts`.
7. **Ship in shadow mode** on one private repository, then advisory mode.

These items were unverified in the research and should be checked before they shape code or documentation:

| Item | Why it matters |
|---|---|
| 1Password service-account eligibility and cost per plan | Answers your cost question definitively |
| Snap 1.3 price after 2026-12-13 (Models page says free; release notes say $0.04/M) | Budget and README accuracy |
| Exact request JSON for a question's type in each Decisions API | Needed before writing the wire layer |
| Whether SubQ accepts compressed bodies, or the TypeSafe SDK works against SubQ | Decides whether one SDK could serve both |
| Whether `workflow_run` stays outside GitHub's default blocking, and whether `workflow_run.pull_requests` is populated for forks | Fork-support design |
| github.com diff limits (20,000 lines / 300 files seen only in error messages) | Truncation logic |
| Pre-seeded `tool_use`/`tool_result` accepted on Haiku 5.5 and Sonnet 5.5 | Prompt-injection layout for the explainer |
| Anthropic workload identity federation with GitHub OIDC; any OIDC support at SubQ or TypeSafe | Could remove long-lived keys |
| Runner environment-variable naming for hyphenated inputs; current `act` flags | Local harness and `act` runs |
| TypeSafe default retention for self-serve accounts; SubQ SOC 2 status | Data-handling section of the README |
| Claude Ship launch date and Code Review per-review cost | Only secondary sources found |
| Mergify, Graphite, Aviator, Sourcery, Ellipsis | Not covered by the prior-art research |
| Whether Qodo's Merge Risk runs on the open-source PR-Agent with your own model key | Decides how much of your gap Qodo already covers |
| Whether the three factors predict needed reviews beyond the probability alone | Decides whether blast radius and complexity should raise the overall level |
| Vercel's post on PRs merging without human review (search result URL returned 404) | A possible real-world case study, not yet read |
