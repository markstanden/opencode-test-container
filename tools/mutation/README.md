# Mutation audit tooling (StrykerJS)

An isolated, on-demand mutation-testing harness. It is **audit-only**: the
`defined` gate does not run it, it is not part of `npm test`, and its
dependencies are not in the root `package.json`.

Stryker mutates a copy of `src/` in a sandbox and reruns the covering tests.
A surviving mutant is a line the suite executes but does not assert — the gap a
coverage report cannot show.

## Layout

| Path                                 | Purpose                                                               |
| ------------------------------------ | --------------------------------------------------------------------- |
| `package.json` / `package-lock.json` | Pinned tool versions, isolated from the product graph                 |
| `stryker.config.mjs`                 | Mutation scope, computed test selection, reporters and artefact paths |
| `mutation-summary.mts`               | Per-module table and survivor ledger from the JSON report + lcov      |
| `README.md`                          | This file                                                             |

Reports, the log and the sandbox live under `.mutation-testing/` (gitignored).

## Pinned versions

- `@stryker-mutator/core` 10.1.1
- `@stryker-mutator/tap-runner` 10.1.1 — first-party runner for `node:test` via TAP
- `typescript` 6.0.3

The local `typescript` is deliberate. It serves only Stryker's
`TSConfigPreprocessor`, which uses the legacy JS compiler API. TypeScript 7
removed that API surface from its default export, so a repo compiler moving to
TS 7 must not move this pin with it. The root `tsc --noEmit` and the gate's
typecheck keep using the root lockfile.

## Run it

All commands run from the **repository root**. The package scripts `cd` there
themselves, because Stryker resolves `mutate` and `tap.testFiles` relative to the
current working directory.

```sh
# 1. Installs: the repo's own, then the isolated tool
npm ci
npm ci --prefix tools/mutation

# 2. Fresh coverage with the repo's own command (writes coverage/lcov.info)
npm run test:coverage

# Capacity check: a full sweep writes a sandbox plus a JSON report.
# df -h can look healthy while df -i is exhausted; inode exhaustion appears as
# a different, flaky git test failure on each retry.
df -i .

# 3. Test temp roots go to disk; a tmpfs inode ceiling masquerades as flaky tests
mkdir -p /var/tmp/otc-mutation

# 4. Prove the test selection before spending a full run
TMPDIR=/var/tmp/otc-mutation npm --prefix tools/mutation run mutation:dry

# 5. Whole-repo run (JSON + clear-text; artefacts under .mutation-testing/)
TMPDIR=/var/tmp/otc-mutation npm --prefix tools/mutation run mutation

# 6. Per-module table + survivor/no-coverage ledger
npm --prefix tools/mutation run mutation:summary
```

Do not run `stryker` with `tools/mutation` as the working directory: the scope
globs would resolve there and match nothing.

## Resuming

`incremental: true` writes `.mutation-testing/incremental.json` on completion
and on SIGINT/SIGTERM. Rerunning the mutation step skips mutants whose result is
still compatible; a changed test file reruns every mutant it covers. Use
`npm --prefix tools/mutation run mutation:force` when a clean audit is required.
The incremental file is a cache, not mutant identity, and stays gitignored.

## Scope and exclusions

Every `src/**/*.ts` file is mutated except:

| Exclusion                      | Reason                                              | Cost                   |
| ------------------------------ | --------------------------------------------------- | ---------------------- |
| `src/contracts/types.ts`       | Type-only module, erased at runtime                 | None: no runtime logic |
| `src/index.ts`                 | Public re-export facade                             | None: re-exports only  |
| `src/evaluators/docs/index.ts` | Re-export facade measured through its named modules | None: re-exports only  |

Test selection is computed in `stryker.config.mjs` from
`git ls-files "tests/**/*.test.ts"`, minus a named `EXCLUDED_TESTS` map with a
measured reason per entry. The tap runner expands `testFiles` with the `glob`
package, which ignores `!` negation, so an exclusion written as a glob would be
silently lost. A computed list keeps every new test in scope by default while
making each deliberate exclusion visible.

79 of 84 test files are selected so per-test coverage can find the import
closure; Stryker reruns only the files that cover a mutant. Five spawn-race
tests are excluded because `forceBail` (the TAP `bail`) kills a test process on
the first failing mutant, while each of these spawns children behind a start
barrier or releases a barrier after the failing assertion; the children outlive
the parent and spin:

- `tests/unit/assessment-identity.test.ts`
- `tests/unit/closure-race.test.ts`
- `tests/unit/reservations.test.ts`
- `tests/docs-analysis/campaign-launch-boundary.test.ts`
- `tests/docs-analysis/judge-recovery-policy.test.ts`

The first exclusion alone was not enough: the next sweep stranded 382
`while (!existsSync(process.env.BARRIER))` children and hit load 411. Their
modules remain covered by `evidence-boundary`, `environment`, `judge`,
`freeze-race`, the analysis tests and others; the unique race/lock kills are
not measured. `scripts/`, `rehearsals/`, `examples/` and `container/` are not
shipping TypeScript and are outside the scope.

## Reading the result

Report killed and timeout separately. A rising score can hide a fall in raw
kills: infinite-loop mutants move from killed to timeout, and Stryker counts
both as kills. The raw counts are the finding, not the percentage. The summary
also prints timeout `coveredBy` median/p90 fan-out and lists `NotCovering`
tests (passed tests that cover no mutant) plainly.

The `mutation:trial` script runs the isolated comparison arm with
`timeoutFactor: 0` and separate report/sandbox paths; never mix it into the
estate baseline.

## Before merging the harness

From a clean checkout at the PR head: run `mutation:dry`, one full audit, then
`defined comply --full`. Record the SHA and `git status --porcelain`; the tool
must not dirty the tree. If the gate objects to the second lockfile or the
config, raise it upstream rather than forking gate config.

The measurement and triage for this repo are recorded in the megacortex lake
under `projects/opencode-test-container/`. The house standard is
`knowledge/decisions/mutation-testing-audit-only.md`; the tool mechanics are
`knowledge/testing/stryker-mutation-testing.md`.
