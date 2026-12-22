/**
 * Pure path-containment check for the rehearsal root.
 * @param root Candidate absolute path.
 * @param base Allowed base absolute path.
 * @returns Whether `root` is a strict descendant of `base`, never `base` itself.
 */
export function inside(root: string, base: string): boolean {
    const separator = base.includes("\\") ? "\\" : "/";
    return root.startsWith(`${base}${separator}`);
}
