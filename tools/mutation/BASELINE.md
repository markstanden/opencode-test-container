# Mutation audit baseline

Generated from the Stryker JSON reports, fresh lcov and run log under `.mutation-testing/`
by the mutation-harness engine. Raw reports remain gitignored; compare
later audits against these counts.

## Script audit

- **Scope:** 91 source files, 13312 mutants.
- **Test selection:** 65 test files.
- **Result:** 9768 killed, 1296 survived, 1549 timeout, 692 no coverage, 7 errors.
- **Scores:** 85.06% total, 89.72% covered, 73.42% strict kills (timeouts excluded).
- **Dry-run net:** 31542 ms (the timeout comparison input).
- **Timeout fan-out:** coveredBy median 20, p90 31, max 45 (n=1549).
- **Not covering:** 6 — `tests/cli/cli.test.ts`, `tests/unit/docs-links.test.ts`, `tests/unit/example-provider-plan.test.ts`, `tests/unit/example-rates.test.ts`, `tests/unit/rehearsal-root.test.ts`, `tests/unit/source-boundary.test.ts`.

| Module                     |   Mutants |   Killed | Survived |  Timeout |  No cov |      Score |    Covered | Survivor lines | Covered survivor lines |
| -------------------------- | --------: | -------: | -------: | -------: | ------: | ---------: | ---------: | -------------: | ---------------------: |
| `src/adapters`             |      1286 |      630 |      116 |      145 |     394 |     60.31% |     86.98% |             89 |                     89 |
| `clock.test.ts`            |        19 |        0 |        0 |        0 |      19 |      0.00% |      0.00% |              0 |                      0 |
| `clock.ts`                 |         4 |        0 |        0 |        3 |       1 |     75.00% |    100.00% |              0 |                      0 |
| `command.ts`               |       101 |       60 |       21 |       19 |       0 |     79.00% |     79.00% |             20 |                     20 |
| `console.test.ts`          |        14 |        0 |        0 |        0 |      14 |      0.00% |      0.00% |              0 |                      0 |
| `console.ts`               |         5 |        4 |        1 |        0 |       0 |     80.00% |     80.00% |              1 |                      1 |
| `env.test.ts`              |        30 |        0 |        0 |        0 |      30 |      0.00% |      0.00% |              0 |                      0 |
| `env.ts`                   |         5 |        4 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `fs.test.ts`               |       221 |        0 |        0 |        0 |     221 |      0.00% |      0.00% |              0 |                      0 |
| `fs.ts`                    |        39 |       32 |        0 |        7 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `opencode/events.ts`       |       247 |      195 |       26 |       25 |       1 |     89.07% |     89.43% |             17 |                     17 |
| `opencode/runtime-pure.ts` |        94 |       56 |        3 |       34 |       1 |     95.74% |     96.77% |              1 |                      1 |
| `opencode/runtime.ts`      |        23 |       15 |        0 |        8 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/container-pure.ts` |       106 |       84 |       16 |        6 |       0 |     84.91% |     84.91% |             11 |                     11 |
| `podman/container.ts`      |        66 |       54 |       12 |        0 |       0 |     81.82% |     81.82% |             11 |                     11 |
| `podman/image-pure.ts`     |        18 |        9 |        0 |        9 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/image.ts`          |       120 |       75 |       20 |       23 |       2 |     81.67% |     83.05% |             17 |                     17 |
| `podman/plan.ts`           |         7 |        5 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `process-host.test.ts`     |        61 |        0 |        0 |        0 |      61 |      0.00% |      0.00% |              0 |                      0 |
| `process-host.ts`          |        16 |       11 |        4 |        1 |       0 |     75.00% |     75.00% |              4 |                      4 |
| `process-pure.ts`          |        39 |       21 |       13 |        5 |       0 |     66.67% |     66.67% |              7 |                      7 |
| `subprocess.test.ts`       |        23 |        0 |        0 |        0 |      23 |      0.00% |      0.00% |              0 |                      0 |
| `subprocess.ts`            |         3 |        3 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `timer.test.ts`            |        21 |        0 |        0 |        0 |      21 |      0.00% |      0.00% |              0 |                      0 |
| `timer.ts`                 |         4 |        2 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `src/campaign`             |      5301 |     3877 |      493 |      847 |      84 |     89.12% |     90.55% |            338 |                    338 |
| `admission.ts`             |        67 |       38 |       15 |       14 |       0 |     77.61% |     77.61% |              6 |                      6 |
| `assess-pure.ts`           |        95 |       56 |        7 |       32 |       0 |     92.63% |     92.63% |              7 |                      7 |
| `assess.ts`                |       342 |      285 |       27 |       23 |       7 |     90.06% |     91.94% |             21 |                     21 |
| `budget-pure.ts`           |        77 |       63 |        1 |       13 |       0 |     98.70% |     98.70% |              1 |                      1 |
| `budget.ts`                |       176 |      115 |       30 |       28 |       3 |     81.25% |     82.66% |             12 |                     12 |
| `close.ts`                 |       233 |      164 |       17 |       38 |      14 |     86.70% |     92.24% |             13 |                     13 |
| `eligibility.ts`           |       129 |      103 |       17 |        9 |       0 |     86.82% |     86.82% |             13 |                     13 |
| `evidence-guard.ts`        |        47 |       45 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `freeze-pure.ts`           |         4 |        3 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `freeze.ts`                |       327 |      199 |       15 |      110 |       3 |     94.50% |     95.37% |             13 |                     13 |
| `inventory-pure.ts`        |        81 |       74 |        2 |        5 |       0 |     97.53% |     97.53% |              2 |                      2 |
| `inventory.ts`             |       249 |      216 |        4 |       29 |       0 |     98.39% |     98.39% |              4 |                      4 |
| `judge-pure.ts`            |       150 |      124 |        9 |       16 |       1 |     93.33% |     93.96% |              6 |                      6 |
| `judge.ts`                 |      1205 |      955 |      103 |      124 |      23 |     89.54% |     91.29% |             88 |                     88 |
| `ledger-pure.ts`           |        52 |       45 |        1 |        6 |       0 |     98.08% |     98.08% |              1 |                      1 |
| `ledger.ts`                |       108 |       91 |        1 |       16 |       0 |     99.07% |     99.07% |              1 |                      1 |
| `lock.ts`                  |        23 |       11 |        3 |        9 |       0 |     86.96% |     86.96% |              2 |                      2 |
| `plan.ts`                  |        38 |       33 |        0 |        5 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `prepare-pure.ts`          |        99 |       47 |       19 |       33 |       0 |     80.81% |     80.81% |             13 |                     13 |
| `prepare.ts`               |       456 |      376 |       14 |       58 |       8 |     95.18% |     96.88% |             12 |                     12 |
| `primary-record.ts`        |        21 |       17 |        0 |        4 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `primary.ts`               |       138 |       83 |        8 |       47 |       0 |     94.20% |     94.20% |              6 |                      6 |
| `run-pure.ts`              |        59 |       43 |        3 |       13 |       0 |     94.92% |     94.92% |              3 |                      3 |
| `run.ts`                   |       695 |      429 |       54 |      195 |      17 |     89.78% |     92.04% |             49 |                     49 |
| `status-pure.ts`           |       155 |       95 |       60 |        0 |       0 |     61.29% |     61.29% |             22 |                     22 |
| `status.ts`                |       197 |      108 |       81 |        0 |       8 |     54.82% |     57.14% |             41 |                     41 |
| `stop-policy.ts`           |        78 |       59 |        2 |       17 |       0 |     97.44% |     97.44% |              2 |                      2 |
| `src/cli`                  |       420 |      384 |       33 |        1 |       2 |     91.67% |     92.11% |             28 |                     28 |
| `otc-pure.ts`              |       205 |      190 |       14 |        1 |       0 |     93.17% |     93.17% |             10 |                     10 |
| `otc.ts`                   |       215 |      194 |       19 |        0 |       2 |     90.23% |     91.08% |             18 |                     18 |
| `src/contracts`            |      1690 |     1378 |       75 |      230 |       7 |     95.15% |     95.54% |             64 |                     64 |
| `canonical.ts`             |        24 |       13 |        0 |       11 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `display.ts`               |        15 |       10 |        1 |        3 |       1 |     86.67% |     92.86% |              1 |                      1 |
| `env.ts`                   |        28 |       25 |        1 |        2 |       0 |     96.43% |     96.43% |              1 |                      1 |
| `ordering.ts`              |        10 |       10 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths-pure.ts`            |       135 |       95 |        3 |       37 |       0 |     97.78% |     97.78% |              2 |                      2 |
| `sleep.ts`                 |         2 |        0 |        2 |        0 |       0 |      0.00% |      0.00% |              2 |                      2 |
| `validate-pure.ts`         |      1474 |     1223 |       68 |      177 |       6 |     94.98% |     95.37% |             58 |                     58 |
| `version-pure.ts`          |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `version.ts`               |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `src/evaluators`           |      3032 |     2222 |      430 |      192 |     182 |     79.78% |     84.88% |            282 |                    282 |
| `docs/assess-pure.ts`      |       185 |      151 |       21 |       11 |       2 |     87.57% |     88.52% |             18 |                     18 |
| `docs/assess.ts`           |       394 |      311 |       27 |       40 |      16 |     89.09% |     92.86% |             19 |                     19 |
| `docs/blinding.ts`         |       112 |       75 |       18 |       19 |       0 |     83.93% |     83.93% |              9 |                      9 |
| `docs/campaign.ts`         |       212 |      166 |       24 |       16 |       0 |     88.35% |     88.35% |             18 |                     18 |
| `docs/journal-pure.ts`     |       478 |      415 |       35 |       27 |       1 |     92.47% |     92.66% |             24 |                     24 |
| `docs/journal.ts`          |        43 |       39 |        3 |        1 |       0 |     93.02% |     93.02% |              3 |                      3 |
| `docs/packet-pure.ts`      |        22 |       22 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `docs/packet.ts`           |        96 |       81 |        5 |       10 |       0 |     94.79% |     94.79% |              5 |                      5 |
| `docs/recovery-pure.ts`    |       147 |       69 |       45 |       11 |      22 |     54.42% |     64.00% |             25 |                     25 |
| `docs/recovery.ts`         |       420 |      193 |       92 |        0 |     135 |     45.95% |     67.72% |             65 |                     65 |
| `docs/scoring.ts`          |       671 |      542 |       95 |       30 |       4 |     85.25% |     85.76% |             57 |                     57 |
| `docs/verdict.ts`          |        88 |       68 |       20 |        0 |       0 |     77.27% |     77.27% |             14 |                     14 |
| `skills/assess-pure.ts`    |        60 |       36 |       10 |       14 |       0 |     83.33% |     83.33% |             10 |                     10 |
| `skills/assess.ts`         |       104 |       54 |       35 |       13 |       2 |     64.42% |     65.69% |             15 |                     15 |
| `src/evidence`             |      1191 |     1004 |       40 |      134 |      13 |     95.55% |     96.60% |             31 |                     31 |
| `assessments-pure.ts`      |       210 |      190 |        4 |       16 |       0 |     98.10% |     98.10% |              4 |                      4 |
| `assessments.ts`           |       185 |      160 |       11 |       11 |       3 |     92.43% |     93.96% |             10 |                     10 |
| `bundle.ts`                |        44 |       42 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `capture-pure.ts`          |       123 |       96 |       11 |       15 |       1 |     90.24% |     90.98% |              6 |                      6 |
| `capture.ts`               |        95 |       82 |        4 |        7 |       2 |     93.68% |     95.70% |              3 |                      3 |
| `containment-pure.ts`      |         6 |        6 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `containment.ts`           |       301 |      275 |        5 |       14 |       7 |     96.01% |     98.30% |              4 |                      4 |
| `paths-pure.ts`            |        55 |       51 |        0 |        4 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths.ts`                 |         8 |        6 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity-pure.ts`  |         7 |        7 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity.ts`       |        40 |       36 |        2 |        2 |       0 |     95.00% |     95.00% |              1 |                      1 |
| `tool-identity.ts`         |       117 |       53 |        3 |       61 |       0 |     97.44% |     97.44% |              3 |                      3 |
| `src/reporting`            |       392 |      273 |      109 |        0 |      10 |     69.64% |     71.47% |             72 |                     72 |
| `report-calculation.ts`    |        57 |       57 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `report-pure.ts`           |       122 |       47 |       75 |        0 |       0 |     38.52% |     38.52% |             47 |                     47 |
| `report.ts`                |       213 |      169 |       34 |        0 |      10 |     79.34% |     83.25% |             25 |                     25 |
| **All**                    | **13312** | **9768** | **1296** | **1549** | **692** | **85.06%** | **89.72%** |          **—** |                  **—** |

Survivors are audit follow-up, not a gate failure; triage by survivor cluster
rather than relying on the aggregate score alone.
