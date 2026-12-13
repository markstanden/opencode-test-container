import { join } from "node:path";

/** The installed package root, two levels above this module. */
export function packageRoot(): string {
    return join(import.meta.dirname, "..", "..");
}
