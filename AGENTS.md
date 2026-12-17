# AGENTS.md

Repo notes for agents. The managed `defined` block below owns the gate
verdict; run `defined comply` after a coherent set of edits.

## What this is

`@markstanden/opencode-test-container` (`otc`): an isolated test sandbox for
OpenCode plugins, skills and agent instructions. Source is strict TypeScript
under `src/`; tests are Node's built-in runner under `tests/`; the offline
real-adapter rehearsal lives under `rehearsals/` and is never part of
`npm test`.

## Structure

- `src/contracts` — versioned suite/campaign schemas, identities, validation.
- `src/campaign` — prepare, freeze, ledger, run, assess, close, status.
- `src/evidence` — reserved for evidence readers as they grow.
- `src/adapters/opencode` — configuration, argv, event decoding.
- `src/adapters/podman` — image pinning, mount plans, process boundary.
- `src/evaluators/docs` — signed journal verification and docs grading.
- `src/evaluators/skills` — deterministic activation criteria.
- `src/reporting` — derived reports.
- `src/legacy` — explicit readers for frozen prod014 records.
- `src/cli` — thin command handlers.

Core must not import a docs plugin checkout, require a docs lake or assume A/B,
eight pairs, a judge or a particular provider. Evaluators consume checked
evidence through explicit interfaces. A campaign manifest never names an
executable.

## Reads, calculations and owned effects

Name a function for what it owns. `parseLedger(text)` is a calculation; it
cannot touch a path. `readLedger(root)` acquires one stored observation and
returns the recorded value with its explicit state. `appendLedgerEvent(root,
event)` is a command and returns the resource it created. A receipt is either
stored (a file that is read) or derived (a value computed from checked facts
plus explicit time); a read never invents a missing stored receipt. Commands
may return a handle, and the caller threads that handle onward — a stale
handle does not authorise releasing or advancing a newer owner's resource. A
command that stages temporaries owns their creation and cleanup, or takes a
caller-owned directory and documents it.

Pure calculation modules are listed in `.defined.json` `purity.pureModules`
and enforced by the `defined` gate's `defined/pure-module` rule. Start there
before adding clock, environment, randomness or I/O to a module that claims to
calculate.

## Testing

- Node's runner, `node --test`; assertions from `node:assert/strict`.
- Tests are `.ts` and import `src/**/*.ts` directly under Node
  type-stripping; `tsc` rewrites extensions only when building `dist/`.
- Hermetic: `mkdtempSync` directories, test-owned process fixtures, no ambient
  Git config, no network, no credentials, no real Podman/OpenCode in `npm test`.
- The installed-package test runs `npm pack` and installs into a temporary
  consumer; it must keep passing without repository-relative paths.
- Bug fixes ship a test that fails against the pre-fix code.
- The offline rehearsal is a separate command and may use Podman; it uses a
  loopback scripted provider and never a real provider key.

## Verifying

```sh
npm ci
npm test          # build, then node --test
npm run typecheck
defined comply    # the verdict — bootstrap, repair and verify
npm run rehearse:offline   # manual, real adapters, no paid calls
```

Read the gate's JSON errors instead of re-running tools by hand; review repairs
with `git diff`, commit them, then verify the resulting SHA. Do not weaken a
check to get green.

## Knowledge

Architecture and ownership decisions: `docs/architecture.md`. Schema and
migration table: `docs/schema.md`. Rehearsal evidence:
`docs/offline-rehearsal.md`.
<!-- defined:start -->

This project is gated by Mark's portable defined gate. Run `defined comply` —
bootstrap, repair and verify in one pass. Run `comply` alone: never chain
`comply && scan` (or `&& verify`) — `comply` already ends with the same no-fix
verification pass, so the second read-only verb repeats every check and
doubles the CPU time for no new signal. (`defined verify` is the pipeline-only
read-only check; `defined scan` runs the static tier only — install-less,
read-only and never adopting — and skips tests, coverage, typecheck, the
.NET family, consumer naming commands and tofu module checks. Its `selection` notice
names every skipped step and tells you to run `comply` for the full verdict.)
A missing ecosystem skips; a missing tool fails loudly.

**Inner loop.** Use `defined scan --files` with `<paths>` as the fast inner
loop over the files you just changed; the `selection` notice names the skipped
steps, so it is never the full verdict.

**When to run it.** After a coherent set of edits, before committing or
handing work back, run `defined comply`. One run after a batch beats one per
file.

**Reading the result.** Every result verb prints one compact JSON line:
`status` and actionable `errors` — read the errors instead of re-running tools
by hand; `--full` adds the per-check `results` map on a first, contextual run.

**After a run.** `git diff`: repairs are real edits to your tree. Fix
findings, then rerun — do not repeat an unchanged failing command. If a check
could not run at all, report the failing step and its error rather than
retrying it as-is. Do not weaken or disable a check just to get green — fix
the finding or raise it upstream.

**What the gate owns.** Nothing is installed unless `.defined.json` `seed`
names it. A named artefact — `.editorconfig`, `.gitattributes`, the ESLint
config, `Directory.Build.props`, `tsconfig.json`, the CI workflow and this
block — is gate-owned:
`comply` keeps it at the gate's copy and `verify` reports a hand-edit as
drift. Everything else in the repo is yours. Keep project tightening in a
layer you own (for .NET, `Directory.Build.targets`) and raise changes to
gate-owned files upstream — never fork them locally.

**A gate-owned file has no consumer tests.** Exclude the seeded ESLint config
and its rule modules from Sonar **coverage** (`sonar.coverage.exclusions`), not
from analysis: a Sonar issue in a gate-owned file is a gate defect, and its
appearance across the estate is the signal that fixes it at the source. Report
it upstream; full `sonar.exclusions` is a temporary, ticket-referenced
exception, removed when the fix ships.

**Public APIs are documented.** Doc comments carry purpose, parameters,
returns, constraints — never name-restating filler; small, well-named private
helpers need no block. The gate proves the sections exist; reviewers prove
the words match (`defined explain jsdoc/require-jsdoc`).

**Knowledge is documented.** Sectioned docs under `docs/`:
`Area`/`Keywords`/`Summary` front-matter, `Date` derived from git, claims
grouped Facts / Inferred / Tested / Open questions. Convention and scrub
checklist: `standards/documentation.md`.

**Design mutation-friendly code and tests.** Design by decision, not line
count: total results, one grammar home, exact assertions and in-process
fakes. `defined explain mutation-friendly` serves the code and test rules.
Oracle checks before the first edit: the limit and limit ± 1; both ends of
`.trim()` (a prefix case is not a suffix case); ≥2-element collections with one
whole-shape `deepEqual`; a positive and negative per named regex alternative;
no untested `?.`/`??` fallback.

**Never weaken a ratchet.** `legacyCodebase` stages a raise to a stricter
standard, never a lowering; new code meets the target from day one. A
branch-local weakening is ignored, not honoured.

**Looking things up.** `defined explain <step-or-rule>` serves house guidance
from the pinned image — offline, no repo writes, matched to the revision that
gates you; prefer it over reading the upstream repository. House standards:
`standards/` (tests, naming, API documentation, shell, YAML) and
`practices/architecture.md`. Tighten the floor; don't fork it.
<!-- defined:end -->
