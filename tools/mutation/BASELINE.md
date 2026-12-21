# Mutation audit baseline

Generated from the Stryker JSON reports, fresh lcov and run log under `.mutation-testing/`
by the mutation-harness engine. Raw reports remain gitignored; compare
later audits against these counts.

## Script audit

- **Scope:** 91 source files, 13312 mutants.
- **Test selection:** 65 test files.
- **Result:** 9703 killed, 1242 survived, 1661 timeout, 699 no coverage, 7 errors.
- **Scores:** 85.41% total, 90.15% covered, 72.93% strict kills (timeouts excluded).
- **Dry-run net:** 30046 ms (the timeout comparison input).
- **Timeout fan-out:** coveredBy median 19, p90 31, max 50 (n=1661).
- **Not covering:** 6 — `tests/cli/cli.test.ts`, `tests/unit/docs-links.test.ts`, `tests/unit/example-provider-plan.test.ts`, `tests/unit/example-rates.test.ts`, `tests/unit/rehearsal-root.test.ts`, `tests/unit/source-boundary.test.ts`.

| Module                     |   Mutants |   Killed | Survived |  Timeout |  No cov |      Score |    Covered | Survivor lines | Covered survivor lines |
| -------------------------- | --------: | -------: | -------: | -------: | ------: | ---------: | ---------: | -------------: | ---------------------: |
| `src/adapters`             |      1286 |      626 |      116 |      149 |     394 |     60.31% |     86.98% |             89 |                     89 |
| `clock.test.ts`            |        19 |        0 |        0 |        0 |      19 |      0.00% |      0.00% |              0 |                      0 |
| `clock.ts`                 |         4 |        0 |        0 |        3 |       1 |     75.00% |    100.00% |              0 |                      0 |
| `command.ts`               |       101 |       60 |       21 |       19 |       0 |     79.00% |     79.00% |             20 |                     20 |
| `console.test.ts`          |        14 |        0 |        0 |        0 |      14 |      0.00% |      0.00% |              0 |                      0 |
| `console.ts`               |         5 |        4 |        1 |        0 |       0 |     80.00% |     80.00% |              1 |                      1 |
| `env.test.ts`              |        30 |        0 |        0 |        0 |      30 |      0.00% |      0.00% |              0 |                      0 |
| `env.ts`                   |         5 |        4 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `fs.test.ts`               |       221 |        0 |        0 |        0 |     221 |      0.00% |      0.00% |              0 |                      0 |
| `fs.ts`                    |        39 |       30 |        0 |        9 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `opencode/events.ts`       |       247 |      194 |       26 |       26 |       1 |     89.07% |     89.43% |             17 |                     17 |
| `opencode/runtime-pure.ts` |        94 |       56 |        3 |       34 |       1 |     95.74% |     96.77% |              1 |                      1 |
| `opencode/runtime.ts`      |        23 |       15 |        0 |        8 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/container-pure.ts` |       106 |       84 |       16 |        6 |       0 |     84.91% |     84.91% |             11 |                     11 |
| `podman/container.ts`      |        66 |       54 |       12 |        0 |       0 |     81.82% |     81.82% |             11 |                     11 |
| `podman/image-pure.ts`     |        18 |        9 |        0 |        9 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `podman/image.ts`          |       120 |       75 |       20 |       23 |       2 |     81.67% |     83.05% |             17 |                     17 |
| `podman/plan.ts`           |         7 |        5 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `process-host.test.ts`     |        61 |        0 |        0 |        0 |      61 |      0.00% |      0.00% |              0 |                      0 |
| `process-host.ts`          |        16 |       10 |        4 |        2 |       0 |     75.00% |     75.00% |              4 |                      4 |
| `process-pure.ts`          |        39 |       21 |       13 |        5 |       0 |     66.67% |     66.67% |              7 |                      7 |
| `subprocess.test.ts`       |        23 |        0 |        0 |        0 |      23 |      0.00% |      0.00% |              0 |                      0 |
| `subprocess.ts`            |         3 |        3 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `timer.test.ts`            |        21 |        0 |        0 |        0 |      21 |      0.00% |      0.00% |              0 |                      0 |
| `timer.ts`                 |         4 |        2 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `src/campaign`             |      5301 |     3835 |      541 |      834 |      91 |     88.08% |     89.62% |            369 |                    369 |
| `admission.ts`             |        67 |       38 |       15 |       14 |       0 |     77.61% |     77.61% |              6 |                      6 |
| `assess-pure.ts`           |        95 |       56 |        7 |       32 |       0 |     92.63% |     92.63% |              7 |                      7 |
| `assess.ts`                |       342 |      285 |       27 |       23 |       7 |     90.06% |     91.94% |             21 |                     21 |
| `budget-pure.ts`           |        77 |       63 |        1 |       13 |       0 |     98.70% |     98.70% |              1 |                      1 |
| `budget.ts`                |       176 |      115 |       30 |       28 |       3 |     81.25% |     82.66% |             12 |                     12 |
| `close.ts`                 |       233 |      164 |       17 |       38 |      14 |     86.70% |     92.24% |             13 |                     13 |
| `eligibility.ts`           |       129 |      103 |       23 |        3 |       0 |     82.17% |     82.17% |             17 |                     17 |
| `evidence-guard.ts`        |        47 |       45 |        2 |        0 |       0 |     95.74% |     95.74% |              1 |                      1 |
| `freeze-pure.ts`           |         4 |        3 |        0 |        1 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `freeze.ts`                |       327 |      199 |       15 |      110 |       3 |     94.50% |     95.37% |             13 |                     13 |
| `inventory-pure.ts`        |        81 |       74 |        2 |        5 |       0 |     97.53% |     97.53% |              2 |                      2 |
| `inventory.ts`             |       249 |      216 |        4 |       29 |       0 |     98.39% |     98.39% |              4 |                      4 |
| `judge-pure.ts`            |       150 |      124 |       11 |       14 |       1 |     92.00% |     92.62% |              8 |                      8 |
| `judge.ts`                 |      1205 |      950 |      138 |       94 |      23 |     86.64% |     88.32% |            112 |                    112 |
| `ledger-pure.ts`           |        52 |       45 |        1 |        6 |       0 |     98.08% |     98.08% |              1 |                      1 |
| `ledger.ts`                |       108 |       90 |        1 |       17 |       0 |     99.07% |     99.07% |              1 |                      1 |
| `lock.ts`                  |        23 |       11 |        3 |        9 |       0 |     86.96% |     86.96% |              2 |                      2 |
| `plan.ts`                  |        38 |       32 |        0 |        6 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `prepare-pure.ts`          |        99 |       47 |       19 |       33 |       0 |     80.81% |     80.81% |             13 |                     13 |
| `prepare.ts`               |       456 |      376 |       14 |       58 |       8 |     95.18% |     96.88% |             12 |                     12 |
| `primary-record.ts`        |        21 |       15 |        0 |        6 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `primary.ts`               |       138 |       63 |        7 |       68 |       0 |     94.93% |     94.93% |              5 |                      5 |
| `run-pure.ts`              |        59 |       43 |        3 |       13 |       0 |     94.92% |     94.92% |              3 |                      3 |
| `run.ts`                   |       695 |      429 |       54 |      195 |      17 |     89.78% |     92.04% |             49 |                     49 |
| `status-pure.ts`           |       155 |       84 |       66 |        0 |       5 |     54.19% |     56.00% |             25 |                     25 |
| `status.ts`                |       197 |      107 |       80 |        0 |      10 |     54.31% |     57.22% |             40 |                     40 |
| `stop-policy.ts`           |        78 |       58 |        1 |       19 |       0 |     98.72% |     98.72% |              1 |                      1 |
| `src/cli`                  |       420 |      384 |       33 |        1 |       2 |     91.67% |     92.11% |             28 |                     28 |
| `otc-pure.ts`              |       205 |      190 |       14 |        1 |       0 |     93.17% |     93.17% |             10 |                     10 |
| `otc.ts`                   |       215 |      194 |       19 |        0 |       2 |     90.23% |     91.08% |             18 |                     18 |
| `src/contracts`            |      1690 |     1367 |       75 |      241 |       7 |     95.15% |     95.54% |             64 |                     64 |
| `canonical.ts`             |        24 |       13 |        0 |       11 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `display.ts`               |        15 |        9 |        1 |        4 |       1 |     86.67% |     92.86% |              1 |                      1 |
| `env.ts`                   |        28 |       25 |        1 |        2 |       0 |     96.43% |     96.43% |              1 |                      1 |
| `ordering.ts`              |        10 |       10 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths-pure.ts`            |       135 |       93 |        3 |       39 |       0 |     97.78% |     97.78% |              2 |                      2 |
| `sleep.ts`                 |         2 |        0 |        2 |        0 |       0 |      0.00% |      0.00% |              2 |                      2 |
| `validate-pure.ts`         |      1474 |     1215 |       68 |      185 |       6 |     94.98% |     95.37% |             58 |                     58 |
| `version-pure.ts`          |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `version.ts`               |         1 |        1 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `src/evaluators`           |      3032 |     2216 |      330 |      298 |     182 |     83.08% |     88.40% |            237 |                    237 |
| `docs/assess-pure.ts`      |       185 |      145 |       16 |       22 |       2 |     90.27% |     91.26% |             16 |                     16 |
| `docs/assess.ts`           |       394 |      311 |       25 |       42 |      16 |     89.59% |     93.39% |             17 |                     17 |
| `docs/blinding.ts`         |       112 |       75 |       17 |       20 |       0 |     84.82% |     84.82% |              8 |                      8 |
| `docs/campaign.ts`         |       212 |      166 |       23 |       17 |       0 |     88.83% |     88.83% |             17 |                     17 |
| `docs/journal-pure.ts`     |       478 |      415 |       31 |       31 |       1 |     93.31% |     93.50% |             21 |                     21 |
| `docs/journal.ts`          |        43 |       39 |        1 |        3 |       0 |     97.67% |     97.67% |              1 |                      1 |
| `docs/packet-pure.ts`      |        22 |       22 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `docs/packet.ts`           |        96 |       81 |        3 |       12 |       0 |     96.88% |     96.88% |              3 |                      3 |
| `docs/recovery-pure.ts`    |       147 |       69 |       17 |       39 |      22 |     73.47% |     86.40% |             14 |                     14 |
| `docs/recovery.ts`         |       420 |      193 |       69 |       23 |     135 |     51.43% |     75.79% |             55 |                     55 |
| `docs/scoring.ts`          |       671 |      542 |       69 |       56 |       4 |     89.12% |     89.66% |             47 |                     47 |
| `docs/verdict.ts`          |        88 |       68 |       14 |        6 |       0 |     84.09% |     84.09% |             13 |                     13 |
| `skills/assess-pure.ts`    |        60 |       36 |       10 |       14 |       0 |     83.33% |     83.33% |             10 |                     10 |
| `skills/assess.ts`         |       104 |       54 |       35 |       13 |       2 |     64.42% |     65.69% |             15 |                     15 |
| `src/evidence`             |      1191 |     1002 |       38 |      138 |      13 |     95.72% |     96.77% |             30 |                     30 |
| `assessments-pure.ts`      |       210 |      190 |        4 |       16 |       0 |     98.10% |     98.10% |              4 |                      4 |
| `assessments.ts`           |       185 |      159 |       11 |       12 |       3 |     92.43% |     93.96% |             10 |                     10 |
| `bundle.ts`                |        44 |       42 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `capture-pure.ts`          |       123 |       96 |       11 |       15 |       1 |     90.24% |     90.98% |              6 |                      6 |
| `capture.ts`               |        95 |       82 |        4 |        7 |       2 |     93.68% |     95.70% |              3 |                      3 |
| `containment-pure.ts`      |         6 |        6 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `containment.ts`           |       301 |      275 |        5 |       14 |       7 |     96.01% |     98.30% |              4 |                      4 |
| `paths-pure.ts`            |        55 |       51 |        0 |        4 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `paths.ts`                 |         8 |        6 |        0 |        2 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity-pure.ts`  |         7 |        7 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `source-identity.ts`       |        40 |       35 |        0 |        5 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `tool-identity.ts`         |       117 |       53 |        3 |       61 |       0 |     97.44% |     97.44% |              3 |                      3 |
| `src/reporting`            |       392 |      273 |      109 |        0 |      10 |     69.64% |     71.47% |             72 |                     72 |
| `report-calculation.ts`    |        57 |       57 |        0 |        0 |       0 |    100.00% |    100.00% |              0 |                      0 |
| `report-pure.ts`           |       122 |       47 |       75 |        0 |       0 |     38.52% |     38.52% |             47 |                     47 |
| `report.ts`                |       213 |      169 |       34 |        0 |      10 |     79.34% |     83.25% |             25 |                     25 |
| **All**                    | **13312** | **9703** | **1242** | **1661** | **699** | **85.41%** | **90.15%** |          **—** |                  **—** |

Survivors are audit follow-up, not a gate failure; triage by survivor cluster
rather than relying on the aggregate score alone.
