# Prior art: tools that decide whether a pull request needs human review, or classify PRs by type and risk

Research date: 2026-12-08. All web pages below were fetched or searched on that date. Local source for Claude Approvals: the bundled `claude-approvals` skill (Claude Code 2.1.335), files `SKILL.md`, `references/classifiers.md`, `references/explain.md`, `references/tune.md` (cited below as "local skill"; not a URL).

## Claude Approvals (Anthropic): what it is, how it decides, how it integrates, availability and price

### Takeaway
Claude Approvals is the closest prior art, and it is closer than "a classifier that suggests review": it is a GitHub check, driven by a YAML policy file in the repo, that decides how many people must approve each changed path and whether Claude may post an approving review. Its custom classifiers (`.claude/classifiers/<name>/def.yml`) let a team define exactly the user's idea (a Claude-run question with typed answers such as `low/medium/high`), but outputs are discrete words or whole numbers (no probability), the model must be Claude, runs happen on Anthropic's cloud billed to Claude usage credits, and it is limited to Team/Enterprise orgs on github.com without ZDR/HIPAA/CMEK.

### Cited Findings
**What it is**
- Claude Approvals "is a check on GitHub pull requests that reports who still has to approve", following a policy file in the repository that sets how many people must approve a change to a path and where Claude may approve — [Claude Approvals docs](https://code.claude.com/docs/en/approvals)
- It is one of three "Claude Ship" agents: Code Review (finds problems, posts inline findings ranked by severity), PR Steward (fixes failing checks/review comments, designed never to approve or merge), and Claude Approvals (applies the approval policy) — [Claude Ship docs](https://code.claude.com/docs/en/claude-ship.md)
- Secondary coverage dates the Claude Ship beta launch to November 23, 2026 (search-result summary; not confirmed on an Anthropic page I fetched) — [The New Stack headline "Anthropic's Claude Ship lets Claude approve routine pull requests"](https://thenewstack.io/anthropic-claude-ship-approvals/); [VKTR](https://www.vktr.com/ai-platforms/anthropics-claude-ship-lets-ai-review-fix-and-approve-pull-requests/)

**Outputs / decisions**
- It adds a check named "Claude Approvals"; the check title states what is still needed, e.g. "Waiting on human review from any person (1/2)"; Claude also posts a comment with reasons, and where the policy allows, posts an approving review (from `claude[bot]`, or `claude-approvals[bot]` on PRs that `claude[bot]` opened, via a second GitHub App) — [Claude Approvals docs](https://code.claude.com/docs/en/approvals)
- The check blocks a merge only if it is made a required check in GitHub branch rules and the policy is enforced (not in observe mode) — [Claude Ship docs](https://code.claude.com/docs/en/claude-ship.md)
- Policy rules give each changed file a verdict: `claude` (`comments` = Claude never approves; `approves` = Claude may approve once the check is green; `blocks` = red whoever approves) and `seats` (how many people, where the author fills one seat). Every matching rule applies and the strictest wins; in a rule, the first true override wins — local skill, `SKILL.md` "How a policy decides"
- Starts in `mode: observe`, where it reports what the policy would decide without enforcing — [Claude Approvals docs](https://code.claude.com/docs/en/approvals)

**Inputs: paths, facts, classifiers**
- A rule can decide from paths, facts (e.g. lines changed, who opened it, target branch), and classifiers ("a model's judgment on a question such as how risky the change is"); "A condition can't read CI results" — [Claude Approvals docs](https://code.claude.com/docs/en/approvals); [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- Full fact list: `pr/files_changed`, `pr/files_added`, `pr/files_removed`, `pr/diff_lines`, `rule/files_*`, `pr/authors`, `pr/approved_by`, `pr/opened_by`, `pr/base`. No fact reads CI results, draft state, PR titles, file contents or dates — local skill, `SKILL.md` "The whole vocabulary" and "What the product cannot do"
- Built-in classifiers: `claude/code_review` (answers `pass`/`fail` based on whether an Important finding is open; `.severity` reads `none`/`minimal`/`high`; input `level` = `quick`/`standard`/`deep`) and `claude/diff` (how much a PR changed since an approval: `trivial`, `same_intent`, `different`, used under `reuse` to keep approvals after small pushes) — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)

**Custom classifiers (`.claude/classifiers/<name>/`)**
- A folder with `def.yml` (required keys `version`, `description`, `model`; plus `prompt` or a `prompt.md`, optional `outputs`, `inputs`, `tools`, `budget`). The rule reads it as `repo/<name>`, e.g. `if: "repo/change_risk = low"` — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- Output types: `criteria` (unordered words, `=`/`!=`), `ordinal` (ordered words, all six comparison operators), `numeric` (whole number between `min` and `max`). "No free text: for prose, grant `tools: [comment]` or `[findings]`" — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md); local skill, `references/classifiers.md` "Outputs"
- Tools: `findings` (inline review threads, max 16 open), `comment` (one comment, 5,000 chars), `code` (read files beyond the diff), `labels` (up to 8 existing labels), `reviewers` (up to 8) — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- `model` must be a Claude family (`opus`, `sonnet`, `haiku`, `fable`) or exact Claude API ID (version 4.6 or later per the local skill); a family name follows the newest model, "so cost and answers can change with no pull request" — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md); local skill, `references/classifiers.md`
- A run "is a Claude Code cloud session on Anthropic's infrastructure"; if the org requires self-hosted compute, the condition reads `error` — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- Runs with no answer read `error` or `incomplete`; the rule's own (strict) verdict then holds — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- Anthropic warns: "A run reads text that the pull request's author wrote, and that text can try to steer the classifier's answer. On paths that matter, ask for a person in a rule that reads no classifier." — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md)
- The default branch's copy of the policy and classifier definitions is what runs, so a PR cannot loosen its own gate; policy and classifier files are "protected files" that always need a person — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md); local skill, `SKILL.md` point 10

**GitHub integration, availability, pricing**
- Public beta for Claude organizations on Team and Enterprise plans; github.com including GitHub Enterprise Cloud. Not available with Zero Data Retention, HIPAA configuration, or customer-managed encryption keys; FERPA or Access Transparency settings prevent starting it — [Claude Approvals docs](https://code.claude.com/docs/en/approvals)
- Uses the Claude GitHub App; turned on by merging a policy file into the default branch; Org Owners can turn it off org-wide — [Claude Approvals docs](https://code.claude.com/docs/en/approvals); [Claude Ship docs](https://code.claude.com/docs/en/claude-ship.md)
- Billed by tokens to the organization's usage credits for each classifier run and each Code Review the policy starts, including in observe mode and under `advisory`; per-run `budget.cost` default and maximum $10; monthly spend limit settable by an Owner — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md); [Claude Ship docs](https://code.claude.com/docs/en/claude-ship.md)
- Code Review (the `claude/code_review` classifier) is generally available; coverage put a typical review at about $15–25, depending on PR size — [Claude blog: Bringing Code Review to Claude Code](https://claude.com/blog/code-review); [TechCrunch](https://techcrunch.com/2026/03/09/anthropic-launches-code-review-tool-to-check-flood-of-ai-generated-code/) (price figure from search-result summary; verify on [Code Review costs](https://code.claude.com/docs/en/code-review-costs.md))

### Inferences
- The rumor that "teams at Anthropic use a classifier to suggest whether a PR needs human review" most plausibly refers to Claude Approvals plus custom classifiers like the documented `change_risk` example. I found no public source describing Anthropic's internal usage or statistics.
- Claude Approvals goes further than "suggest": it can enforce (required check) and approve. It goes less far on output shape: no probability, no calibrated confidence, and one classifier per question (a multi-label category set would be one `criteria` output per category, or labels via the `labels` tool).
- Its design choices are worth copying regardless: read config from the default branch, protect the policy/classifier files, fall back to the strict verdict when the model gives no answer, start in observe mode, and treat PR-author text as untrusted input.

### Gaps
- No public per-run price for custom classifiers; Anthropic's local skill says "No typical price of a run is known".
- Exact Claude Ship launch date only from secondary coverage.
- No published accuracy or evaluation data for Claude Approvals or its classifiers.

## Other tools: outputs, decision method, self-hosting

### Takeaway
The market splits into three groups. (1) Rule engines (LinearB gitStream) auto-approve and label using deterministic conditions in a repo config. (2) LLM review bots (CodeRabbit, Greptile, Copilot, Qodo/PR-Agent) now attach a coarse risk or confidence rating and can auto-approve under a configured ceiling, but are SaaS-first and the rating is a black-box LLM judgment. (3) Small open-source GitHub Actions (opendrs, pr-risk-score) compute an explainable numeric risk score from heuristics or a logistic model, optionally adjusted by an LLM that may only raise the score. None I found combines a typed structured-decision model, a calibrated probability of "needs human review", multi-label categories, and provider-agnostic BYO key.

### Cited Findings
**LinearB gitStream (rule engine, deterministic conditions)**
- Automation library includes "Approve safe changes" (documentation, formatting, tests), "Approve tests", "Approve Tiny Changes" (single-line, single-file), "Provide estimated time to review" (label with minutes), "Label PRs without tests", "Review sensitive files", "Additional review for large PRs" — [gitStream automation library](https://docs.gitstream.cm/automations/automation-library/)
- Rules are configuration files in the repo's `.cm` directory; tutorials show conditions such as `is.doc_formatting or is.doc_update` triggering `approve@v1`, and `calc.etr` (estimated time to review) feeding `add-label@v1` — [gitStream automation library](https://docs.gitstream.cm/automations/automation-library/); [LinearB blog](https://linearb.io/blog/how-to-add-estimated-review-time); [gitStream GitHub](https://github.com/linear-b/gitstream)

**Qodo PR-Agent (open source) / Qodo (hosted)**
- `/describe` generates title, PR type, summary, walkthrough, and suggested labels; `/review` can flag security concerns and estimate review effort, publishing a "Review effort" label scored 1–5; describe labels are no longer published unless `pr_description.publish_labels` is true — [Qodo describe docs](https://docs.qodo.ai/v1/tools/tools-list/describe.md); [Qodo review docs](https://docs.qodo.ai/v1/tools/tools-list/review.md); [PR-Agent README](https://raw.githubusercontent.com/qodo-ai/pr-agent/main/README.md)
- Open-source version runs via CLI, GitHub Actions, Docker, webhooks, or self-hosted; hosted Qodo Merge was rebranded into "Qodo 2.0" — [PR-Agent README](https://raw.githubusercontent.com/qodo-ai/pr-agent/main/README.md); [PR-Agent GitHub](https://github.com/Codium-ai/pr-agent)

**CodeRabbit (SaaS LLM review)**
- Automatic Approvals (`reviews.auto_approvals.enabled`) approves only when every requirement is met; it rates two risks on a five-level scale (`minimal`, `low`, `moderate`, `high`, `critical`): Merge Risk (`max_merge_risk`) and Security architecture risk (`max_security_risk`). Overrides by `teams` and `paths` can set stricter limits or `enabled: false`; strictest matching override wins — [CodeRabbit approval risk limits](https://docs.coderabbit.ai/pr-reviews/approval-risk-limits.md)
- Withholds approval when an assessment is missing, stale, or above the limit; "Risk alone never makes CodeRabbit request changes"; approval does not merge (Triage rules are a separate feature) — [CodeRabbit approval risk limits](https://docs.coderabbit.ai/pr-reviews/approval-risk-limits.md); [CodeRabbit automatic approvals](https://docs.coderabbit.ai/pr-reviews/automatic-approvals)
- Merge-risk limits on Essentials/Team/Advanced/Enterprise; security-risk limits only on Advanced/Enterprise via CodeRabbit Security (beta) — [CodeRabbit approval risk limits](https://docs.coderabbit.ai/pr-reviews/approval-risk-limits.md)

**Greptile (SaaS LLM review)**
- Auto-approve (beta, opt-in) acts only on a clean 5/5 Confidence Score and under a configurable risk ceiling; with no cap the ceiling is Critical; docs suggest Low for docs, tests, styling, small changes. Blocked when PR has a do-not-merge/manual-review label or fails review filters. Works on GitHub, GitLab, Bitbucket Cloud, Gitea — [Greptile auto-approve docs](https://www.greptile.com/docs/code-review/auto-approve-prs)
- The changelog says auth, secrets, billing, migrations, infra, CI and public APIs are never auto-approved, which conflicts with the "no cap = Critical" docs wording (search-summary observation) — [Greptile changelog](https://greptile.com/changelog); [Greptile auto-approve docs](https://www.greptile.com/docs/code-review/auto-approve-prs)

**GitHub Copilot code review**
- Outputs review comments plus an overview comment that includes "an approval assessment"; its reviews do not count toward required approvals by default, but Copilot approvals can be enabled at repo/org/enterprise level; approvals are dismissed on new commits. Configurable via `.github/copilot-instructions.md`, `*.instructions.md`, `AGENTS.md`; auto-review via rulesets. Estimated cost per review: Lite ~$0.25, Balanced ~$1.50, Max ~$10. No published risk score or PR risk label; "Adaptive" picks effort based on "complexity and risk" — [GitHub Docs: Copilot code review](https://docs.github.com/en/copilot/concepts/agents/code-review)

**Open-source GitHub Actions with explicit risk scores**
- opendrs (error-path, MIT, 3 stars at fetch time): 0–1 risk score per PR, green/yellow/red tiers, decisions auto-approve / deferred-review / waiting-ai-review / human-review. Logistic model over git history and import-graph signals (diff size, spread, past fixes/reverts in touched files, author experience with those files, complexity, blast radius, critical paths, missing tests). No LLM required; an optional LLM judge "can only raise the score". `opendrs calibrate` fits weights to repo history; `backtest` compares. Auto-approve off by default; config read from base branch; `.github/**` never auto-approved. Self-reported: calibrated AUC 0.823 on ApacheJIT. Distributed as Action, CLI, MCP server, Claude Code plugin — [opendrs GitHub](https://github.com/error-path/opendrs); [opendrs Action docs](https://error-path.github.io/opendrs/github-action.html)
- karamage/pr-risk-score (MIT, 2 stars): 0–100 score with LOW/MEDIUM/HIGH/CRITICAL; human review required at ≥50 by default. Deterministic baseline across size, spread, sensitive areas, 27 risky-pattern rules, test gap, change shape, author context; hard floors (leaked secrets ≥90, destructive migrations ≥75, first-time contributor editing CI ≥75). LLM (Claude only per README) may adjust ±20 with a `file:line` citation per item; downward moves off by default in CI. Policy `.pr-risk.json` read from base branch. Outputs `score`, `level`, `needs-human-review` — [pr-risk-score GitHub](https://github.com/karamage/pr-risk-score)
- DRS-OSS GitHub App posts risk labels and confidence scores on PRs (fine-tuned Llama 3.1 8B) — [arXiv 2511.21964](https://arxiv.org/abs/2511.21964v2)

### Inferences
- The commercial LLM bots (CodeRabbit, Greptile, Copilot) treat "auto-approve" as a feature of a full code reviewer; the risk rating is a by-product of the review, coarse (5 levels or a 1–5 score), not a probability, and you cannot swap the model or self-host the rating (except PR-Agent).
- The two OSS risk-score Actions are very young (2–3 stars) and either Claude-only or LLM-optional. They validate the pattern "deterministic baseline + bounded LLM that may only escalate", which is a strong safety pattern for the user's tool.
- Common safety rails across all of them: config from base branch, hard-blocked paths (CI, `.github/`, auth, migrations), strict fallback when the assessment is missing, approval does not equal merge.

### Gaps
- Not researched in this pass (search budget): Graphite (Diamond/Graphite Agent), Mergify, Aviator, Sourcery, Ellipsis. A competitor (Macroscope) claims Graphite Diamond has no auto-approval, unverified — [Macroscope comparison](https://macroscope.com/content/best-ai-code-review-tools-github-2026). Mergify and Aviator are merge-queue tools; whether they score risk was not checked.
- gitStream: whether current versions add LLM-based classification (the library lists an "AI Assistance" integration without details) and its pricing were not confirmed.
- Whether CodeRabbit/Greptile allow BYO model keys was not confirmed.

## Published research on predicting risky changes / which changes need review

### Takeaway
Just-in-time (JIT) defect prediction, which scores each commit for defect risk to prioritize review and testing, is a mature research area; the classic Kamei et al. features (size, diffusion, history, developer experience, purpose) remain strong baselines. Meta has productionized this as Diff Risk Score (DRS), a fine-tuned Llama model that gates changes during code freezes; an open replication (DRS-OSS) reports ROC-AUC 0.89 on ApacheJIT and that gating the riskiest 30% of commits would catch up to 86.4% of defect-inducing changes.

### Cited Findings
- Meta DRS predicts the likelihood that a code change causes a production incident (SEV); a fine-tuned Llama LLM reads code changes and metadata and outputs a risk score plus highlighted risky snippets. Used to replace blanket code freezes; during a 2024 partner event, over 10,000 changes that previously could not land during a freeze landed "with minimal production impact". 19 risk-aware use cases including reviewer selection and build/test selection. Meta calls its understanding of risk "imperfect and statistical" and plans natural-language explanations of scores. No accuracy metrics published in the blog — [Meta Engineering blog, 2025-08-06](https://engineering.fb.com/2025/08/06/developer-tools/diff-risk-score-drs-ai-risk-aware-software-development-meta/)
- Meta's related paper reports that during the winter 2023 freeze only 16% of changes were gated (search-result snippet) — [arXiv 2410.06351](https://arxiv.org/pdf/2410.06351v1); [Mockus et al. PDF](https://mockus.us/papers/UnfreezeMeta.pdf)
- A 2026 study found the code-oriented DRS model "provides limited discriminatory power for config diffs" (search-result snippet) — [ESEM 2026, Dagstuhl](https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.ESEM.2026.86)
- DRS-OSS (Sayedsalehi, Rigby, Mockus): fine-tuned Llama 3.1 8B sequence classifier on commit message, structured diff and change metrics; F1 0.64, ROC-AUC 0.89 on ApacheJIT; gating the riskiest 30% could prevent up to 86.4% of defect-inducing changes; ships an API, web UI, and GitHub App — [arXiv 2511.21964](https://arxiv.org/abs/2511.21964v2)
- Kamei et al.'s JIT model uses 14 metrics in five dimensions: diffusion, size, purpose, history, developer experience — [arXiv 2610.27828](https://arxiv.org/pdf/2610.27828)
- Feature definitions: size (lines added/deleted, file length before change), diffusion (modified subsystems, directories, files, entropy of modified lines), experience (SEXP: developer's prior changes to modified subsystems); JIT prediction "assigns a defect risk to each new change ... to prioritize review and testing efforts" — [Feature Sets in JIT Defect Prediction, arXiv 2209.13978](https://arxiv.org/pdf/2209.13978)
- Prime Video deployment-risk case study: "change size and complexity metrics emerged as the strongest predictors while developer experience provided complementary signal" (search-result snippet) — [arXiv 2607.06766](https://arxiv.org/pdf/2607.06766)
- opendrs self-reports a classic regression baseline at AUC 0.821 versus its calibrated 0.823 on ApacheJIT, i.e. hand-engineered features are close to its model — [opendrs GitHub](https://github.com/error-path/opendrs)

### Inferences
- Features that consistently predict risk: change size, diffusion (number of files/directories/subsystems), file history (past fixes/reverts), developer experience with the touched files, and missing test changes. Most are computable for free from the PR and git history, so the user's tool could feed them to the structured decision model as application state rather than relying on the diff text alone.
- Research optimizes "will this introduce a defect", not "does this need a human". These are related but not identical: a docs change to a security policy is low defect risk but may need a human. The user's target label needs its own ground truth (e.g. PRs that received substantive human review comments, or were reverted).
- "Capture at X% gated" (share of bad changes caught when only the riskiest X% get human review) is the field's standard operational metric and a good evaluation target for the user's tool.

### Gaps
- Did not find Google, Microsoft, Uber or Shopify primary sources on review-need prediction in this pass.
- Did not read the original Kamei et al. (2013) paper; feature descriptions come from later papers.

## What gap the user's tool would fill

### Takeaway
A real but narrow gap exists: a provider-agnostic, BYO-key GitHub Action that runs a structured decision model to output a calibrated probability of "needs human review", multi-label categories, and a risk level, with an optional LLM explanation. Each piece exists somewhere, but no single tool found combines them, and the closest product (Claude Approvals) is Claude-only, plan-gated, discrete-output, and runs on Anthropic infrastructure.

### Cited Findings
- Claude Approvals classifier outputs are only `criteria`, `ordinal`, or whole-number `numeric`, with no free text; model must be Claude; runs on Anthropic infrastructure; unavailable under ZDR/HIPAA/CMEK and outside Team/Enterprise — [Classifiers docs](https://code.claude.com/docs/en/approvals-classifiers.md); [Claude Approvals docs](https://code.claude.com/docs/en/approvals)
- CodeRabbit and Greptile give 5-level risk or a 5/5 confidence score tied to their own review — [CodeRabbit](https://docs.coderabbit.ai/pr-reviews/approval-risk-limits.md); [Greptile](https://www.greptile.com/docs/code-review/auto-approve-prs)
- Qodo PR-Agent (self-hostable) labels PR type and review effort 1–5, but no approve/needs-human decision — [Qodo review docs](https://docs.qodo.ai/v1/tools/tools-list/review.md)
- opendrs gives a 0–1 score from a logistic model, calibratable on repo history, LLM optional — [opendrs GitHub](https://github.com/error-path/opendrs)

### Inferences
- Differentiators the user could own: (1) model/provider choice with BYO key, including running outside Anthropic's cloud and for orgs on ZDR or non-Team plans; (2) a probability rather than a word, enabling per-repo thresholds and "capture at X%" tuning; (3) multi-label categories (refactor, bug fix, security, accessibility) in one structured call; (4) explanation decoupled from the decision, so the decision is cheap and the prose is optional.
- Overlap risk: opendrs already offers probability-like scoring and auto-approve as an Action; Claude Approvals already offers policy-driven enforcement with custom classifiers. The user's tool is most defensible as an advisory classifier that can feed either one (e.g. set a label or check output that a Claude Approvals `repo/` classifier or opendrs policy reads), rather than as a competing enforcement engine.
- Whether a structured decision model's probability is actually calibrated for "needs human review" is unproven; the user would need a backtest on historical PRs, as opendrs and DRS-OSS do.
- Safety lessons from prior art the tool should adopt: read config from the base branch; treat PR title/description/diff as untrusted (prompt injection); never let the LLM lower a deterministic floor; hard-block CI/auth/migration paths; default to "needs human" on error.

### Gaps
- I did not verify the structured decision model products named by the user (SubQ Snap, TypeSafe Jev) or whether either already ships a PR-triage example; out of scope for this note.
