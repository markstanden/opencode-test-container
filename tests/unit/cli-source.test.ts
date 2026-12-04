import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    COMMANDS,
    USAGE,
    parseArgs,
    parseArgsWithDefaults,
} from "../../src/cli/otc.ts";

describe("CLI source surface", () => {
    it("parses repeatable and comma-separated slot selectors", () => {
        // Act
        const options = parseArgs([
            "run",
            "--root",
            "/tmp/root",
            "--slot",
            "s1,s2",
            "--slot",
            "s3",
        ]);

        // Assert
        assert.equal(options.command, "run");
        assert.equal(options.root, "/tmp/root");
        assert.deepEqual(options.slots, ["s1", "s2", "s3"]);
    });

    it("keeps every documented command dispatchable", () => {
        // Act
        const documented = COMMANDS.filter((command) =>
            USAGE.includes(command),
        );

        // Assert
        assert.deepEqual(documented, [...COMMANDS]);
    });

    it("rejects an unknown option as usage error", () => {
        // Act / Assert
        assert.throws(() => parseArgs(["status", "--wat"]), /unknown option/);
    });

    it("keeps omission of the selector as the whole schedule", () => {
        // Act
        const options = parseArgs(["run", "--root", "/tmp/root"]);

        // Assert
        assert.deepEqual(options.slots, []);
        assert.equal(options.provided.includes("--slot"), false);
    });

    for (const value of ["", " ", "s1,,s2", "s1, ", ",s1", "s1,s1"]) {
        // Why not use property here: the rows are the documented malformed selector shapes.
        it(`refuses the malformed selector ${JSON.stringify(value)}`, () => {
            // Act / Assert
            assert.throws(
                () =>
                    parseArgs(["run", "--root", "/tmp/root", "--slot", value]),
                /--slot/,
                `accepted selector ${JSON.stringify(value)}`,
            );
        });
    }

    for (const [args, pattern] of [
        [
            ["close", "--root", "/tmp/root", "--dry-run"],
            /close does not accept --dry-run/,
        ],
        [
            ["status", "--root", "/tmp/root", "--slot", "s1"],
            /status does not accept --slot/,
        ],
        [
            ["delivery-check", "--root", "/tmp/root", "--json"],
            /delivery-check does not accept --json/,
        ],
    ] as Array<[string[], RegExp]>) {
        it(`refuses the undefined flag for ${args[0]}`, () => {
            // Act / Assert
            assert.throws(() => parseArgs(args), pattern);
        });
    }

    it("accepts the documented flags for run, judge and assess", () => {
        // Act
        const [run, judge, assess] = [
            parseArgs([
                "run",
                "--root",
                "/tmp/root",
                "--slot",
                "s1",
                "--passthrough",
                "TOKEN",
                "--dry-run",
                "--json",
            ]),
            parseArgs(["judge", "--root", "/tmp/root", "--dry-run", "--json"]),
            parseArgs(["assess", "--root", "/tmp/root", "--json"]),
        ];

        // Assert
        assert.deepEqual(run.slots, ["s1"]);
        assert.equal(run.dryRun, true);
        assert.equal(judge.dryRun, true);
        assert.equal(assess.json, true);
    });

    it("parses with explicit defaults without disturbing argv or other calls", () => {
        // Arrange
        const argv = ["run", "--slot", "s1"];
        const original = [...argv];

        // Act
        const [first, second, overridden] = [
            parseArgsWithDefaults(argv, {
                campaign: "campaign.json",
                root: "/tmp/root",
            }),
            parseArgsWithDefaults(argv, {
                campaign: null,
                root: null,
            }),
            parseArgsWithDefaults(["run", "--root", "/x"], {
                campaign: null,
                root: "default-root",
            }),
        ];

        // Assert
        assert.deepEqual(argv, original);
        assert.equal(first.campaign, "campaign.json");
        assert.equal(first.root, "/tmp/root");
        assert.equal(second.campaign, null);
        assert.equal(second.root, null);
        assert.deepEqual(first.slots, ["s1"]);
        assert.deepEqual(second.slots, ["s1"]);
        assert.notEqual(first.slots, second.slots);
        assert.equal(overridden.root, "/x");
        assert.throws(
            () =>
                parseArgsWithDefaults(["run", "--root"], {
                    campaign: null,
                    root: null,
                }),
            /needs a value/,
        );
    });

    // Why use ambient-environment here: OTC_CAMPAIGN and OTC_ROOT are the entry point's env defaults; the test sets both and restores them in a finally block.
    it("keeps the environment defaults on the public entry point", () => {
        // Arrange
        const campaign = process.env.OTC_CAMPAIGN;
        const root = process.env.OTC_ROOT;
        process.env.OTC_CAMPAIGN = "env-campaign.json";
        process.env.OTC_ROOT = "env-root";
        try {
            // Act
            const options = parseArgs(["status"]);

            // Assert
            assert.equal(options.campaign, "env-campaign.json");
            assert.equal(options.root, "env-root");
        } finally {
            if (campaign === undefined) delete process.env.OTC_CAMPAIGN;
            else process.env.OTC_CAMPAIGN = campaign;
            if (root === undefined) delete process.env.OTC_ROOT;
            else process.env.OTC_ROOT = root;
        }
    });
});
