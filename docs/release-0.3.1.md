# Release 0.3.1

Status: **published** 2026-12-12.

## What this release is

`0.3.1` is the first published release after `0.2.0`. It includes the
backward-compatible leading-underscore identifier fix (#31) and the changes
merged through #32.

| Fact                   | Value                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proposed version       | `0.3.1`                                                                                                                                                          |
| Base (reviewed `main`) | `588fd6012d0e4fe48e9ee9d9bd8023b7613f7830`                                                                                                                       |
| Last published         | `0.2.0`, tagged `v0.2.0` at `0bf96c1`                                                                                                                            |
| Included pull requests | [#31](https://github.com/markstanden/opencode-test-container/pull/31), [#32](https://github.com/markstanden/opencode-test-container/pull/32) and this release PR |
| Publication route      | the tag-triggered `.github/workflows/npm--publish.yml` over npm trusted publishing                                                                               |
| Published              | `2026-12-12T10:06:30Z`, npm `latest` is `0.3.1`                                                                                                                  |
| Tag owner              | a human, after the agreed candidate is merged                                                                                                                    |

## Why this is 0.3.1 and not 0.3.0

`0.3.0` was merged as #32 and tagged `v0.3.0` at `588fd60`, but the publish run
failed before the publish step:

```json
{
    "status": "not_compliant",
    "errors": [
        {
            "check": "ratchet",
            "kind": "execution",
            "message": "no base revision: set DEFINED_BASE_REF, or fetch origin/HEAD, so the gate can compare the base config"
        }
    ]
}
```

A tag build has no usable `github.event.before` (all zeros for a new tag) and
`actions/checkout` creates no `origin/HEAD`; the publish workflow mirrored the
managed gate's `docker run` but never forwarded `DEFINED_BASE_REF`. npm never
received `0.3.0`. The repository's `release tags are immutable` ruleset blocks
moving or deleting `v0.3.0`, so `0.3.1` supersedes it.

This release adds the missing forwarding: the publish gate now receives
`DEFINED_BASE_REF=origin/main`, the tip the tag check already fetches.

## Changes from 0.2.0

### Identifiers and contracts

- **Identifiers may begin with an underscore.** The shared `ID_PATTERN` is
  `/^\w[\w.-]*$/`, so the system-config bundle's real skill ids (`_caveman`,
  `_create-test`, …) and its eval suite's case ids validate. Empty ids,
  whitespace, path separators, a leading dot, a leading hyphen and parent
  traversal remain rejected; every previously valid id stays valid.

### Lifecycle and tooling

- **Legacy replay surface retired.** The prod014 readers and the forward
  coverage ratchet are gone; the replay surface is replaced by the current
  campaign lifecycle.
- **Coverage floors raised.** The per-file floor is 99/96/99 (line/branch/
  function) after the sweep to the house minimum.
- **Mutation audit harness added.** Stryker runs as an isolated audit, not a
  gate condition.
- **Command/query boundaries refactored.** The lifecycle modules separate
  reads, calculations and owned effects.
- **SonarCloud analysis wired into CI** and the pull-request flow.
- **Defined gate pin advanced** through the series to `1dea4a2b9d58`, the
  revision this release is gated and published with.

## Published

Measured from the registry after the tag-triggered run:

| Field       | Value                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Version     | `0.3.1`, npm `latest`                                                                             |
| Published   | `2026-12-12T10:06:30Z`                                                                            |
| `gitHead`   | `146ef4e22ef704c31f675bb8df20b6d7725031aa`                                                        |
| Tag         | annotated `v0.3.1`, peeling to `146ef4e`                                                          |
| Tarball     | `markstanden-opencode-test-container-0.3.1.tgz`, 144 files, 893,085 bytes unpacked                |
| Shasum      | `e34e9165020117f44b9037d65d9c9011dd78c24b`                                                        |
| Integrity   | `sha512-J56VXzycR+Euw6F5LNBCvDE7Of/R7ln+QoDg05JGEw7wiDxEPeedsKPjMFHmNYCD4Fp8UlER/LB7lzKZs2qXyQ==` |
| Provenance  | SLSA v1 attestation published; transparency log index `4367351436`                                |
| Publish run | `48961067996` success; `npm-publish` deployment `8493509547` success                              |

```sh
npm view @markstanden/opencode-test-container version        # 0.3.1
npm view @markstanden/opencode-test-container@0.3.1 gitHead  # 146ef4e22ef704c31f675bb8df20b6d7725031aa
npm view @markstanden/opencode-test-container@0.3.1 dist.attestations
```
