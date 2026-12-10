# Evaluation report: needs_human_review on 2026-12-09

Decision model `subq-snap-1.3`, prompt version `v1`. Thresholds are chosen on the calibration split to reach 80.0% recall, then applied unchanged to the test split.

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
| Snap: raw probability | 0.834 [0.777, 0.884] | 0.157 | 0.507 |
| Snap: Platt-calibrated | 0.834 [0.777, 0.884] | 0.136 | 0.426 |
| Features + Snap: logistic regression | 0.854 [0.803, 0.898] | 0.131 | 0.435 |

Paired bootstrap of the AUROC difference against "Features: logistic regression" (2,000 resamples of the same test PRs). An interval that contains 0 means the test set cannot tell the two apart.

| Model | AUROC difference [95% CI] | Resamples where it is better |
|---|---|---|
| Snap: raw probability | +0.023 [-0.030, 0.081] | 81.0% |
| Snap: Platt-calibrated | +0.023 [-0.030, 0.081] | 81.0% |
| Features + Snap: logistic regression | +0.043 [0.020, 0.071] | 100.0% |

At the threshold that gave 80.0% recall on the calibration split. "Review rate" is the share of all PRs flagged.

| Policy | Threshold | Recall | Precision | Review rate |
|---|---|---|---|---|
| Rule floors only | - | 46.5% | 34.7% | 33.2% |
| Features: logistic regression | 0.257 | 83.1% | 42.1% | 49.0% |
| Features: logistic regression OR rule floor | 0.257 | 90.1% | 36.4% | 61.5% |
| Snap: raw probability | 0.050 | 85.9% | 46.2% | 46.2% |
| Snap: raw probability OR rule floor | 0.050 | 93.0% | 37.1% | 62.2% |
| Snap: Platt-calibrated | 0.248 | 85.9% | 46.2% | 46.2% |
| Snap: Platt-calibrated OR rule floor | 0.248 | 93.0% | 37.1% | 62.2% |
| Features + Snap: logistic regression | 0.248 | 84.5% | 49.6% | 42.3% |
| Features + Snap: logistic regression OR rule floor | 0.248 | 88.7% | 38.9% | 56.6% |

Recall when only a fixed share of PRs can be reviewed (the top-scored ones):

| Model | Recall at 20% reviewed | Recall at 50% reviewed |
|---|---|---|
| Features: logistic regression | 47.9% | 83.1% |
| Snap: raw probability | 50.7% | 87.3% |
| Snap: Platt-calibrated | 50.7% | 87.3% |
| Features + Snap: logistic regression | 54.9% | 88.7% |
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
| 47 | 0.00–0.01 | 0.4% | 6.4% |
| 48 | 0.01–0.01 | 1.0% | 0.0% |
| 48 | 0.01–0.04 | 2.8% | 12.5% |
| 47 | 0.04–0.09 | 6.4% | 17.0% |
| 48 | 0.09–0.26 | 15.3% | 52.1% |
| 48 | 0.26–0.98 | 53.0% | 60.4% |

**Snap: Platt-calibrated**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.01–0.07 | 4.7% | 6.4% |
| 48 | 0.07–0.11 | 9.4% | 0.0% |
| 48 | 0.11–0.22 | 17.5% | 12.5% |
| 47 | 0.22–0.34 | 28.1% | 17.0% |
| 48 | 0.34–0.55 | 43.1% | 52.1% |
| 48 | 0.56–0.98 | 72.6% | 60.4% |

**Features + Snap: logistic regression**

| PRs | Predicted range | Mean predicted | Observed positive |
|---|---|---|---|
| 47 | 0.01–0.06 | 3.0% | 2.1% |
| 48 | 0.07–0.11 | 9.0% | 4.2% |
| 48 | 0.11–0.19 | 15.0% | 10.4% |
| 47 | 0.19–0.33 | 25.6% | 17.0% |
| 48 | 0.33–0.60 | 44.6% | 47.9% |
| 48 | 0.60–1.00 | 78.8% | 66.7% |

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
| blast_radius | small | 1187 | 26.0% |
| blast_radius | medium | 120 | 50.8% |
| blast_radius | large | 120 | 59.2% |
| complexity | low | 1057 | 19.9% |
| complexity | medium | 338 | 61.2% |
| complexity | high | 32 | 75.0% |
| potential_damage | low | 1057 | 21.0% |
| potential_damage | medium | 344 | 59.0% |
| potential_damage | high | 26 | 61.5% |
| irreversible | p ≥ 0.5 | 61 | 62.3% |

## Category sanity check against Conventional Commits title prefixes

ESLint titles start with a type such as `fix:`. Snap sees the title, so this checks the plumbing, not accuracy.

| Title type | Category question | PRs | Answered yes (p ≥ 0.5) |
|---|---|---|---|
| feat | cat_feature | 212 | 83.5% |
| fix | cat_bug_fix | 300 | 95.3% |
| docs | cat_docs | 419 | 99.3% |
| refactor | cat_refactor | 54 | 98.1% |
| test | cat_tests | 86 | 100.0% |
| build | cat_build_ci | 14 | 100.0% |
| ci | cat_build_ci | 44 | 100.0% |
| perf | cat_performance | 10 | 100.0% |

Snap usage: 1427 PRs, 2 with a truncated diff, 8,785,919 input tokens in total (median 3,346 per PR).
