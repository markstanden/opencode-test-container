/**
 * One exclusive-open protocol shared by the admission and claim locks.
 *
 * `wx` is the arbitration point: the filesystem decides which caller creates
 * the lock, so a check-then-create race cannot admit two owners. A held lock is
 * waited for a bounded number of attempts and then refused; the lock is never
 * removed by a caller that did not create it.
 */
import { openSync } from "../adapters/fs.ts";
import { sleepSync } from "../contracts/sleep.ts";

/** The opened descriptor, or the bounded refusal. */
export type ExclusiveOpen =
    { ok: true; fd: number } | { ok: false; reason: string };

/**
 * Open `path` exclusively, waiting a bounded time for a current holder.
 * @param path The lock path.
 * @param attempts The maximum number of create attempts.
 * @param waitMs The pause between attempts.
 * @param label The lock name used in diagnostics.
 * @returns The descriptor, or the refusal.
 */
export function openExclusive(
    path: string,
    attempts: number,
    waitMs: number,
    label: string,
): ExclusiveOpen {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            return { ok: true, fd: openSync(path, "wx", 0o600) };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                return {
                    ok: false,
                    reason: `${label} failed: ${error instanceof Error ? error.message : String(error)}`,
                };
            }
            sleepSync(waitMs);
        }
    }
    return { ok: false, reason: `${label} ${path} is held` };
}
