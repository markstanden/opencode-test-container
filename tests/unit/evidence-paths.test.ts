import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    admissionLockPath,
    assessmentPath,
    assessmentsRoot,
    canonicalPath,
    claimsDirectory,
    claimsRoot,
    evidenceRoot,
    judgeAttemptDirectory,
    judgeDirectory,
    judgeRoot,
    ledgerPath,
    packetPath,
    pathWithin,
    relativeWithin,
    selectionPath,
    trialDirectory,
    trialsRoot,
} from "../../src/evidence/paths.ts";

describe("component-aware containment", () => {
    // Why not use property here: each row is a distinct containment shape (self, descendant, prefix sibling, dot-prefixed child, traversal); a generator would have to encode the expected answer alongside the input.
    for (const [parent, child, expected] of [
        ["/campaign/evidence", "/campaign/evidence", true],
        ["/campaign/evidence", "/campaign/evidence/trials/s1", true],
        ["/campaign/evidence", "/campaign/evidence-archive", false],
        ["/campaign/evidence", "/campaign/evidence/..cache", true],
        ["/campaign/evidence", "/campaign/other", false],
        ["/campaign/evidence", "/campaign/evidence/../other", false],
        ["/campaign/evidence", "/elsewhere", false],
    ] as const) {
        it(`decides containment for ${parent} -> ${child}`, () => {
            // Act
            const within = pathWithin(parent, child);

            // Assert
            assert.equal(within, expected);
        });
    }
});

describe("relative containment decisions", () => {
    // Why not use property here: each row is a distinct shape (empty, absolute,
    // traversal, dot-prefixed child, ordinary child); a generator would have to
    // encode the expected answer alongside the input.
    for (const [rel, expected] of [
        ["", true],
        ["/elsewhere", false],
        ["../up", false],
        ["..cache", true],
        ["trials/s1", true],
    ] as const) {
        it(`decides containment for ${JSON.stringify(rel)}`, () => {
            // Act
            const within = relativeWithin(rel);

            // Assert
            assert.equal(within, expected);
        });
    }
});

describe("canonical path resolution", () => {
    let work = "";

    before(() => {
        work = mkdtempSync(join(tmpdir(), "otc-paths-"));
    });

    after(() => {
        rmSync(work, { recursive: true, force: true });
    });

    it("resolves a symlinked ancestor even when the tail does not exist", () => {
        // Arrange
        const real = join(work, "real");
        const link = join(work, "link");
        mkdirSync(real);
        symlinkSync(real, link, "dir");
        const proposed = join(link, "absent", "nested");

        // Act
        const canonical = canonicalPath(proposed);

        // Assert
        assert.equal(canonical, join(realpathSync(real), "absent", "nested"));
    });

    it("returns the real path when the whole path exists", () => {
        // Arrange
        const real = join(work, "existing");
        mkdirSync(real);

        // Act
        const canonical = canonicalPath(real);

        // Assert
        assert.equal(canonical, realpathSync(real));
    });
});

describe("canonical evidence layout", () => {
    // Why not use property here: each row is a distinct named location in one fixed on-disk layout, so the expected literal is the contract rather than a derivable law.
    for (const [name, build, expected] of [
        ["evidenceRoot", () => evidenceRoot("/campaign"), "/campaign/evidence"],
        [
            "ledgerPath",
            () => ledgerPath("/campaign"),
            "/campaign/evidence/ATTEMPTS.jsonl",
        ],
        [
            "admissionLockPath",
            () => admissionLockPath("/campaign"),
            "/campaign/evidence/ADMISSION.lock",
        ],
        [
            "trialsRoot",
            () => trialsRoot("/campaign"),
            "/campaign/evidence/trials",
        ],
        [
            "trialDirectory",
            () => trialDirectory("/campaign", "s1"),
            "/campaign/evidence/trials/s1",
        ],
        [
            "judgeRoot",
            () => judgeRoot("/campaign"),
            "/campaign/evidence/judgements",
        ],
        [
            "judgeDirectory",
            () => judgeDirectory("/campaign", "s1"),
            "/campaign/evidence/judgements/s1",
        ],
        [
            "judgeAttemptDirectory",
            () => judgeAttemptDirectory("/campaign", "s1", "attempt-001"),
            "/campaign/evidence/judgements/s1/attempt-001",
        ],
        [
            "selectionPath",
            () => selectionPath("/campaign", "s1"),
            "/campaign/evidence/judgements/s1/selection.json",
        ],
        [
            "packetPath",
            () => packetPath("/campaign", "s1"),
            "/campaign/evidence/judgements/s1/packet.md",
        ],
        [
            "assessmentPath",
            () => assessmentPath("/campaign", "s1"),
            "/campaign/evidence/assessments/s1.json",
        ],
        [
            "assessmentsRoot",
            () => assessmentsRoot("/campaign"),
            "/campaign/evidence/assessments",
        ],
        ["claimsRoot", () => claimsRoot("/campaign"), "/campaign/evidence"],
        [
            "claimsDirectory trial",
            () => claimsDirectory("/campaign", "trial"),
            "/campaign/evidence/trial",
        ],
        [
            "claimsDirectory judge",
            () => claimsDirectory("/campaign", "judge"),
            "/campaign/evidence/judge",
        ],
        [
            "claimsDirectory recovery",
            () => claimsDirectory("/campaign", "recovery"),
            "/campaign/evidence/recovery",
        ],
    ] as const) {
        it(`names the documented path for ${name}`, () => {
            // Act
            const named = build();

            // Assert
            assert.equal(named, expected);
        });
    }
});
