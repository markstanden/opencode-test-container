import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    claimAttemptDir,
    clearReservation,
    recordedEntries,
} from "../../src/campaign/evidence-guard.ts";

describe("recorded entries", () => {
    let work = "";

    before(() => {
        work = mkdtempSync(join(tmpdir(), "otc-guard-"));
    });

    after(() => {
        rmSync(work, { recursive: true, force: true });
    });

    it("reports nothing for an absent directory", () => {
        // Act
        const entries = recordedEntries(join(work, "absent"));

        // Assert
        assert.deepEqual(entries, []);
    });

    it("lists evidence while hiding the reservation marker", () => {
        // Arrange
        const directory = join(work, "recorded");
        mkdirSync(directory);
        writeFileSync(join(directory, ".reservation"), "claim", "utf8");
        writeFileSync(join(directory, "meta.json"), "{}", "utf8");
        mkdirSync(join(directory, "journal"));

        // Act
        const entries = recordedEntries(directory);

        // Assert
        assert.deepEqual(entries.sort(), ["journal", "meta.json"]);
    });
});

describe("clearing an abandoned reservation", () => {
    let work = "";

    before(() => {
        work = mkdtempSync(join(tmpdir(), "otc-guard-clear-"));
    });

    after(() => {
        rmSync(work, { recursive: true, force: true });
    });

    it("refuses when the directory does not exist", () => {
        // Act
        const result = clearReservation(join(work, "absent"));

        // Assert
        assert.equal(result.ok, false);
        assert.equal(result.reason, "directory does not exist");
    });

    it("refuses when no reservation is present", () => {
        // Arrange
        const directory = join(work, "no-reservation");
        mkdirSync(directory);

        // Act
        const result = clearReservation(directory);

        // Assert
        assert.equal(result.ok, false);
        assert.equal(result.reason, "no reservation present");
    });

    it("refuses to remove a reservation that protects recorded evidence", () => {
        // Arrange
        const directory = join(work, "protected");
        mkdirSync(directory);
        writeFileSync(join(directory, ".reservation"), "claim", "utf8");
        writeFileSync(join(directory, "primary-check.json"), "{}", "utf8");

        // Act
        const result = clearReservation(directory);

        // Assert
        assert.equal(result.ok, false);
        assert.match(result.reason, /recorded evidence is present/);
        assert.deepEqual(result.entries, ["primary-check.json"]);
        assert.equal(existsSync(join(directory, ".reservation")), true);
        assert.equal(existsSync(join(directory, "primary-check.json")), true);
    });

    it("removes only the reservation when nothing else is recorded", () => {
        // Arrange
        const directory = join(work, "abandoned");
        mkdirSync(directory);
        writeFileSync(join(directory, ".reservation"), "claim", "utf8");

        // Act
        const result = clearReservation(directory);

        // Assert
        assert.equal(result.ok, true);
        assert.equal(result.reason, "reservation cleared; no evidence removed");
        assert.equal(existsSync(join(directory, ".reservation")), false);
        assert.equal(existsSync(directory), true);
    });
});

describe("claiming an attempt directory", () => {
    let work = "";

    before(() => {
        work = mkdtempSync(join(tmpdir(), "otc-guard-claim-"));
    });

    after(() => {
        rmSync(work, { recursive: true, force: true });
    });

    it("creates a fresh attempt directory", () => {
        // Arrange
        const directory = join(work, "fresh");

        // Act
        const result = claimAttemptDir(directory);

        // Assert
        assert.equal(result.ok, true);
        assert.equal(result.reason, "attempt directory created");
        assert.equal(existsSync(directory), true);
    });

    it("refuses an existing attempt directory even when it is empty", () => {
        // Arrange
        const directory = join(work, "empty-attempt");
        mkdirSync(directory);

        // Act
        const result = claimAttemptDir(directory);

        // Assert
        assert.equal(result.ok, false);
        assert.match(result.reason, /already exists; refusing to overwrite/);
        assert.deepEqual(result.entries, []);
    });

    it("reports the entries that protect an existing attempt directory", () => {
        // Arrange
        const directory = join(work, "recorded-attempt");
        mkdirSync(directory);
        writeFileSync(join(directory, "events.jsonl"), "{}\n", "utf8");

        // Act
        const result = claimAttemptDir(directory);

        // Assert
        assert.equal(result.ok, false);
        assert.deepEqual(result.entries, ["events.jsonl"]);
        assert.equal(
            readFileSync(join(directory, "events.jsonl"), "utf8"),
            "{}\n",
        );
    });
});
