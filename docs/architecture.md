# Architecture and extraction ownership

Status: implemented 2026-11-15. Source repository:
`markstanden/opencode-docs-plugin` @ `76ed331` (`main`, clean at review).
Destination: this repository.

## Decision

Two repositories, one OTC package. The docs plugin owns the product and its
real evaluation corpus; OTC owns the reusable lifecycle, sandbox adapters,
evidence boundary and evaluator implementations. OTC does not depend on the
docs plugin at runtime, and the docs plugin does not depend on OTC at runtime.
The docs repository's development tooling pins an immutable OTC artifact.

The extraction is not a directory move. The new lifecycle validates versioned
suite/campaign data, stages immutable subject payloads, freezes the resolved
image and CLI identity, appends an explicit ledger, separates capture validity
from criterion outcome, and derives read-only status. Docs-specific semantics
live only under `src/evaluators/docs`.

## Why these seams

- **Subject vs runtime vs suite vs campaign.** A skill-only subject must run
  without a plugin or lake; a paired docs comparison must not force a skill
  case into a docs schema. One discriminated contract serves both.
- **Capture vs outcome.** A complete stream ending normally is valid evidence;
  an activation expectation can then fail. A truncated stream, missing key or
  failed target load is an operational unknown, never a passing negative.
- **Trusted evaluators.** The CLI wires evaluator implementations. Campaign
  data names an assessment kind; it never names executable JavaScript loaded
  from evidence. A parsed JSON object is never trusted as results: status,
  closure, reporting and judge selection read through `src/evidence`, which
  checks shape, slot identity, evaluator version, source-evidence hashes and
  the authoritative ledger binding.
- **Contained snapshots.** Workspace and lake content is read only through one
  containment policy (`src/evidence/containment.ts`): real roots, no symlinked
  directory traversal, resolved containment, `O_NOFOLLOW` opens and controlled
  refusal of special files. An unsafe object blocks packet and assessment
  construction rather than becoming “no changes”.
- **Durable trial ownership.** Trial spend uses the same exclusive-claim
  abstraction as judge and recovery. A claim is the arbitration point before
  staging or dispatch, and closure refuses unresolved claims. Trial budget is
  therefore atomic across processes, and an ambiguous attempt is never
  refunded.
- **One stop policy.** `src/campaign/stop-policy.ts` owns a versioned truth
  table for run, assess and judge; legacy roots keep version-1 semantics.

## Source-to-destination manifest

| Source (`opencode-docs-plugin` @ 76ed331)                                               | Destination                                                                   | Class                                    |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------- |
| `tests/fixtures/placement-harness/harness.mts` (case schemas, generation, run, capture) | `src/contracts`, `src/campaign`, `src/adapters`                               | split + rewrite                          |
| `.../analysis/{budget,closure,freeze,ledger,recovery,selector}.ts`                      | `src/campaign/{ledger,freeze,close,run,assess}.ts`                            | split + rewrite                          |
| `.../analysis/journal.ts`                                                               | `src/evaluators/docs/journal.ts`                                              | move (bytes preserved apart from header) |
| `.../Containerfile`, `container-run.sh`                                                 | `container/Containerfile`, `src/adapters/podman`                              | rewrite                                  |
| `.../primary-checks/*`, placement corpus, truth, measurement                            | docs `evaluations/docs-placement/`; OTC stages and executes supplied checkers | data stays; execution moves              |
| `.../ac-scoring.mts` judge prompt, classification, recovery policy                      | `src/evaluators/docs/scoring.ts`, `src/campaign/judge.ts`                     | move + rewrite                           |
| docs `src/index.ts` (metadata, ranking, collection, convention)                         | docs `src/{metadata,ranking,collection,convention}.ts`                        | split                                    |
| docs `src/index.ts` (lakes, publication, tools, plugin)                                 | docs `src/lakes.ts`, `src/publication.ts`, `src/index.ts`                     | split                                    |

## Dependency direction

```
cli -> campaign lifecycle -> contracts
       |                    |
       +-> adapters (opencode, podman, process)
       +-> evaluators (docs, skills) -> evidence/contracts
       |     \-> docs/packet  reads prepared evidence
       |     \-> docs/verdict classifies one process result
       +-> reporting
evidence/paths <- every lifecycle module (node built-ins only)
legacy -> contracts only
```

`src/contracts` imports only Node built-ins. `src/evaluators/docs/journal.ts`
imports only `node:crypto` and `node:util`. No core module imports a docs
checkout or reads an ambient Git repository at import time.

The migrated `harness/run.ts` CLI has been removed: it could spawn the docs
repository's `tests/fixtures/placement-harness/harness.mts`, which is an active
cross-repository engine dependency. The reusable evidence guard now lives at
`src/campaign/evidence-guard.ts`, and the one judge-operation renderer is local
to `src/evaluators/docs/assess.ts`. Product-supplied suites and checker bytes
remain external data; OTC stages, hashes and executes them.

## Sandbox boundary

- Subject payloads are staged into `prepare/subjects/<armId>`, inventories
  hashed, and mounted read-only at `/subjects`.
- Case workspaces are staged once and copied per trial; only that copy is
  writable at `/workspace`.
- The config home (skills catalogue and `opencode.json`) is read-only at
  `/config-home`.
- The docs journal is the only other writable mount, and only for docs cases.
- A product checker is staged at `prepare/primary-checks/<caseId>` and run in
  a separate `network: "none"` container with the completed workspace and the
  pristine workspace read-only. It is never mounted into the trial.
- The judge runs in a neutral container with the packet read-only, a neutral
  config home and no arm subjects, campaign manifest or evidence root. Its
  standing-permission block comes from the pristine prepared workspace, never
  the trial's live `AGENTS.md`.
- Suite, campaign, manifest, truth, criteria and other slots are outside the
  model-visible filesystem.
- Credentials travel through a 0600 env file; argv and receipts carry names and
  hashes only. Trial, judge and recovery reservations live under
  `<root>/evidence/{trial,judge,recovery}` and are never released if dispatch
  might have happened.
- `network: "host"` is honest host networking, not provider-only egress.

## Reads, calculations and owned effects

Function names carry ownership. `parseLedger(text)` is a pure calculation;
`readLedger(root)` is a read that returns the recorded value with its explicit
state; `appendLedgerEvent(root, event)` is a command returning the created
resource. Stored receipts are read, derived receipts are calculated from
checked facts and explicit time, and a read never fabricates a missing stored
receipt.

Commands that stage files own their temporaries or accept a caller-owned
directory; previews remove what they create on success, refusal and throw.
Mutable maps, arrays, parsers, hashes and private accumulators are ordinary
calculation state, not shared ownership.

The explicit pure-module boundary is declared in `.defined.json`
`purity.pureModules` and enforced by the `defined` gate's `defined/pure-module`
rule. It follows runtime imports, re-exports and literal dynamic imports,
ignores erased type-only edges, and rejects ambient clock/random/environment/cwd
access and effectful builtins. It is a static syntactic check, not a proof:
computed dynamic imports are refused conservatively, and effects reached
through an opaque passed function are outside its view.

Allow-listed effect adapters hold wiring and effect ownership only; pure
calculations and state transitions they need live in their `*-pure.ts`
companions and are re-exported where callers already depend on them. New pure
companions are listed in `purity.pureModules` so the gate enforces their
boundary too.

The gate's content scope is the whole repository: `.defined.json` declares no
`scope.include` narrowing. The purity frontier covers `src/**`, `examples/**`,
`rehearsals/**`, `scripts/**`, `tests/fixtures/**`, `tests/support/**` and
`tests/property-seed.ts`; effect-free modules are listed in
`purity.pureModules` and every file reaching an ambient effect carries its
narrow `purity.effects.allow` entry. Non-JavaScript artifacts remain in the
content scope the gate checks (Markdown, JSON, JSONL, YAML, text and
properties). Test files (`*.test.*`, `*.spec.*`) are exempt by the gate.
Widening the scope with new declarations is the policy; do not narrow the
content scope to avoid a finding. The base-commit ratchet ignores new
`purity.effects.allow` capabilities for paths already tracked at the base
revision. The adopting branch reported 164 pre-existing
`defined/effect-adapter` findings in those newly covered files; most are
branch-ratchet artefacts because the pinned gate predates an upstream ratchet
fix. The durable post-merge debt is one finding: the runtime install-path loader
in `rehearsals/smoke/support.mts`, which carries a `Why use dynamic-import here:`
seam note for a path known only at runtime. The two avoidable dynamic imports in
`rehearsals/smoke/main.mts` are now static. A dated `legacyCodebase` migration
stages the remaining finding (owner `mark`; ticket `defined-audit-rehearsals`
and due 2027-03-31 remain for operator confirmation); new effects still meet the
target from day one.

## Evidence, lifecycle and execution seams

```
campaign/{run,assess,judge,close,status,report}
        |
        +-> evidence/{containment,capture,source-identity,assessments}
        +-> campaign/{admission,budget,stop-policy}
        +-> adapters/{process,podman,opencode}
```

- `src/evidence` distinguishes missing, valid, corrupt, unsupported and
  conflicting records. Capture validity is derived from the raw stream and
  reconciled with saved metadata, not read from a flag.
- `src/campaign/admission.ts` is the one admission/closure decision: dispatch,
  assessment publication and closure take the same short lock and re-read the
  ledger inside it. `src/campaign/budget.ts` owns durable claims for trial,
  judge and recovery.
- The journal verifier has one implementation at
  `src/evaluators/docs/journal.ts`.
- Assessment source identity binds the primary-check record, docs journal and
  key, and the evaluated workspace identity in addition to capture metadata.
  Genuine v0.1.1 records are read through an explicit historical path with
  stated limitations.
- Assessment identity excludes `assessedAt`: repeating identical work reuses
  the first record and timestamp, changed evidence is refused, and unrun state
  is derived rather than persisted.
- Process capture bounds each stream in bytes, marks overflow explicitly and
  decodes complete UTF-8. Trial and judge environment files are removed on
  every path; owned containers are stopped and removed by their own name.
- Judge packets are streamed on stdin, never argv; a packet above the host's
  single-argument limit is delivered intact.
- `npm test` stays hermetic; `npm run test:smoke` is the real-container proof
  (`docs/smoke.md`). It needs no sibling docs checkout.

## Judge extraction

The judge split is complete. Packet construction and arm-blindness live in
`src/evaluators/docs/packet.ts`; verdict classification and failure classes live
in `src/evaluators/docs/verdict.ts`. `src/campaign/judge.ts` keeps admission,
reservation, dispatch, attempt storage, terminal publication and checked
selection: it supplies the root, slot, case, campaign identifiers and a
bounded process result, and consumes the evaluator's packet and outcome.

The seam is deliberately narrow:

- the packet module reads only prepared evidence and the campaign root; the
  blindness check receives campaign identifiers as data instead of importing a
  prepared manifest;
- the verdict module classifies a complete or failed process against the
  recorded mutation state and knows nothing about claims, budgets or selectors;
- terminal publication holds the campaign admission lock across attempt
  evidence, claim closure, the ledger event and the selection, so a concurrent
  close cannot observe a judged verdict without its selection.

A parity test rebuilds the packet through the evaluator and compares it byte for
byte with the registered attempt packet; the existing judge suite proves
classification and selection behaviour is unchanged.

## Legacy surface retirement

The historical recorded-evidence analyser (`otc replay`), its migrated
`analysis/` tree and the frozen prod014 readers were retired on 2026-12-11.
There were no remaining OTC users: the campaign lifecycle and the live docs
evaluator are the only supported surfaces. The docs repository may keep its old
engine at its own tag for provenance; OTC no longer ships a reader for those
roots and never rewrites them.
