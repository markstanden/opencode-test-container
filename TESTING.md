# Testing

Two layers, two questions:

1. **Ordinary tests** — do the contracts, lifecycle, evaluators, CLI and
   installed package behave? Node's runner; no credentials, provider calls or
   ambient Git/signing config.
2. **Offline rehearsal** — do the real Podman image, real OpenCode CLI and real
   docs plugin behave against a scripted loopback provider? Manual, separate
   from `npm test`, zero paid calls.

## Setup

Node ≥ 26 (`engines`). Reproducible install from the lockfile:

```sh
npm ci
```

## Task selector

| Task                    | Command                                 | Provider calls            |
| ----------------------- | --------------------------------------- | ------------------------- |
| One unit file           | `node --test tests/unit/<file>.test.ts` | none                      |
| Inner loop              | `npm test && npm run typecheck`         | none                      |
| Final verdict           | `defined comply`                        | none; may repair the tree |
| Typecheck               | `npm run typecheck`                     | none                      |
| Coverage                | `npm run test:coverage`                 | none                      |
| Real containers         | `npm run test:smoke`                    | scripted loopback only    |
| Installed CLI proof     | included in `npm test` (`tests/cli`)    | none                      |
| Offline real rehearsal  | `npm run rehearse:offline`              | scripted loopback only    |
| Fresh docs rehearsal    | `npm run rehearse:fresh-docs`           | scripted loopback only    |
| Installed-tarball proof | `npm run rehearse:installed`            | scripted loopback only    |

`npm test` builds `dist/` first because the CLI/package tests execute the
installed JavaScript shape, not only TypeScript source. `npm run typecheck`
covers source, tests and `.mts` rehearsals in one no-emit check.

Packaging tests stage a copy of the packable inputs before running `npm pack`,
so `prepack` rebuilds a test-owned `dist/` instead of racing other tests over
the checkout's build output.

## Coverage

`npm run test:coverage` runs `scripts/check-coverage.mjs`. The script generates
`coverage/lcov.info` for Sonar and fails if a TypeScript source file was never
imported by the suite (type-only modules and re-export facades are documented
exclusions). The floors themselves live only in `.defined.json`: the `defined`
gate reads the same lcov and enforces the aggregate and per-file minimums.

The historical recorded-evidence analysis suite, its mini replay parity test
and the frozen prod014 readers were retired on 2026-12-11; the campaign
lifecycle and the live docs evaluator are the supported surface.

## Real-container smoke suite

```sh
npm run test:smoke
```

Separate and mandatory: packs the package, installs the tarball into a spaced
temporary consumer, builds one fresh image from the packaged recipe and runs
S01–S12 against real Podman. It needs rootless Podman and registry access for
the build, no sibling docs checkout and no real credentials. See
[`docs/smoke.md`](docs/smoke.md).

## Offline rehearsal

```sh
npm run rehearse:offline
```

Requirements: Podman; an image containing OpenCode (default
`localhost/opencode-placement-trials:latest`, OpenCode 2.2.6); a docs plugin
checkout at `../opencode-docs-plugin` unless `OTC_DOCS_PLUGIN` names one.
The rehearsal starts a scripted provider, counts chat requests separately from
readiness probes and asserts:

- skill positive, negative, wrong-skill and failed-load outcomes;
- truncated capture is invalid, not a negative;
- docs useful write passes and a gate-blocked write keeps zero credit;
- no hidden criteria or campaign/suite files appear in the trial payload;
- every slot made at least one provider request and zero real calls.

```sh
npm run rehearse:fresh-docs
```

Runs a fresh docs campaign through primary checks, the blind judge, one
`json-syntax` recovery, an exhausted judge budget, checked selection, closure,
analysis and post-close refusal. The product checker runs in the image; the
scripted provider returns both trial and judge turns. It asserts the checker is
not in the trial payload, the primary failure fails the criterion, the refused
write keeps zero credit, the recovery selects `attempt-002` from identical
packet bytes, and no real provider is reachable.

Set `OTC_KEEP_REHEARSAL=1` to keep the work directory.

## Installed-tarball proof

```sh
npm run rehearse:installed
```

Packs `dist/`, installs the tarball into a temporary consumer whose path
contains a space, and runs the same fresh docs lifecycle through the installed
`otc` binary. The receipt records the tarball filename, SHA-256 and npm
integrity, the installed version and the full lifecycle result. The image is
built manually from `container/Containerfile` (see `container/README.md`); the
rehearsal pins the already-built image ID.

## Troubleshooting

| Symptom                          | First evidence                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `image not known`                | freeze resolved an ID without `sha256:`; check the adapter output                             |
| container exits 1 with no events | read `stderr.txt`; a plugin load path or provider auth failed                                 |
| `capture is invalid`             | `meta.json.captureProblems` names missing text, parse failures, timeout or overflow           |
| `delivery check failed`          | compare `prepare/manifest.json`, staged subjects and `prepare/frozen.json`                    |
| `docs journal is absent`         | confirm `docs-task` case, `DOCS_OPERATION_JOURNAL*` env file entries and the `/journal` mount |
| `trial budget exhausted`         | the ledger has as many `trial-start` events as the declared budget                            |
| `campaign is closed`             | closure is final; start a fresh root                                                          |
