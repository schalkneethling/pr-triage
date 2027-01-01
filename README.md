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

### Observation log

Changes that alter verdicts wait until 10 PRs have been judged, so one surprising comment cannot drive a change. The log lives in `observations/log.json`, which git ignores, so notes about your PRs stay on your machine.

```bash
npm run observe -- collect schalkneethling/bcd-embed   # read every pr-triage comment since 2026-12-01
npm run observe -- judge schalkneethling/bcd-embed#331 --signoff right --review unsure --checks-sufficient no --wrong-reason dependencies --note "..."
npm run observe -- list
npm run observe -- summary
```

Since 0.2.0 the comment's hidden data keeps every earlier verdict on the PR, with its commit, so a push no longer erases the first one. The log judges human sign-off on the latest verdict, which covers the version that merges, and review needed on the first verdict, made before any fixes from review. When someone other than the author reviewed before the Action's first run, `list` shows review needed as "n/a".

`collect` reads the verdict from each comment's hidden data block and records what happened afterwards: merged or not, reviews, and commits pushed after the assessment. It remembers the repositories, so later runs need no arguments, and it never overwrites a judgment. `judge` takes `right`, `wrong` or `unsure` for each verdict, the reason codes that were wrong (the part before the colon, such as `dependencies`), reasons that were missing, and a note. These commands need only a GitHub token, so they use `gh auth token` directly instead of Varlock, which would also ask 1Password for the SubQ key.

`collect` also records the deterministic checks on the latest assessed commit: each check run and commit status with its result, which of them the base branch requires (from rulesets and branch protection), required checks that never reported, and whether the PR changed check configuration such as workflows or test, lint and type-check config. `judge --checks-sufficient yes|no|unsure` records whether passing checks would have been enough to skip human sign-off. Nothing here changes a verdict yet: the answers show whether a rule that gives credit for checks would remove sign-off where it was not needed.

`summary` applies the rules agreed before collecting: change a rule when it misfires on 2 or more judged PRs; change a threshold or a question when a verdict is wrong 3 or more times in the same direction. Crashes and factually broken comments are bugs and get fixed at once.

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
| `GITHUB_TOKEN` | `gh auth token` | `screen`, `mine`, `comments`, `preview` |
| `SUBQ_API_KEY` | 1Password, `op://dev/SUBQ_API_KEY/SUBQ_API_KEY` | `decide`, `decide-files`, `preview` |

Locally the 1Password desktop app authorises each run, so no service account is needed. Approve its prompt when a command starts; an unanswered prompt fails with "authorization timeout".

## Evaluation harness

Run the steps in order. Each step works on one repository and caches its output in `data/<owner>/<name>/` (ignored by git), so a rerun only does what is missing. A cache from before there was one folder per repository sits directly in `data/` and is not found. Move its contents into `data/eslint/eslint/` to keep using it, including the model's answers already paid for. The repository is eslint/eslint unless you pass one that `REPOS` in `src/repo-config.ts` lists, for example `npm run label -- --repo owner/name`.

```bash
npm run mine       # merged PRs in the history window; reviews and diffs for the evaluation window
npm run label      # proxy labels from review history
npm run features   # features and rule floors from the cached diffs
npm run decide     # Snap answers for every PR, newest first; add -- --limit 50 to sample
npm run report     # writes report.md in the repository's data folder
```

`npm run comments` is a separate step that runs after `mine`. For each evaluation PR it records which files drew inline review comments, who wrote each comment, whether it starts a thread or replies to one, and the commit and line it was made on. It stores no comment text. It reads the repository's `prs.json` and never rewrites it, so the set of evaluated PRs stays as mined. The result, `review-comments.jsonl`, is the ground truth for measuring whether per-file flags point at the files reviewers discussed.

### Which files reviewers comment on

`npm run orderings` measures how well an ordering of a PR's files puts the files reviewers commented on first. It scores simple orderings that use no model, then a fitted baseline that combines them. Together they set the bar a decision model's per-file answers have to beat. It reads the cached diffs and review comments, calls no API, and writes `data/file-orderings.md`. It covers every repository in `REPOS` unless you name some: `npm run orderings -- eslint/eslint uswds/uswds`.

A PR is scored when its diff changes five or more files and a person other than the author started a review thread on at least one of them. The files are those of the cached diff, the one the first reviewer saw, so a file that first appeared in a later commit is not counted.

The orderings are: the diff's own order; largest change first; code, then tests, then docs (the order the Action already uses when it has to cut a diff), with and without largest first inside each group; and the files that most often drew comments in earlier PRs first. The last one reads only PRs that merged before the scored PR opened. A random ordering and a perfect one bracket them.

The report gives four measures. Ranking quality is the chance that a commented file comes before an uncommented one from the same PR; chance gives 0.50. The others are how often the first file is a commented one, how many commented files fall in the first third of a PR's files and how many changed lines that third holds, and how much of each PR a reviewer must read to reach 90% of all commented files.

The second half of the report is the fitted baseline: a logistic regression over facts about each file that code can compute when the PR opens (size, share of the PR, new or deleted, type, group, depth, past comment rate). It is fitted twice for each repository: on the oldest 60% of that repository's scorable PRs, and on every scorable PR of the other repositories, which is what a repository with no review history would get. Both are scored against the simple orderings on the newest 20% of each repository's scorable PRs. The middle 20% is held back for choosing how many files to flag.

### Asking the model about each file

`npm run decide-files -- --variant whole-pr --max-requests 251` asks Snap two yes/no questions about every changed file of the held-out PRs: would a reviewer leave an inline comment on it, and does it hold a decision that tests, type checks and linters cannot confirm. `--variant whole-pr` sends two questions per file and usually one request per PR. It splits a PR over several requests when the PR has more than 128 files to ask about, which is Snap's limit of 256 questions, or more text than one request holds. `--variant one-file` sends one request per file. Lockfiles and binary files get no question and score zero. `--max-requests` is required, because every request costs money. The run does not start a PR it cannot finish within that number. A request sent again after a rate limit or a server error counts too, and when none is left the PR fails and is asked again on the next run. `--part test` switches from the calibration part to the test part. Answers are cached per PR and variant, so a second run sends only what is missing.

`npm run report-files` scores those answers with the same measures as `orderings`, next to the simple orderings and the fitted baseline, on the PRs that have answers in both variants. Besides one ordering per answer, it scores the mean of the two answers, and that mean combined with the baseline fitted on the other repositories. `--variant whole-pr` scores one variant alone, and `--part test` scores the test part. It writes `data/file-decisions-calibration.md` or `data/file-decisions-test.md`.

The calibration part chose the settings: the whole-PR variant, with the mean of the two answers as the main result. The test part was then scored once with those settings, so its numbers are the ones to quote.

### Choosing repositories to evaluate

`REPOS` holds eslint/eslint plus five repositories chosen for file types eslint lacks: alphagov/govuk-frontend and uswds/uswds (HTML templates and Sass), WordPress/gutenberg (TypeScript), go-gitea/gitea (Go) and bevyengine/bevy (Rust). The five use the generic default paths, and their evaluation windows are sized to roughly eslint's number of PRs. Only eslint has been through `features`, `decide` and `report` so far.

`mine` fetches reviews only for PRs in the evaluation window. Older PRs feed the author history and revert detection, which read no reviews, and leaving their reviews out keeps the listing inside GitHub's hourly GraphQL budget. Mining a busy repository still uses most of the hourly REST budget of 5,000 requests, which every tool using the same GitHub login shares.

`npm run screen -- owner/name [owner/name ...]` samples the newest 400 merged PRs of each repository named and prints three tables. The first shows how many PRs people wrote, how many touch five or more files, and how many have a review thread that a person other than the author started. A PR with both is one that per-file flags can be measured on. The other two tables split the changed files, and the files reviewers commented on, by file type. Screening needs no entry in `REPOS` and fetches no diffs. Each sample is cached as `screen.json`; delete that file to sample again.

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
| `src/review-comments.ts` | Where inline review comments landed, per PR |
| `src/commented-files.ts` | The files of each PR that a reviewer started a thread on |
| `src/orderings.ts` | File orderings that use no model, scored against those files |
| `src/file-model.ts`, `src/file-report.ts` | The fitted per-file baseline and the report that `orderings` writes |
| `src/screen.ts` | Screening candidate repositories before mining them |
| `src/labels.ts` | Proxy labels and revert detection |
| `src/features.ts`, `src/repo-config.ts` | Features, trusted facts and rule floors; eslint's critical paths |
| `src/action/` | The Action: event handling, PR data, triage, comment, config |
| `src/policy.ts` | The two verdicts, derived from rule floors and model answers |
| `src/observe/` | The observation log: collect, judge, list, summary |
| `src/providers/` | The decision-provider port and the SubQ adapter |
| `src/questions.ts` | Questions asked of the model, and the state it sees |
| `src/file-questions.ts`, `src/file-pipeline.ts` | The per-file questions for the model, the requests that carry them, and the runner that sends them under a request cap |
| `src/logistic.ts`, `src/metrics.ts` | Logistic regression, Platt scaling, AUROC, Brier score, reliability bins |
| `src/split.ts`, `src/report.ts` | The date-based split and the Markdown report |

## Checks

```bash
npm run typecheck
npm test
```

CI runs both on every pull request and on `main`, then runs `npm run build` and fails when the committed `dist/index.js` differs from the result. Run `npm run build` and commit the bundle whenever you change code the Action uses.
