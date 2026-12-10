# Evaluation report: review_needed on 2026-12-09

Decision model `subq-snap-1.3`, prompt version `v2`. Thresholds are chosen on the calibration split to reach 80.0% recall, then applied unchanged to the test split.

## Data and labels

| Split | PRs | Positive | Created from | Created to | With Snap answer |
|---|---|---|---|---|---|
| train | 856 | 282 (32.9%) | 2024-01-01 | 2025-09-16 | 856 |
| calibration | 285 | 88 (30.9%) | 2025-09-16 | 2026-05-22 | 285 |
| test | 286 | 71 (24.8%) | 2026-05-23 | 2026-12-08 | 286 |

Label reasons (a PR can have several): inline-comments 421, changes-requested 118, reverted-by 1.

| Diff taken at | PRs | Positive rate |
|---|---|---|
| first-review | 1362 | 32.4% |
| head | 65 | 0.0% |

## Results on the test split

286 test PRs (71 positive), calibrated on 285. Every row uses the same PRs. 

| Model | AUROC [95% CI] | Brier | Log loss |
|---|---|---|---|
| Features: logistic regression | 0.811 [0.749, 0.865] | 0.151 | 0.487 |
| Snap: raw probability | 0.808 [0.749, 0.861] | 0.157 | 0.492 |
| Snap: Platt-calibrated | 0.808 [0.749, 0.861] | 0.144 | 0.444 |
| Features + Snap: logistic regression | 0.849 [0.800, 0.894] | 0.133 | 0.433 |

Paired bootstrap of the AUROC difference against "Features: logistic regression" (2,000 resamples of the same test PRs). An interval that contains 0 means the test set cannot tell the two apart.

| Model | AUROC difference [95% CI] | Resamples where it is better |
|---|---|---|
| Snap: raw probability | -0.002 [-0.062, 0.063] | 47.0% |
| Snap: Platt-calibrated | -0.002 [-0.062, 0.063] | 47.0% |
| Features + Snap: logistic regression | +0.038 [0.012, 0.068] | 99.9% |

At the threshold that gave 80.0% recall on the calibration split. "Review rate" is the share of all PRs flagged.

| Policy | Threshold | Recall | Precision | Review rate |
|---|---|---|---|---|
| Rule floors only | - | 46.5% | 34.7% | 33.2% |
| Features: logistic regression | 0.257 | 83.1% | 42.1% | 49.0% |
| Features: logistic regression OR rule floor | 0.257 | 90.1% | 36.4% | 61.5% |
| Snap: raw probability | 0.122 | 76.1% | 48.6% | 38.8% |
| Snap: raw probability OR rule floor | 0.122 | 90.1% | 39.5% | 56.6% |
| Snap: Platt-calibrated | 0.268 | 76.1% | 48.6% | 38.8% |
| Snap: Platt-calibrated OR rule floor | 0.268 | 90.1% | 39.5% | 56.6% |
| Features + Snap: logistic regression | 0.246 | 83.1% | 51.3% | 40.2% |
| Features + Snap: logistic regression OR rule floor | 0.246 | 90.1% | 39.8% | 56.3% |

Recall when only a fixed share of PRs can be reviewed (the top-scored ones):

| Model | Recall at 20% reviewed | Recall at 50% reviewed |
|---|---|---|
| Features: logistic regression | 47.9% | 83.1% |
| Snap: raw probability | 50.7% | 80.3% |
| Snap: Platt-calibrated | 50.7% | 80.3% |
| Features + Snap: logistic regression | 52.1% | 87.3% |
| Random order | 20.0% | 50.0% |

## Calibration on the test split

Equal-mass bins: each row holds about the same number of PRs. A calibrated model has "predicted" close to "observed".

**Features: logistic regression**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.01–0.07 | 3.8% | 4.3% |
| 48 | 0.07–0.16 | 12.9% | 4.2% |
| 48 | 0.16–0.24 | 19.8% | 16.7% |
| 47 | 0.25–0.41 | 32.2% | 23.4% |
| 48 | 0.41–0.62 | 51.5% | 37.5% |
| 48 | 0.62–1.00 | 78.3% | 62.5% |

**Snap: raw probability**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.00–0.01 | 0.7% | 2.1% |
| 48 | 0.01–0.04 | 1.9% | 6.3% |
| 48 | 0.04–0.08 | 6.0% | 20.8% |
| 47 | 0.08–0.13 | 10.9% | 19.1% |
| 48 | 0.14–0.30 | 20.1% | 37.5% |
| 48 | 0.30–0.98 | 54.9% | 62.5% |

**Snap: Platt-calibrated**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.01–0.06 | 4.4% | 2.1% |
| 48 | 0.06–0.13 | 8.3% | 6.3% |
| 48 | 0.13–0.21 | 17.4% | 20.8% |
| 47 | 0.21–0.28 | 25.0% | 19.1% |
| 48 | 0.28–0.45 | 35.4% | 37.5% |
| 48 | 0.45–0.96 | 62.7% | 62.5% |

**Features + Snap: logistic regression**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.01–0.05 | 2.9% | 2.1% |
| 48 | 0.05–0.10 | 7.1% | 0.0% |
| 48 | 0.10–0.17 | 12.4% | 16.7% |
| 47 | 0.17–0.29 | 23.3% | 21.3% |
| 48 | 0.29–0.55 | 41.1% | 41.7% |
| 48 | 0.55–1.00 | 76.4% | 66.7% |

## Human sign-off on the test split

The eslint label measures review needed, not whether a human was needed, so this section reports how often the second verdict fires and why. It cannot say whether those calls were right.

Human sign-off recommended for 133 of 286 PRs (46.5%); 38 of those come from model answers alone, without a rule floor.

| Reason (a PR can have several) | PRs |
|---|---|
| first-time-contributor | 55 |
| rests on a product or policy decision | 31 |
| critical-path | 22 |
| correctness is hard to verify from the PR | 22 |
| dependencies | 19 |
| protected-path | 13 |
| complexity | 11 |
| security-relevant | 9 |
| may be a breaking change | 9 |
| blast radius | 9 |
| blast radius and complexity | 8 |
| potential damage | 6 |
| hard to undo once released | 2 |

| Review needed / human sign-off | PRs | Review label positive |
|---|---|---|
| review / human | 76 | 53.9% |
| review / no human | 35 | 37.1% |
| no review / human | 57 | 19.3% |
| no review / no human | 118 | 5.1% |

## Defaults for the Action

Fitted on the calibration split. They describe eslint and are only a starting point for other repositories.

```json
{
  "calibration": {
    "slope": 0.7035,
    "intercept": 0.3831
  },
  "reviewThreshold": 0.2682
}
```

## Feature weights (standardised, training split)

| Feature | Weight |
|---|---|
| log_additions | 1.46 |
| test_line_share | -0.51 |
| log_prior_merged | -0.48 |
| title_perf | 0.38 |
| log_files_added | 0.38 |
| title_feat | 0.37 |
| touches_lib | 0.35 |
| title_breaking | 0.28 |
| title_fix | -0.24 |
| log_files | -0.23 |
| is_maintainer | -0.21 |
| tests_changed | 0.19 |
| log_deletions | -0.17 |
| title_docs | 0.17 |
| touches_rules | -0.15 |
| critical_files | 0.13 |
| title_chore | -0.13 |
| title_build | 0.13 |
| files_deleted | 0.11 |
| title_refactor | -0.11 |
| shared_files | -0.10 |
| docs_only | -0.08 |
| title_ci | -0.07 |
| files_renamed | 0.06 |
| top_level_dirs | 0.05 |
| log_body_length | -0.05 |
| title_test | -0.04 |
| log_distinct_dirs | 0.03 |

## Snap's factor scores against the label (all splits)

Each PR is placed at the level with the highest probability. If a factor carries signal, the positive rate rises with the level.

| Factor | Level | PRs | Positive rate |
|---|---|---|---|
| blast_radius | small | 1175 | 25.5% |
| blast_radius | medium | 124 | 54.0% |
| blast_radius | large | 128 | 57.8% |
| complexity | low | 1035 | 20.5% |
| complexity | medium | 358 | 57.0% |
| complexity | high | 34 | 73.5% |
| potential_damage | low | 1010 | 20.6% |
| potential_damage | medium | 389 | 56.0% |
| potential_damage | high | 28 | 53.6% |
| irreversible | p ≥ 0.5 | 52 | 63.5% |

## Category sanity check against Conventional Commits title prefixes

ESLint titles start with a type such as `fix:`. Snap sees the title, so this checks the plumbing, not accuracy.

| Title type | Category question | PRs | Answered yes (p ≥ 0.5) |
|---|---|---|---|
| feat | cat_feature | 212 | 84.0% |
| fix | cat_bug_fix | 300 | 97.0% |
| docs | cat_docs | 419 | 99.8% |
| refactor | cat_refactor | 54 | 96.3% |
| test | cat_tests | 86 | 100.0% |
| build | cat_build_ci | 14 | 100.0% |
| ci | cat_build_ci | 44 | 100.0% |
| perf | cat_performance | 10 | 100.0% |

Snap usage: 1427 PRs, 2 with a truncated diff, 9,172,636 input tokens in total (median 3,617 per PR).
