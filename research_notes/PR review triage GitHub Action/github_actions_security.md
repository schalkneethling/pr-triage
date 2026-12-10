# GitHub Actions architecture and security for a PR-classification tool (current as of 2026-12-08)

Source note: during this research, every `github.blog/changelog/...` URL answered with a 301 redirect to the same path on `blog.github.com`. The pages were read at the `blog.github.com` address. Both URLs are given below wherever they apply.

## 1. Triggers: `pull_request` vs `pull_request_target` vs `workflow_run`, the pwn request risk, and 2025–2026 changes

### Takeaway
On a fork PR, `pull_request` gets no secrets and a read-only token, so it cannot call the paid APIs. `pull_request_target` and `workflow_run` both get secrets and a write token. Since 2 December 2026, GitHub blocks `pull_request_target` by default in public repositories unless an Actions event policy allows it, which makes a `pull_request_target`-based Action costly to adopt. The risk comes from executing fork code while secrets are present. Reading the diff through the REST API as data, without running it, is the safe pattern.

### Cited Findings
**Event capabilities**
- `pull_request`: the runner gets no secrets on fork PRs except `GITHUB_TOKEN`, and that token is read-only. `GITHUB_REF` is `refs/pull/N/merge`. The default activity types are `opened`, `synchronize` and `reopened`. The event does not run while the PR has a merge conflict, and the payload is empty for PRs from forks. — [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- `pull_request_target` runs in the context of the base repository's default branch, with `GITHUB_SHA` set to the last commit on the default branch. It is intended "for actions like labeling or commenting on PRs from forks", and the docs advise against it when you need to build or run PR code. Unlike `pull_request`, it runs even when the PR has a merge conflict. — [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- On `pull_request_target`, "the `GITHUB_TOKEN` is granted read/write repository permission, even when it is triggered from a public fork." For other PR events from forks, write permissions become read-only unless the "Send write tokens to workflows from pull requests" setting is on. — [Workflow syntax: permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- `workflow_run` "can access secrets and write tokens, even if the triggering workflow could not." It fires only if the workflow file exists on the default branch, and it fires regardless of how the earlier run concluded, so check `github.event.workflow_run.conclusion`. Chains are capped at three levels. The triggered workflow can read the triggering run's payload and artifacts. — [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

**What is dangerous and what is safe**
- A "pwn request" is a `pull_request_target` workflow that runs fork code while holding secrets and a read/write token. GitHub's example checks out `ref: ${{ github.event.pull_request.head.sha }}` and then runs `make test`. Checkout alone is not the exploit. The danger is a later step that executes the checked-out code, including build, test, install, configuration and dependency scripts. — [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
- Other risky shapes include `repository:` pointed at the fork, `git fetch`, `gh pr checkout`, and running artifacts from a fork's `pull_request` run. Any event that carries secrets can create the same risk, including `issue_comment` and `workflow_run`. — [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
- Safe by default: the workflow file and the default checkout come from the base repository's default branch, so no fork code runs unless you explicitly check it out and execute it. Checked-out PR code should be inspected only as data. — [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
- GitHub Security Lab says handling PR contents is safe when they are "treated as passive data", for example generating a diff or running grep. Running scripts that act on PR-controlled content, such as `npm install`, is not. For a workflow that only comments and never checks out modified code, Security Lab calls `pull_request_target` "a logical shortcut". — [Security Lab: Preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/) (published 2021-08-03, example updated 2026-06-17)
- Even without secrets, a privileged workflow holds a read/write token that any running code can reach, and checkout's default `persist-credentials: true` makes that worse. — [Security Lab: Preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)
- Cache: `pull_request_target` gets read-only access to the default branch's cache scope. Opting into a write-capable `cache-mode` brings back the cache-poisoning risk. — [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)

**2025–2026 changes, in date order**
- **2025-12-08:** `pull_request_target` "now always uses the default branch for workflow source and reference". `GITHUB_REF` resolves to the default branch and `GITHUB_SHA` to its latest commit. Before this change, any branch used as a PR's base could supply the workflow, so outdated vulnerable workflows could run. Environment branch protection now evaluates against the execution ref: `refs/pull/N/merge` for `pull_request`, `pull_request_review` and `pull_request_review_comment`, and the default branch for `pull_request_target`. — [Changelog 2025-11-07](https://github.blog/changelog/2025-11-07-actions-pull_request_target-and-environment-branch-protections-changes/) (read at [blog.github.com](https://blog.github.com/changelog/2025-11-07-actions-pull_request_target-and-environment-branch-protections-changes/))
- **2026-06-18:** `actions/checkout` v7 became generally available. It "refuses common pwn request patterns by default" in `pull_request_target` workflows, and in `workflow_run` workflows when `workflow_run.event` is a `pull_request*` event. On a fork PR it fails if `repository:` resolves to the fork, if `ref:` matches `refs/pull/N/head` or `refs/pull/N/merge`, or if `ref:` is the fork's head or merge SHA. The protection was backported to all supported major versions, with enforcement moved to 2026-07-20. Floating tags such as `@v4` pick it up automatically. Workflows pinned to a SHA, minor or patch version do not, and must be upgraded. v1 is excluded. The opt-out input is `allow-unsafe-pr-checkout`. Not covered: `git` or `gh` in `run` steps, other events such as `issue_comment`, and checkouts of unrelated repositories. — [Changelog 2026-06-18](https://github.blog/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout/) (read at [blog.github.com](https://blog.github.com/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout/))
- **2026-12-02 (enforced six days before this brief):** GitHub Actions blocks `pull_request_target` by default in public repositories on Free, Team and Enterprise Cloud. "Private and internal repositories aren't affected", and GitHub Enterprise Server is excluded. To run it, explicitly allow `pull_request_target` in an applicable Actions event policy and use workflow file targeting to name the specific workflows. Enforcement was first scheduled for 2026-11-02, with brownouts on 2026-11-09 and 2026-11-16. The changelog does not mention `workflow_run`. — [Changelog 2026-11-02](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2) (read at [blog.github.com](https://blog.github.com/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/))
- The docs add that the default policy does not override a policy you have already configured. On 2026-12-02 GitHub enforces it for affected repositories "that used it before general availability". — [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
- Event policies are set under Settings → Actions → Policies at repository or organization level, and under Policies → Actions → Policies at enterprise level, or through the REST API. The fields are "Restrict actors", "Restrict events" and "Require lockfile", plus a separate "Require actions to be pinned to a full-length commit SHA" policy. Each policy is in Evaluate mode (log only) or Active mode, and can be scoped "to specific workflow paths or required workflows". — [Control workflow execution](https://docs.github.com/actions/how-tos/administer/control-workflow-execution)

**Recommended split pattern from Security Lab**
- An unprivileged `pull_request` workflow handles untrusted code and saves results, such as the PR number, as an artifact. A privileged `workflow_run` workflow downloads the artifact and acts on it, for example by commenting. "Artifacts resulting from untrusted PR data are themselves untrusted." As an alternative to trusting a PR number from an artifact, find the PR through the API with `github.rest.pulls.list` filtered by head SHA and base branch. — [Security Lab: Preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)
- "Workflows triggered on `workflow_run` should treat artifacts uploaded from other workflows with caution." — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

**Outdated advice**
- The 2021 Security Lab article says fixes do not apply to already-open PRs, because those PRs keep the old workflow version. For `pull_request_target`, the 2025-12-08 change supersedes this: the workflow now always comes from the default branch. — [Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/) vs [Changelog 2025-11-07](https://github.blog/changelog/2025-11-07-actions-pull_request_target-and-environment-branch-protections-changes/)
- Any guide written before December 2026 that recommends `pull_request_target` for public repositories without mentioning the event policy is now incomplete.

### Inferences
- The tool never needs PR code on disk. It needs only the title, body, diff and file list, and all four are available from the REST API. That removes the `actions/checkout` step, and with it the main pwn request vector, entirely.
- Three viable designs, compared:

| Design | Secrets on fork PR | Adoption friction on public repos (Dec 2026) | Main risk |
|---|---|---|---|
| `pull_request` only | No | None | Useless on fork PRs, because it cannot call the APIs |
| `pull_request_target`, API reads only, no checkout | Yes | High: admin must allow the event in an Actions event policy | Someone later adds a checkout and run step; the write token is always present |
| `pull_request` (unprivileged no-op or metadata collector) → `workflow_run` (privileged; reads the PR through the API by head SHA) | Yes | Low: not covered by the Dec 2026 block, per the changelog | Trusting artifact contents or the PR number; two workflow files to install |

- `workflow_run` is the better default for public repositories after 2 December 2026, because `pull_request_target` now requires an admin policy change in every adopting repository. The privileged workflow should ignore artifact contents, or treat them strictly as untrusted strings, and resolve the PR itself through the API from `github.event.workflow_run` data such as the head SHA and head repository.
- For private repositories, `pull_request_target` is not blocked by default, and forks of private repositories are rarer and controlled by repository settings. A single `pull_request` workflow works for same-repository PRs, and also for fork PRs if the admin enables "Send secrets to workflows from pull requests". That setting sends all secrets, so a narrower design is preferable.
- **Prompt injection (not covered by the sources above; flag for the report writer).** The title, body and diff are attacker-controlled text sent to a language model. An attacker can embed instructions aimed at lowering the risk score. This threatens accuracy more than secrets, because the model output is posted, not executed. Mitigations include treating model output as untrusted, never executing it, sanitizing Markdown before posting, and enforcing a schema on outputs.

### Gaps
- Whether `workflow_run` is, or will be, covered by a default-block policy. The 2026-11-02 changelog mentions only `pull_request_target`, and the 2026 roadmap describes event rules generally.
- Exact UI or YAML syntax for workflow file targeting in event policies. The docs page gives no path syntax.
- Whether `github.event.workflow_run.pull_requests` is populated for fork PRs. Not verified in the docs this session.

## 2. Approval gates for fork PRs and how they interact with secrets

### Takeaway
Fork-PR approval settings gate `pull_request` runs, and therefore the `workflow_run` runs downstream of them. Environments with required reviewers withhold environment secrets until a reviewer approves, which gives a per-run gate on the privileged job. Label-based gating is race-prone and should be treated as a temporary fix.

### Cited Findings
- Public repositories offer three options for "Approval for running fork pull request workflows from contributors": "Require approval for first-time contributors who are new to GitHub", "Require approval for first-time contributors" (the default), and "Require approval for all external contributors". — [Managing Actions settings for a repository](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
- Private repositories have four settings: "Run workflows from fork pull requests" (read-only token), "Send write tokens to workflows from pull requests", "Send secrets to workflows from pull requests" (makes all secrets available), and "Require approval for fork pull request workflows". — [same page](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
- Approvers should look especially for "proposed changes in the `.github/workflows/` directory". Runs waiting for approval longer than 30 days expire as failed. — [Approve runs from forks](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks)
- A maintainer with write access may need to approve workflows for a first-time contributor's PR to a public repository. `opened`, `synchronize` and `reopened` events on PRs created by `GITHUB_TOKEN` also require approval. — [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- Environments: "a job cannot access environment secrets until one of the required reviewers approves it." An environment allows up to six reviewers, needs one approval, and can prevent self-review. On Free, Pro and Team plans, required reviewers work only in public repositories. Deployment branch rules match the run's `GITHUB_REF`. — [Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- Since 2025-12-08, environment branch rules evaluate against the default branch for `pull_request_target` and against `refs/pull/N/merge` for `pull_request`. — [Changelog 2025-11-07](https://github.blog/changelog/2025-11-07-actions-pull_request_target-and-environment-branch-protections-changes/)
- Label gating ("safe to test") "is still prone to a race condition", because an attacker can push commits after approval but before the run starts. It is also prone to human error, and Security Lab recommends it only as a temporary fix. — [Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)

### Inferences
- The tool executes no PR code, so the approval gates protect API spend and rate limits more than they protect secrets. Without a gate, anyone can open or update fork PRs to burn the owner's model-API budget.
- The approval gate on the triggering `pull_request` run also delays the `workflow_run` classifier on first-time contributor PRs, which is acceptable and possibly desirable.
- Putting the API keys in an environment with required reviewers gives strong cost control, but every push needs a maintainer's click. Offer it as an option, not the default.

### Gaps
- Whether fork-PR approval settings apply to `pull_request_target` runs. Neither the approval page nor the events page says so explicitly.
- Whether environment approval binds to a specific commit SHA, which would close the push-after-approval race.

## 3. Least-privilege `GITHUB_TOKEN` permissions

### Takeaway
Reading the PR needs `pull-requests: read`, which `pull-requests: write` includes. Creating or updating a PR comment, or adding labels, accepts either `issues: write` or `pull-requests: write`. Submitting a PR review needs `pull-requests: write`, and check runs need `checks: write`. Use `contents: read` only if the tool reads repository files, and `none` for everything else.

### Cited Findings
- `GET /repos/{owner}/{repo}/pulls/{pull_number}` needs Contents read or Pull requests read. `GET .../pulls/{pull_number}/files` needs Pull requests read. — [Fine-grained token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` and `PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}` are listed under both Issues write and Pull requests write. — [same](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- `POST .../issues/{issue_number}/labels` is listed under Issues write and Pull requests write. `POST .../pulls/{pull_number}/reviews` is listed only under Pull requests write. — [same](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- The available `permissions:` scopes include `actions`, `checks`, `contents`, `id-token`, `issues`, `pull-requests`, `statuses` and others. Levels are `read`, `write` or `none`, and `id-token` accepts only `write` or `none`. — [Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- "Write permission for the REST API to interact with checks is only available to GitHub Apps." — [Check runs REST](https://docs.github.com/en/rest/checks/runs)
- Recommended repository default: "set the default permission for the `GITHUB_TOKEN` to read access only for repository contents", then raise permissions per job. — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- The restricted default grants read access only for `contents` and `packages`, and it applies by default to repositories in personal accounts. — [Repository Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)

### Inferences
- Minimal job permissions for comment-only output are `pull-requests: write` and nothing else. That one scope covers reading the PR and files, comments, and labels. `issues: write` plus `pull-requests: read` also works.
- Add `checks: write` only if the tool publishes a check run.
- Declare the `permissions:` block explicitly in the documented workflow, because repositories with the permissive default otherwise hand the job write access to everything.

### Gaps
- `POST /repos/{owner}/{repo}/check-runs` did not appear in the fine-grained token table this session. That `GITHUB_TOKEN` (itself an App installation token) can create check runs with `checks: write` is widely relied on but was not confirmed from docs here.

## 4. Posting results, sticky comments, rate limits and concurrency

### Takeaway
A single sticky issue comment, found by a hidden HTML marker and updated with `PATCH`, is the most visible and least noisy output. A check run adds a pass/neutral signal and a 65,535-character Markdown summary, and labels make the risk level filterable. Use a concurrency group with `cancel-in-progress` to drop superseded `synchronize` runs.

### Cited Findings
- PR comments go through the Issues endpoints: "Every pull request is an issue, but not every issue is a pull request." The create endpoint is `POST .../issues/{issue_number}/comments`, the update endpoint is `PATCH .../issues/comments/{comment_id}`, and the list endpoint is `GET .../issues/{issue_number}/comments`. — [Issue comments REST](https://docs.github.com/en/rest/issues/comments)
- Create "triggers notifications", and "Creating content too quickly using this endpoint may result in secondary rate limiting". The update docs carry no notification warning. — [Issue comments REST](https://docs.github.com/en/rest/issues/comments)
- Check runs are created with `POST /repos/{owner}/{repo}/check-runs`. `output.summary` and `output.text` each allow up to 65,535 characters of Markdown, with up to 50 annotations per request. Conclusions include `neutral`, `success`, `failure` and `action_required`. — [Check runs REST](https://docs.github.com/en/rest/checks/runs)
- Rate limits: `GITHUB_TOKEN` gets 1,000 requests per hour per repository, or 15,000 per hour on Enterprise Cloud. Secondary limits allow no more than 80 content-generating requests per minute and 500 per hour. — [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- Concurrency syntax from the docs:
  ```yaml
  concurrency:
    group: ${{ github.workflow }}-${{ github.ref }}
    cancel-in-progress: true
  ```
  and the fallback form `group: ${{ github.head_ref || github.run_id }}`. — [Workflow syntax: concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)

### Inferences
- Sticky-comment pattern: embed a fixed HTML comment marker such as `<!-- pr-triage:v1 -->` in the comment body. On each run, list the PR's comments, filter by the marker and by the bot author, then `PATCH` the match or create one if none exists. Filtering by author stops a contributor from planting the marker in their own comment to hijack updates. Updating instead of creating avoids a notification per push and pressure on the secondary limit.
- Under `pull_request_target`, `github.ref` is the default branch, so `${{ github.ref }}` would put every PR in one concurrency group and runs would cancel each other. Key the group on the PR number instead, for example `github.event.pull_request.number`. Under `workflow_run`, key it on the head SHA or the resolved PR number. This exact expression was not verified in the docs; the docs examples use `github.ref` and `github.head_ref`.
- PR reviews need `pull-requests: write` and appear as review state, which can read as an approval or a block. A neutral comment or check run fits a triage signal better.
- Never use `failure` as a check-run conclusion for "review recommended". If a repository makes the check required, a high-risk prediction would block merges. `neutral` or `action_required` are safer, although the semantics of `action_required` were not checked this session.

### Gaps
- Job summaries (`GITHUB_STEP_SUMMARY`) were not verified against the docs this session. They are visible only on the run page, not on the PR.

## 5. Action types, publishing, immutability and supply-chain hardening

### Takeaway
Build a JavaScript action on `node24`, bundled into one file. It runs on all operating systems and is faster than Docker, and as of 2026-09-23 Node 24 is the only runtime GitHub offers for JavaScript actions. Publish through immutable releases. Tell users to pin by full commit SHA, or to adopt the workflow lockfiles that reached general availability in October 2026, and to keep pins current with Dependabot.

### Cited Findings
**Action types**
- Docker container actions run only on Linux and are slower "because of the latency to build and retrieve the container". JavaScript actions run directly on the runner, faster, and work on Linux, macOS and Windows. Composite actions bundle multiple workflow steps. — [Custom actions](https://docs.github.com/en/actions/concepts/workflows-and-actions/custom-actions)
- Node 20 is no longer available as of 2026-09-23: "Runners now use Node 24 for JavaScript actions." Maintainers should set `runs.using` to `node24`, and the `ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION` opt-out has been removed. — [Changelog 2026-09-24](https://github.blog/changelog/2026-09-24-node-20-is-no-longer-available-in-github-actions/) (read at [blog.github.com](https://blog.github.com/changelog/2026-09-24-node-20-is-no-longer-available-in-github-actions/))
- For script injection, the docs recommend "a JavaScript action that processes the context value as an argument". — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)

**Marketplace publishing**
- Requirements: a public repository, a single `action.yml` or `action.yaml` at the repository root, a unique `name`, accepted Marketplace terms, two-factor authentication, and publishing by tagging a release. "Verified creator" is a partner badge, not a requirement. — [Publish in GitHub Marketplace](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace)

**Immutability and provenance**
- Immutable releases became generally available on 2025-10-28. Assets "can't be added, modified, or deleted", and tags "can't be deleted or moved". The releases receive signed Sigstore attestations. The setting is enabled per repository or organization, and existing releases stay mutable unless republished. — [Changelog 2025-10-28](https://github.blog/changelog/2025-10-28-immutable-releases-are-now-generally-available/) (read at [blog.github.com](https://blog.github.com/changelog/2025-10-28-immutable-releases-are-now-generally-available/))
- Artifact attestations give SLSA v1.0 Build Level 2 on their own, and Level 3 when the build runs in a reusable workflow. Public repositories use the Sigstore Public Good instance with a public transparency log. Private repositories use GitHub's Sigstore instance, which has no transparency log. Attestations are "not a guarantee that an artifact is secure." — [Artifact attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations)
- The 2026 roadmap (published 2026-03-26) lists "moving away from mutable references and towards immutable releases with stricter release requirements" for action authors as "Future", with no date. — [Roadmap](https://github.blog/security/supply-chain-security/whats-coming-to-our-github-actions-2026-security-roadmap/) (read at [blog.github.com](https://blog.github.com/news-insights/product-news/whats-coming-to-our-github-actions-2026-security-roadmap/))

**Pinning, lockfiles and Dependabot**
- "Pin references to actions to a commit SHA", and verify the SHA comes from the action's own repository, not a fork. Pin to a tag only if you trust the creator, because tags "can be moved or deleted". A lockfile "supersedes SHA pinning for repositories that adopt it." Dependabot version updates open PRs to update actions. — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- A repository, organization or enterprise policy can "Require actions to be pinned to a full-length commit SHA", including GitHub-authored actions. Reusable workflows can still be referenced by tag. — [Repository Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
- The "Require lockfile" policy blocks runs of targeted workflows that aren't onboarded to the repository's lockfile. It covers step-level `uses:` only, not job-level reusable workflows. — [Control workflow execution](https://docs.github.com/actions/how-tos/administer/control-workflow-execution)
- Workflow lockfiles entered public preview on 2026-10-14 and reached general availability on 2026-10-28. — [Changelog 2026-10-28 (search result)](https://github.blog/changelog/2026-10-28-github-actions-workflow-lockfiles-are-generally-available); [Workflow dependency lockfiles docs](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles); [Enforce workflow lockfiles](https://docs.github.com/en/actions/how-tos/administer/enforce-workflow-lockfiles)
- Conflicting descriptions of the lockfile format: the March 2026 roadmap describes a "`dependencies:` section in workflow YAML". Third-party write-ups of the general-availability release describe `.github/workflows/actions.lock`, generated by a `gh actions-lock` extension. Neither page was read in full this session, so verify against the docs above. — [Roadmap](https://blog.github.com/news-insights/product-news/whats-coming-to-our-github-actions-2026-security-roadmap/); [InfoQ](https://infoq.com/news/2026/11/github-actions-lockfiles-ga)
- Pinning to a SHA also skips GitHub's backported checkout hardening, so SHA-pinned workflows need active upgrades, for example through Dependabot. — [Changelog 2026-06-18](https://github.blog/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout/)
- CodeQL can detect vulnerable workflows, and OpenSSF Scorecards checks for script injection and token permissions. — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)

**Cautionary incident: tj-actions/changed-files (CVE-2025-30066)**
- Versions before 46 allowed remote attackers to discover secrets by reading Actions logs. CISA added the CVE to its Known Exploited Vulnerabilities catalog together with CVE-2025-30154 (reviewdog/action-setup). — [CISA alert](https://www.cisa.gov/news-events/alerts/2025/03/18/supply-chain-compromise-third-party-github-action-cve-2025-30066); [NVD](https://nvd.nist.gov/vuln/detail/cve-2025-30066)
- StepSecurity reported the attack on 2025-03-14. The attacker repointed the action's version tags to a malicious commit, which printed secrets into workflow logs, and public repositories were the main exposure. The compromise is linked to an earlier compromise of reviewdog/action-setup@v1 through tj-actions/eslint-changed-files, which enabled theft of a personal access token. — [Unit 42](https://unit42.paloaltonetworks.com/?p=138681); [Wiz](https://www.wiz.io/de-de/blog/github-action-tj-actions-changed-files-supply-chain-attack-cve-2025-30066) (secondary sources summarized via search; not read in full)

### Inferences
- The tj-actions attack worked because users referenced mutable tags. A triage action that holds model-API keys is an equally attractive target. Publishing through immutable releases, documenting SHA or lockfile pinning, and minimizing the action's own third-party dependencies all reduce that exposure.
- Bundle the JavaScript action into one committed file, and keep runtime dependencies to an HTTP client and Octokit. Bundling is common practice; no GitHub source for it was gathered this session.
- Docker would add image-pull latency and a Linux-only limit for no benefit. A composite action would push logic into shell `run:` steps, where the injection risk is highest.

### Gaps
- The status of the earlier "immutable actions" program, which published actions as OCI packages, was not verified. The roadmap lists secure publishing as future work.
- Whether Marketplace now requires immutable releases. The publishing docs do not mention them.

## 6. Script and expression injection

### Takeaway
Never interpolate `${{ github.event.pull_request.* }}` into `run:`. Pass untrusted values through an intermediate `env:` variable, or better, as an input to a JavaScript action.

### Cited Findings
- The docs name `github.event.pull_request.title` as an example of untrusted input. They give two remedies: a JavaScript action that receives the value as an input, for example `with: title: ${{ github.event.pull_request.title }}`, or an intermediate environment variable, for example `env: TITLE: ${{ github.event.pull_request.title }}`, referenced in the script as a shell variable. — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- OpenSSF Scorecards and CodeQL both detect script injection in workflows. — [Secure use](https://docs.github.com/en/actions/reference/security/secure-use)

### Inferences
- The cleanest design avoids expressions entirely. The action reads the PR number from the event payload in JavaScript and fetches the title, body and diff through the API, so no untrusted string ever passes through the expression engine or a shell.
- In a `workflow_run` design, fields such as the head branch name in `github.event.workflow_run` are also attacker-controlled. The same rule applies to them.

### Gaps
- The full list of untrusted context fields, such as `body` and `head_ref`, was not captured from the page this session. Only `title` is named in the extracted text.

## 7. Getting the diff: endpoints, size limits and huge PRs

### Takeaway
Fetch the PR with `GET /repos/{owner}/{repo}/pulls/{pull_number}` and the `application/vnd.github.diff` media type. When that returns 406 `too_large`, fall back to `GET .../pulls/{pull_number}/files`, which is paginated at up to 100 per page and capped at 3,000 files. Above that cap, mark the result as degraded instead of guessing.

### Cited Findings
- `GET /repos/{owner}/{repo}/pulls/{pull_number}` accepts the `application/vnd.github.diff` media type. 406 ("Unacceptable") is among the documented status codes, without further detail. — [Pulls REST](https://docs.github.com/en/rest/pulls/pulls)
- `GET /repos/{owner}/{repo}/pulls/{pull_number}/files`: "Responses include a maximum of 3000 files." The default page size is 30, and `per_page` accepts up to 100. — [Pulls REST](https://docs.github.com/en/rest/pulls/pulls)
- Observed 406 messages say the diff "exceeded the maximum number of lines (20000)" or "exceeded the maximum number of files (300)", and suggest the list-files API or a local clone instead. — [reviewdog issue #1696](https://github.com/reviewdog/reviewdog/issues/1696); [danger issue #1489](https://github.com/danger/danger/issues/1489); [jp PR #642, fallback to `/files`](https://github.com/dcdpr/jp/pull/642)
- GitHub Enterprise Server documentation lists PR diff caps of 20,000 loadable lines or 1 MB of raw diff, and 300 files per diff. — [Repository limits (GHES 3.15)](https://docs.github.com/en/enterprise-server@3.15/repositories/creating-and-managing-repositories/repository-limits) (GHES docs; github.com limits may differ)

### Inferences
- Huge-PR strategy: (a) try the unified diff; (b) on 406, page through `/files`, where each entry carries a per-file patch; (c) rank files by risk signals such as path patterns (workflows, lockfiles, authentication code) and size, and send a token-budgeted subset to the model; (d) report in the comment that the analysis was partial and raise the human-review probability. For a triage tool, a confident score from a truncated diff is worse than an explicit "too large, review manually".
- The `.github/workflows/` path deserves special weight, because GitHub itself tells approvers to watch it.

### Gaps
- Official github.com documentation of the 20,000-line and 300-file caps was not found. The evidence is GHES docs and error messages in issue trackers.
- Whether `/files` entries omit the `patch` field for large or binary files was not verified.

## 8. Alternatives: GitHub App and reusable workflows, with a recommendation

### Takeaway
A GitHub App removes the fork-secret problem entirely, because keys live on the operator's server and webhooks arrive regardless of who opened the PR. In exchange, the operator must host a service and hold custody of every customer's code and keys. A distributable Action keeps keys and data under the repository owner's control at zero hosting cost. Ship the Action first, built on the `workflow_run` pattern, and consider an App later as a hosted tier.

### Cited Findings
- Actions run on GitHub-hosted or self-hosted runners and react to events in their own repository, with access limited to that repository. Apps "run persistently on a server or compute infrastructure that you provide", react to webhooks, and are installed by an owner who chooses which repositories the App can access. — [Deciding when to build a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app)
- Apps use short-lived installation tokens, and their rate limit "scales with the number of repositories". Per the rate-limit docs, the base is 5,000 requests per hour, plus 50 per hour for each repository beyond 20 and each user beyond 20, up to 12,500 per hour (15,000 on Enterprise Cloud). — [Deciding when to build a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app); [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- Only GitHub Apps can write check runs. — [Check runs REST](https://docs.github.com/en/rest/checks/runs)
- Reusable workflows can provide build isolation for SLSA Build Level 3. — [Artifact attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations)
- The 2026 roadmap plans secrets that "are no longer implicitly inherited", scoped to repositories, branches, environments, workflow paths or trusted reusable workflows. Preview was targeted for mid-to-late 2026. — [Roadmap](https://blog.github.com/news-insights/product-news/whats-coming-to-our-github-actions-2026-security-roadmap/)

### Inferences
| Attribute | Distributable Action (`workflow_run`) | GitHub App (hosted service) | Reusable workflow (central repo) |
|---|---|---|---|
| Who holds the model-API keys | Repository owner (Actions secrets) | Operator, or owner-supplied keys stored by the operator | Caller's secrets, passed in |
| Who sees PR code and diffs | GitHub runner and the model APIs only | Also the operator's server | Same as the Action |
| Fork PRs | Needs the two-workflow pattern | Native: the webhook fires and no repository secret is involved | Same as the Action |
| Multi-repo install | Copy workflow files into each repository | One install covers chosen repositories or the whole organization | One call per repository; centrally versioned |
| Hosting cost | None (runner minutes) | Server, queue and uptime are the operator's burden | None |
| Check runs | Via `GITHUB_TOKEN`, if `checks: write` works (unverified) | Fully supported | Same as the Action |
| Supply-chain blast radius | Per release; users pin a SHA | Operator compromise reaches every installed repository | Callers referencing by tag get updates automatically, good or bad |

- Recommendation, ranked:
  1. A JavaScript action on `node24`, documented with a two-file workflow: an unprivileged `pull_request` trigger and a privileged `workflow_run` job that reads the PR through the API, never checks out code, declares explicit minimal `permissions:` and uses a per-PR concurrency group. Also document a single-workflow `pull_request_target` variant for private repositories and admins who choose to allow it.
  2. Provide a reusable workflow as a convenience wrapper for organizations.
  3. Add a GitHub App only if a hosted, zero-configuration product is wanted. It is the cleanest fork story, but custody of private code and keys moves to the operator, which raises the security bar for "accuracy and security are critical".

### Gaps
- No primary-source cost figures for hosting a webhook service were gathered.
- The status of the roadmap's scoped secrets as of December 2026 was not verified.

## 9. OIDC: avoiding long-lived API keys

### Takeaway
OIDC replaces stored secrets only with providers that accept GitHub's OIDC token through a trust relationship, which the docs describe for cloud providers such as AWS, Azure, GCP and HashiCorp Vault. For third-party model APIs this works only indirectly: use OIDC to reach a cloud secret manager or a cloud-hosted model endpoint. Fork-PR `pull_request` runs cannot use it either way, because the token cannot hold write scopes and `id-token` has no read level.

### Cited Findings
- OIDC lets workflows "exchange short-lived tokens directly from your cloud provider" after setting up a trust with "a cloud provider that supports OIDC". The docs name AWS, Azure, GCP, HashiCorp Vault "and others". — [OpenID Connect](https://docs.github.com/en/actions/concepts/security/openid-connect)
- Requesting the OIDC token requires `id-token: write`, and `id-token` accepts only `write` or `none`. — [Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- For fork PRs on events other than `pull_request_target`, write permissions become read-only. — [Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- The 2026 roadmap does not mention OIDC changes. — [Roadmap](https://blog.github.com/news-insights/product-news/whats-coming-to-our-github-actions-2026-security-roadmap/)

### Inferences
- Since `id-token` has no read level and fork PR runs downgrade write to read, the OIDC token is most likely unavailable to fork `pull_request` runs. It is available in `workflow_run` and `pull_request_target` jobs, which run with the base repository's privileges. This needs confirmation.
- Practical options: (a) store the API key in AWS Secrets Manager, GCP Secret Manager or Vault, and fetch it at runtime through OIDC role assumption scoped by subject claim to the repository and workflow. This shortens the key's exposure inside GitHub but still uses a long-lived provider key. (b) Call Claude through a cloud platform whose IAM accepts GitHub OIDC, which removes the long-lived key for the explanation step. Whether Claude is offered on such platforms in December 2026 was not verified this session.

### Gaps
- Whether SubQ Snap, TypeSafe Jev, or Anthropic's first-party API accept GitHub OIDC tokens, or any workload identity federation, directly. No sources were checked, so treat this as unknown and ask the vendors.
- OIDC behaviour on fork PRs is not documented on the OIDC concepts page.
