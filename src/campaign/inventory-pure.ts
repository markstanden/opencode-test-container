import { relativePath } from "../contracts/paths-pure.ts";
import { compareCodeUnits } from "../contracts/ordering.ts";
import type { Inventory, InventoryEntry } from "./inventory.ts";

/** The relative, forward-slash path for one inventory entry. */
export function entryPath(realRoot: string, path: string): string {
    return relativePath(realRoot, path);
}

/** The kind a legacy entry describes when the field is absent. */
function kindOf(entry: InventoryEntry): "file" | "symlink" | "directory" {
    return entry.kind ?? (entry.link === undefined ? "file" : "symlink");
}

/** The execute-bit difference, when both sides recorded it. */
function executableProblem(
    path: string,
    expected: InventoryEntry,
    observed: InventoryEntry,
): string | null {
    if (
        expected.executable === undefined ||
        observed.executable === undefined ||
        expected.executable === observed.executable
    ) {
        return null;
    }
    return `changed executable bit ${path} (${expected.executable ? "on" : "off"} -> ${observed.executable ? "on" : "off"})`;
}

/**
 * Compare one path's identity: kind, link target, content bytes and, when the
 * frozen entry recorded it, the execute bit. A link retargeted to identical
 * bytes is still a change; an execute bit that was never recorded is not a
 * change, so historical inventories keep their original semantics.
 * @param path The relative path.
 * @param expected The frozen entry.
 * @param observed The current entry.
 * @returns Differences; empty means identical identity.
 */
export function inventoryEntryDifferences(
    path: string,
    expected: InventoryEntry,
    observed: InventoryEntry,
): string[] {
    const problems: string[] = [];
    const expectedKind = kindOf(expected);
    const observedKind = kindOf(observed);
    if (expectedKind !== observedKind) {
        problems.push(
            `changed kind ${path} (${expectedKind} -> ${observedKind})`,
        );
    }
    if ((expected.link ?? null) !== (observed.link ?? null)) {
        problems.push(
            `retargeted link ${path} (${expected.link ?? "(none)"} -> ${observed.link ?? "(none)"})`,
        );
    }
    if (expected.sha256 !== observed.sha256) {
        problems.push(`changed ${path}`);
    }
    const executable = executableProblem(path, expected, observed);
    if (executable !== null) problems.push(executable);
    return problems;
}

/**
 * The paths whose identity differs between two inventories, in sorted order.
 * @param before The earlier inventory.
 * @param after The later inventory.
 * @param ignored Paths excluded from the comparison.
 * @returns Changed, added and removed paths.
 */
export function changedInventoryPaths(
    before: Inventory,
    after: Inventory,
    ignored: readonly string[] = [],
): string[] {
    const skip = new Set(ignored);
    const beforeMap = new Map(before.map((entry) => [entry.path, entry]));
    const afterMap = new Map(after.map((entry) => [entry.path, entry]));
    const changed = new Set<string>();
    for (const [path, entry] of afterMap) {
        if (skip.has(path)) continue;
        const previous = beforeMap.get(path);
        if (
            previous === undefined ||
            inventoryEntryDifferences(path, previous, entry).length > 0
        ) {
            changed.add(path);
        }
    }
    for (const path of beforeMap.keys()) {
        if (!skip.has(path) && !afterMap.has(path)) changed.add(path);
    }
    return [...changed].sort(compareCodeUnits);
}
