import type { LedgerEvent, LedgerRead } from "./ledger.ts";

/** The finite ledger event names the lifecycle understands. */
export const LEDGER_EVENTS = [
    "trial-start",
    "trial-end",
    "primary-check",
    "assessment",
    "judge-attempt",
    "judge-selection",
    "close",
] as const;

/** One ledger event name. */
export type LedgerEventName = (typeof LEDGER_EVENTS)[number];

/** Whether a value names a known event. */
export function isEventName(value: unknown): value is LedgerEventName {
    return (
        typeof value === "string" &&
        (LEDGER_EVENTS as readonly string[]).includes(value)
    );
}

/** Count the trial launches recorded in a ledger. */
export function trialStarts(events: readonly LedgerEvent[]): LedgerEvent[] {
    return events.filter((event) => event.event === "trial-start");
}

/** Count the durable assessments recorded in a ledger. */
export function assessmentEvents(
    events: readonly LedgerEvent[],
): LedgerEvent[] {
    return events.filter((event) => event.event === "assessment");
}

/** The slot ids that have started, in order. */
export function startedSlots(events: readonly LedgerEvent[]): string[] {
    return trialStarts(events)
        .map((event) =>
            typeof event.slotId === "string" ? event.slotId : null,
        )
        .filter((slot): slot is string => slot !== null);
}

/** Why a launch is refused by ledger/budget state, or null when permitted. */
export function launchRefusal(
    read: LedgerRead,
    budget: { trials: number },
): string | null {
    if (read.state === "malformed") {
        return `attempt ledger is malformed: ${read.problems.join("; ")}`;
    }
    if (read.state === "closed") {
        return "campaign is closed; no further dispatch is permitted";
    }
    if (trialStarts(read.events).length >= budget.trials) {
        return `trial budget exhausted (${budget.trials})`;
    }
    return null;
}
