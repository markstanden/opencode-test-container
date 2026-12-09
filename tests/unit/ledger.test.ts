import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    assessmentEvents,
    launchRefusal,
    parseLedger,
    readLedger,
    startedSlots,
    trialStarts,
    type LedgerEvent,
} from "../../src/campaign/ledger.ts";

/** One complete ledger line. */
function line(event: Record<string, unknown>): string {
    return `${JSON.stringify(event)}\n`;
}

/** The minimum accepted event shape. */
function event(overrides: Record<string, unknown>): Record<string, unknown> {
    return {
        schemaVersion: 1,
        event: "trial-start",
        at: "2026-12-09T00:00:00.000Z",
        campaignId: "c",
        ...overrides,
    };
}

describe("ledger parsing", () => {
    it("reports an absent ledger as its own explicit state", () => {
        // Act
        const read = parseLedger(undefined);

        // Assert
        assert.deepEqual(read, {
            state: "absent",
            events: [],
            problems: [],
            closedAt: null,
        });
    });

    it("treats a present but empty ledger as open", () => {
        // Act
        const read = parseLedger("\n\n   \n");

        // Assert
        assert.equal(read.state, "open");
        assert.deepEqual(read.events, []);
        assert.deepEqual(read.problems, []);
    });

    it("reads events in append order while the ledger is open", () => {
        // Arrange
        const text =
            line(event({ event: "trial-start", slotId: "s1" })) +
            line(event({ event: "trial-end", slotId: "s1" }));

        // Act
        const read = parseLedger(text);

        // Assert
        assert.equal(read.state, "open");
        assert.deepEqual(
            read.events.map((entry) => entry.event),
            ["trial-start", "trial-end"],
        );
        assert.equal(read.closedAt, null);
    });

    it("closes on the last closure event and reports its stamp", () => {
        // Arrange
        const text =
            line(event({ event: "close", at: "2026-12-09T01:00:00.000Z" })) +
            line(event({ event: "close", at: "2026-12-09T02:00:00.000Z" }));

        // Act
        const read = parseLedger(text);

        // Assert
        assert.equal(read.state, "closed");
        assert.equal(read.closedAt, "2026-12-09T02:00:00.000Z");
    });

    // Why not use property here: each row is a distinct malformed ledger shape with its own documented diagnosis; the line number is part of the contract.
    for (const [name, text, pattern] of [
        ["a non-JSON line", "{broken\n", /line 1 is not JSON/],
        ["a JSON array", "[]\n", /line 1 is not an object/],
        [
            "an unsupported schema version",
            line(event({ schemaVersion: 2 })),
            /line 1 has an unsupported schemaVersion/,
        ],
        [
            "an unknown event name",
            line(event({ event: "explode" })),
            /line 1 has an unknown event/,
        ],
        [
            "a missing stamp or campaign",
            line({ schemaVersion: 1, event: "trial-start", at: "t" }),
            /line 1 lacks at\/campaignId/,
        ],
        [
            "a later malformed line",
            line(event({})) + "{broken\n",
            /line 2 is not JSON/,
        ],
    ] as const) {
        it(`refuses ${name}`, () => {
            // Act
            const read = parseLedger(text);

            // Assert
            assert.equal(read.state, "malformed");
            assert.equal(
                read.problems.some((problem) => pattern.test(problem)),
                true,
                read.problems.join("; "),
            );
        });
    }

    it("reports an unreadable ledger as malformed, never absent", () => {
        // Arrange
        const root = mkdtempSync(join(tmpdir(), "otc-ledger-read-"));
        mkdirSync(join(root, "evidence", "ATTEMPTS.jsonl"), {
            recursive: true,
        });

        try {
            // Act
            const read = readLedger(root);

            // Assert
            assert.equal(read.state, "malformed");
            assert.match(read.problems.join("; "), /ledger is unreadable/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("ledger projections", () => {
    it("names started slots in order and skips an event without a slot id", () => {
        // Arrange
        const events: LedgerEvent[] = [
            {
                schemaVersion: 1,
                event: "trial-start",
                at: "t1",
                campaignId: "c",
                slotId: "s1",
            },
            {
                schemaVersion: 1,
                event: "trial-start",
                at: "t2",
                campaignId: "c",
            },
            {
                schemaVersion: 1,
                event: "trial-start",
                at: "t3",
                campaignId: "c",
                slotId: "s2",
            },
        ];

        // Act
        const slots = startedSlots(events);

        // Assert
        assert.deepEqual(slots, ["s1", "s2"]);
    });

    it("selects only durable assessment events", () => {
        // Arrange
        const events: LedgerEvent[] = [
            {
                schemaVersion: 1,
                event: "trial-start",
                at: "t1",
                campaignId: "c",
                slotId: "s1",
            },
            {
                schemaVersion: 1,
                event: "assessment",
                at: "t2",
                campaignId: "c",
                slotId: "s1",
            },
        ];

        // Act
        const assessments = assessmentEvents(events);

        // Assert
        assert.deepEqual(
            assessments.map((entry) => entry.event),
            ["assessment"],
        );
        assert.equal(trialStarts(events).length, 1);
    });
});

describe("launch refusals", () => {
    it("permits a launch under budget on an open ledger", () => {
        // Arrange
        const read = parseLedger(line(event({})));

        // Act
        const refusal = launchRefusal(read, { trials: 2 });

        // Assert
        assert.equal(refusal, null);
    });

    // Why not use property here: each row is a distinct documented refusal reason with its own message; the budget boundary is a fixed comparison, not a generated space.
    for (const [name, read, trials, expected] of [
        [
            "an open ledger at the budget",
            parseLedger(line(event({}))),
            1,
            /trial budget exhausted \(1\)/,
        ],
        [
            "a closed campaign",
            parseLedger(
                line(event({ event: "close", at: "2026-12-09T00:00:00.000Z" })),
            ),
            10,
            /campaign is closed; no further dispatch is permitted/,
        ],
        [
            "a malformed ledger",
            parseLedger("{broken\n"),
            10,
            /attempt ledger is malformed: line 1 is not JSON/,
        ],
    ] as const) {
        it(`refuses ${name}`, () => {
            // Act
            const refusal = launchRefusal(read, { trials });

            // Assert
            assert.match(refusal ?? "", expected);
        });
    }
});
