/**
 * The crypto-backed facade over the pure operations-journal verifier.
 *
 * The pure module owns shape, attribution, dispatch matching and the result
 * types; this adapter supplies HMAC/SHA-256 and timing-safe comparison, so the
 * pure module takes no Node built-in dependency.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
    verifyOperationsJournalWith,
    type JournalDispatch,
    type JournalIdentity,
    type JournalVerification,
} from "./journal-pure.ts";

export {
    type CreditedJournalRecord,
    type HostDispatches,
    type JournalDispatch,
    type JournalIdentity,
    type JournalVerification,
    type RejectedJournalRecord,
    hostDispatchesFromTrail,
    isServedRecord,
    journalIdentityFromTrail,
    journalRecordAttributed,
    journalSummary,
} from "./journal-pure.ts";

/**
 * Whether a record's MAC matches the given key. The MAC covers every field
 * except `mac`, in the record's own member order, exactly as the plugin writes
 * it.
 * @param record The journal record.
 * @param key The run's signing key.
 * @returns True when the MAC is well formed and matches.
 */
export function journalMacValid(
    record: Record<string, unknown>,
    key: string,
): boolean {
    const mac = record.mac;
    if (typeof mac !== "string") return false;
    const body = Object.fromEntries(
        Object.entries(record).filter(([field]) => field !== "mac"),
    );
    const expected = createHmac("sha256", key)
        .update(JSON.stringify(body), "utf8")
        .digest("hex");
    const left = Buffer.from(expected, "hex");
    const right = Buffer.from(mac, "hex");
    return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Check a captured answer against the producer's `meta.answerHash`.
 *
 * The harness hashes the exact final-answer text as bytes (`sha256(text)`),
 * so the analyser must hash the recorded `final.md` bytes, never a normalised
 * rendering. A missing hash leaves the answer unbound rather than trusted.
 * @param answer The recorded answer bytes.
 * @param answerHash The producer's recorded hash, when present.
 * @param settings The optional binding settings.
 * @param settings.allowUnbound Explicit read-only coverage for legacy evidence
 *   written before the producer recorded a hash.
 * @returns A problem, or null when the answer is bound.
 */
export function answerIdentityProblem(
    answer: string,
    answerHash: unknown,
    settings: { allowUnbound?: boolean } = {},
): string | null {
    if (typeof answerHash !== "string" || answerHash === "") {
        return settings.allowUnbound
            ? null
            : "no recorded answer hash; the answer cannot be bound to its trial";
    }
    const actual = createHash("sha256").update(answer, "utf8").digest("hex");
    if (actual !== answerHash) {
        return "recorded answer does not match meta.answerHash; the answer was altered after capture";
    }
    return null;
}

/**
 * Verify one captured journal against this run's identity and host dispatches.
 * @param input The captured lines, key and run observations.
 * @param input.lines The captured journal lines, or undefined when absent.
 * @param input.key The run's signing key, or null when unavailable.
 * @param input.identity The run's observed session and message ids.
 * @param input.callIds The execute call ids in the run's trail.
 * @param input.nativeCalls The docs calls the host recorded directly.
 * @param input.dispatches The nested docs dispatches the host recorded.
 * @returns The explicit verification result.
 */
export function verifyOperationsJournal(input: {
    lines: readonly string[] | undefined;
    key: string | null | undefined;
    identity: JournalIdentity;
    callIds: ReadonlySet<string>;
    nativeCalls?: readonly JournalDispatch[];
    dispatches: readonly JournalDispatch[];
}): JournalVerification {
    return verifyOperationsJournalWith(input, journalMacValid);
}
