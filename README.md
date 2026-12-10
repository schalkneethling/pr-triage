# pr-triage

pr-triage is a GitHub Action that posts one advisory comment on each pull request. The comment answers two separate questions:

- **Review needed:** would a careful reviewer, human or agent, find problems? An agent review loop can act on this.
- **Human sign-off:** does the change need a person's judgment or accountability? A review loop between agents can converge without anyone checking that the change is what people want. The Action recommends sign-off for protected and critical paths, first-time contributors, product or policy decisions, changes that are hard to undo or hard to verify, security concerns, high complexity, blast radius or potential damage, and changes whose blast radius and complexity are both medium.

Rules computed in code set a floor; the decision model (SubQ Snap) can add reasons but never remove one. When the model fails, the Action recommends both. The repository also holds the evaluation harness that measured the approach on eslint/eslint; see [the latest evaluation](reports/) and [the design report](reports/PR%20review%20triage%20GitHub%20Action.md).

## Using the Action

Add a SubQ API key as the repository secret `SUBQ_API_KEY`, then add this workflow. Pin the Action to a full commit SHA, not a tag.

```yaml
name: PR triage
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read        # the config file on the default branch
  pull-requests: write  # read the PR, write the comment
concurrency:
  group: pr-triage-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  triage:
    runs-on: ubuntu-latest
    steps: # no actions/checkout: everything comes from the API
      - uses: schalkneethling/pr-triage@<full-commit-sha>
        with:
          subq-api-key: ${{ secrets.SUBQ_API_KEY }}
```

The Action never checks out or runs PR code. It skips PRs opened by bots, PRs from forks (not supported yet), and drafts. Without a key, which is the case for Dependabot PRs, it logs a warning and exits without failing.

Optional settings live in `.github/pr-triage.json`, read from the default branch so a PR cannot change its own assessment. Editing that file always asks for human sign-off. Every key is optional:

```json
{
  "criticalPaths": ["src/auth/**", "src/billing/**"],
  "sharedDirs": ["src/shared/"],
  "protectedPaths": ["migrations/**"],
  "testPaths": ["test/**", "**/*.test.*"],
  "docsPaths": ["docs/**", "**/*.md"],
  "reviewThreshold": 0.2682,
  "concernThreshold": 0.5,
  "calibration": { "slope": 0.7035, "intercept": 0.3831 },
  "skipDrafts": true
}
```

The calibration and review threshold defaults were fitted on eslint/eslint, so treat the review-needed percentage as a rough guide on other repositories. Set `"calibration": null` to show the model's raw probability instead.

Outputs: `human-signoff`, `review-needed` (both `true` or `false`), `review-probability` and `risk`.

**Feedback:** each comment asks for a 👍 or 👎 reaction and carries its scores and features in a hidden, base64-encoded block, so a later script can measure the Action against your verdicts. The comment is updated on every push, and earlier reactions stay on it.

To see the comment for any PR without posting it:

```bash
npm run preview -- eslint/eslint 21649
```

After changing code under `src/`, rebuild the bundle the Action runs and commit `dist/` with the change:

```bash
npm run build
```

## Setup

You need Node 24 or later, the GitHub CLI signed in (`gh auth login`), and the 1Password desktop app with its CLI integration turned on.

```bash
npm install
```

Secrets come from [Varlock](https://varlock.dev) through `.env.schema`, so none are stored in the repository:

| Variable | Source | Used by |
|---|---|---|
| `GITHUB_TOKEN` | `gh auth token` | `mine`, `preview` |
| `SUBQ_API_KEY` | 1Password, `op://dev/SUBQ_API_KEY/SUBQ_API_KEY` | `decide`, `preview` |

Locally the 1Password desktop app authorises each run, so no service account is needed. Approve its prompt when a command starts; an unanswered prompt fails with "authorization timeout".

## Evaluation harness

Run the steps in order. Every step caches its output in `data/` (ignored by git), so a rerun only does what is missing.

```bash
npm run mine       # merged PRs since 2022, reviews, and diffs for PRs since 2024
npm run label      # proxy labels from review history
npm run features   # features and rule floors from the cached diffs
npm run decide     # Snap answers for every PR, newest first; add -- --limit 50 to sample
npm run report     # writes data/report.md
```

## What the label means

A PR is positive when a reviewer other than the author requested changes, left at least two inline comments, or the PR was later reverted. This label is a proxy: it counts any reviewer feedback, including small style comments, and it misses problems nobody caught. Only merged PRs are included, so PRs that were rejected outright are not in the data.

## Avoiding leaks from the future

Every input must be something a bot could have seen when the PR first asked for review:

- **Diffs** are taken at the commit the first reviewer saw (`base...firstReviewCommit`), because the final diff already contains the fixes that reviewers asked for. PRs with no review use their final head commit. The report shows the positive rate for each diff source, so a gap between them is visible.
- **Author history** counts only PRs merged before this PR was opened. GitHub reports the author's association as it is today, so only the stable "maintainer" association (owner, member, collaborator) is used as a feature.
- **Titles and descriptions** are the current versions; authors can edit them after review. This is a small, known leak.
- **The split is by date:** the oldest 60% of PRs train the baseline, the next 20% calibrate and choose thresholds, and the newest 20% are the test set.

## Layout

| Path | Role |
|---|---|
| `src/mine.ts`, `src/github.ts` | GitHub GraphQL and REST mining, with rate-limit handling |
| `src/labels.ts` | Proxy labels and revert detection |
| `src/features.ts`, `src/repo-config.ts` | Features, trusted facts and rule floors; eslint's critical paths |
| `src/action/` | The Action: event handling, PR data, triage, comment, config |
| `src/policy.ts` | The two verdicts, derived from rule floors and model answers |
| `src/providers/` | The decision-provider port and the SubQ adapter |
| `src/questions.ts` | Questions asked of the model, and the state it sees |
| `src/logistic.ts`, `src/metrics.ts` | Logistic regression, Platt scaling, AUROC, Brier score, reliability bins |
| `src/report.ts` | The date-based split and the Markdown report |

## Checks

```bash
npm run typecheck
npm test
```
