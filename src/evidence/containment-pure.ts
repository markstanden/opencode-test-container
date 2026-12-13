import { isAbsolute, relative, resolve, sep } from "node:path";

/** Whether a relative path stays under its root without normalisation tricks. */
export function isSafeRelativePath(path: string): boolean {
    if (path === "" || isAbsolute(path) || path.includes("\0")) return false;
    const normalised = resolve("/", path);
    const rel = relative("/", normalised);
    return rel !== ".." && !rel.startsWith(`..${sep}`);
}
