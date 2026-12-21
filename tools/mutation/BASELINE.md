# Mutation audit baseline

Generated from the Stryker JSON reports, fresh lcov and run log under `.mutation-testing/`
by the mutation-harness engine. Raw reports remain gitignored; compare
later audits against these counts.

## Script audit

- **Scope:** 68 source files, 12850 mutants.
- **Test selection:** 65 test files.
- **Result:** 9776 killed, 1490 survived, 1262 timeout, 315 no coverage, 7 errors.
- **Scores:** 85.95% total, 88.11% covered, 76.12% strict kills (timeouts excluded).
- **Dry-run net:** 38874 ms (the timeout comparison input).
- **Timeout fan-out:** coveredBy median 20, p90 31, max 44 (n=1262).
- **Not covering:** 6 — `tests/cli/cli.test.ts`, `tests/unit/docs-links.test.ts`, `tests/unit/example-provider-plan.test.ts`, `tests/unit/example-rates.test.ts`, `tests/unit/rehearsal-root.test.ts`, `tests/unit/source-boundary.test.ts`.

| Module                     |   Mutants |   Killed | Survived |  Timeout |  No cov |      Score |    Covered | Survivor lines | Covered survivor lines |
| -------------------------- | --------: | -------: | -------: | -------: | ------: | ---------: | ---------: | -------------: | ---------------------: |
| `src/adapters`             |       825 |      593 |      117 |      110 |       4 |     85.32% |     85.73% |             88 |                     57 |
| `opencode/events.ts`       |       247 |      202 |       26 |       18 |       1 |     89.07% |     89.43% |             17 |                     17 |
| `opencode/runtime-pure.ts` |        94 |       57 |        5 |       31 |       1 |     93.62% |     94.62% |              3 |                      3 |
| `opencode/runtime.ts`      |        23 |       17 |        0 |        6 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/container-pure.ts` |        87 |       70 |       10 |        7 |       0 |     88.51% |     88.51% |              8 |                      8 |
| `podman/container.ts`      |        85 |       67 |       18 |        0 |       0 |     78.82% |     78.82% |             14 |                     12 |
| `podman/image-pure.ts`     |        18 |        9 |        0 |        9 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/image.ts`          |       124 |       91 |       20 |       11 |       2 |     82.26% |     83.61% |             17 |                     17 |
| `podman/plan.ts`           |         7 |        6 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `process.ts`               |       140 |       74 |       38 |       27 |       0 |     72.66% |     72.66% |             29 |                      0 |
| `src/campaign`             |      5278 |     3883 |      641 |      657 |      97 |     86.02% |     87.63% |            456 |                    425 |
| `admission.ts`             |        67 |       38 |       15 |       14 |       0 |     77.61% |     77.61% |              6 |                      6 |
| `assess-pure.ts`           |        22 |       21 |        1 |        0 |       0 |     95.45% |     95.45% |              1 |                      1 |
| `assess.ts`                |       411 |      328 |       38 |       38 |       7 |     89.05% |     90.59% |             31 |                     28 |
| `budget-pure.ts`           |        18 |       15 |        0 |        3 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `budget.ts`                |       247 |      169 |       10 |       65 |       3 |     94.74% |     95.90% |              7 |                      7 |
| `close.ts`                 |       234 |      169 |       16 |       35 |      14 |     87.18% |     92.73% |             12 |                     12 |
| `eligibility.ts`           |       129 |      103 |       25 |        1 |       0 |     80.62% |     80.62% |             18 |                     18 |
| `evidence-guard.ts`        |        47 |       45 |        2 |        0 |       0 |     95.74% |     95.74% |              1 |                      1 |
| `freeze-pure.ts`           |         4 |        3 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `freeze.ts`                |       328 |      203 |       12 |      110 |       3 |     95.43% |     96.31% |             10 |                     10 |
| `inventory-pure.ts`        |        80 |       72 |        4 |        4 |       0 |     95.00% |     95.00% |              4 |                      4 |
| `inventory.ts`             |       252 |      232 |        5 |       15 |       0 |     98.02% |     98.02% |              5 |                      5 |
| `judge-pure.ts`            |        10 |       10 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `judge.ts`                 |      1336 |     1045 |      216 |       46 |      29 |     81.66% |     83.47% |            169 |                    161 |
| `ledger-pure.ts`           |        45 |       40 |        1 |        4 |       0 |     97.78% |     97.78% |              1 |                      1 |
| `ledger.ts`                |       115 |      100 |        1 |       14 |       0 |     99.13% |     99.13% |              1 |                      1 |
| `plan.ts`                  |        38 |       34 |        0 |        4 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `prepare-pure.ts`          |        67 |       27 |       19 |       21 |       0 |     71.64% |     71.64% |             13 |                     13 |
| `prepare.ts`               |       492 |      408 |       17 |       59 |       8 |     94.92% |     96.49% |             15 |                     13 |
| `primary-record.ts`        |         4 |        4 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `primary.ts`               |       156 |       94 |       43 |       19 |       0 |     72.44% |     72.44% |             32 |                     32 |
| `run-pure.ts`              |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `run.ts`                   |       753 |      478 |       69 |      188 |      18 |     88.45% |     90.61% |             64 |                     60 |
| `status.ts`                |       344 |      183 |      146 |        0 |      15 |     53.20% |     55.62% |             65 |                     51 |
| `stop-policy.ts`           |        78 |       61 |        1 |       16 |       0 |     98.72% |     98.72% |              1 |                      1 |
| `src/cli`                  |       420 |      383 |       34 |        1 |       2 |     91.43% |     91.87% |             29 |                     29 |
| `otc-pure.ts`              |       193 |      178 |       14 |        1 |       0 |     92.75% |     92.75% |             10 |                     10 |
| `otc.ts`                   |       227 |      205 |       20 |        0 |       2 |     90.31% |     91.11% |             19 |                     19 |
| `src/contracts`            |      1872 |     1496 |       79 |      290 |       7 |     95.41% |     95.76% |             68 |                     63 |
| `canonical.ts`             |        24 |       15 |        0 |        9 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `display.ts`               |        15 |       10 |        1 |        3 |       1 |     86.67% |     92.86% |              1 |                      1 |
| `env.ts`                   |        28 |       25 |        1 |        2 |       0 |     96.43% |     96.43% |              1 |                      1 |
| `lock.ts`                  |        23 |       11 |        3 |        9 |       0 |     86.96% |     86.96% |              2 |                      0 |
| `ordering.ts`              |        10 |       10 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths-pure.ts`            |       135 |       94 |        3 |       38 |       0 |     97.78% |     97.78% |              2 |                      2 |
| `sleep.ts`                 |         2 |        0 |        2 |        0 |       0 |      0.00% |      0.00% |              2 |                      2 |
| `validate-pure.ts`         |      1453 |     1212 |       66 |      169 |       6 |     95.04% |     95.44% |             57 |                     57 |
| `validate.ts`              |        63 |       62 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `version-pure.ts`          |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `version.ts`               |       118 |       56 |        3 |       59 |       0 |     97.46% |     97.46% |              3 |                      0 |
| `src/evaluators`           |      3032 |     2235 |      474 |      135 |     182 |     78.32% |     83.33% |            302 |                    273 |
| `docs/assess.ts`           |       579 |      463 |       66 |       32 |      18 |     85.49% |     88.24% |             51 |                     40 |
| `docs/blinding.ts`         |       112 |       75 |       21 |       16 |       0 |     81.25% |     81.25% |             11 |                     11 |
| `docs/campaign.ts`         |       212 |      166 |       24 |       16 |       0 |     88.35% |     88.35% |             18 |                     18 |
| `docs/journal-pure.ts`     |       478 |      415 |       46 |       16 |       1 |     90.17% |     90.36% |             32 |                     32 |
| `docs/journal.ts`          |        43 |       39 |        4 |        0 |       0 |     90.70% |     90.70% |              4 |                      4 |
| `docs/packet.ts`           |       118 |      103 |        8 |        7 |       0 |     93.22% |     93.22% |              7 |                      5 |
| `docs/recovery-pure.ts`    |       147 |       69 |       54 |        2 |      22 |     48.30% |     56.80% |             25 |                     25 |
| `docs/recovery.ts`         |       420 |      188 |       72 |       25 |     135 |     50.71% |     74.74% |             50 |                     50 |
| `docs/scoring.ts`          |       671 |      542 |      106 |       19 |       4 |     83.61% |     84.11% |             60 |                     60 |
| `docs/verdict.ts`          |        88 |       68 |       20 |        0 |       0 |     77.27% |     77.27% |             14 |                     14 |
| `skills/assess.ts`         |       164 |      107 |       53 |        2 |       2 |     66.46% |     67.28% |             30 |                     14 |
| `src/evidence`             |      1030 |      913 |       35 |       69 |      13 |     95.34% |     96.56% |             26 |                     12 |
| `assessments.ts`           |       395 |      351 |       13 |       28 |       3 |     95.95% |     96.68% |             12 |                      2 |
| `capture.ts`               |       218 |      178 |       15 |       22 |       3 |     91.74% |     93.02% |              9 |                      6 |
| `containment.ts`           |       307 |      282 |        5 |       13 |       7 |     96.09% |     98.33% |              4 |                      3 |
| `paths-pure.ts`            |        55 |       52 |        0 |        3 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths.ts`                 |         8 |        6 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity-pure.ts`  |         7 |        7 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity.ts`       |        40 |       37 |        2 |        1 |       0 |     95.00% |     95.00% |              1 |                      1 |
| `src/reporting`            |       393 |      273 |      110 |        0 |      10 |     69.47% |     71.28% |             73 |                     72 |
| `report-calculation.ts`    |        57 |       57 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `report-pure.ts`           |       105 |       35 |       70 |        0 |       0 |     33.33% |     33.33% |             46 |                     46 |
| `report.ts`                |       231 |      181 |       40 |        0 |      10 |     78.35% |     81.90% |             27 |                     26 |
| **All**                    | **12850** | **9776** | **1490** | **1262** | **315** | **85.95%** | **88.11%** |          **—** |                  **—** |

Survivors are audit follow-up, not a gate failure; triage by survivor cluster
rather than relying on the aggregate score alone.
