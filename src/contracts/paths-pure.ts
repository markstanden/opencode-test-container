/**
 * Deterministic path string calculations without Node built-ins.
 *
 * These helpers cover the POSIX-style paths the harness composes from campaign
 * roots; the result depends only on the strings passed in, never on the
 * process working directory.
 */

/** Internal split of a path into its absolute flag and normalised segments. */
interface NormalisedPath {
    /** Whether the path starts at the root. */
    absolute: boolean;
    /** The normalised non-empty path segments. */
    segments: string[];
}

/** Apply one path segment to the accumulator, honouring dot segments. */
function applySegment(path: NormalisedPath, part: string): void {
    if (part === "" || part === ".") return;
    if (part !== "..") {
        path.segments.push(part);
        return;
    }
    if (
        path.segments.length > 0 &&
        path.segments[path.segments.length - 1] !== ".."
    ) {
        path.segments.pop();
        return;
    }
    if (!path.absolute) path.segments.push("..");
}

/** Split and normalise one path's components. */
function normalise(path: string): NormalisedPath {
    const result: NormalisedPath = {
        absolute: path.startsWith("/"),
        segments: [],
    };
    for (const part of path.split("/")) {
        applySegment(result, part);
    }
    return result;
}

/** Render normalised components back to a path string. */
function render(path: NormalisedPath): string {
    const joined = path.segments.join("/");
    if (path.absolute) return `/${joined}`;
    return joined === "" ? "." : joined;
}

/**
 * Whether a path string is absolute.
 * @param path The candidate path.
 * @returns True when the path starts at the root.
 */
export function isAbsolutePath(path: string): boolean {
    return path.startsWith("/");
}

/**
 * Join path segments, normalising separators and dot segments.
 * @param parts The path segments to join.
 * @returns The normalised joined path.
 */
export function joinPath(...parts: readonly string[]): string {
    return render(normalise(parts.filter((part) => part !== "").join("/")));
}

/**
 * Resolve a path against a base directory string.
 * @param base The base directory.
 * @param path The path to resolve; absolute paths ignore the base.
 * @returns The normalised resolved path.
 */
export function resolvePath(base: string, path: string): string {
    if (isAbsolutePath(path)) return render(normalise(path));
    return render(normalise(base === "" ? path : `${base}/${path}`));
}

/** Remove trailing separators without a backtracking regular expression. */
function withoutTrailingSlashes(path: string): string {
    let end = path.length;
    while (end > 0 && path[end - 1] === "/") end -= 1;
    return path.slice(0, end);
}

/**
 * The directory portion of a path string.
 * @param path The source path.
 * @returns The parent directory, "." for a bare name, or "/" at the root.
 */
export function dirnameOfPath(path: string): string {
    const clean = withoutTrailingSlashes(path);
    if (clean === "") return path === "" ? "." : "/";
    const slash = clean.lastIndexOf("/");
    if (slash < 0) return ".";
    return slash === 0 ? "/" : clean.slice(0, slash);
}

/**
 * The final component of a path string.
 * @param path The source path.
 * @returns The basename without trailing separators.
 */
export function basenameOfPath(path: string): string {
    const clean = withoutTrailingSlashes(path);
    const slash = clean.lastIndexOf("/");
    return slash < 0 ? clean : clean.slice(slash + 1);
}

/**
 * The relative path from one normalised path to another.
 * @param from The starting path.
 * @param to The destination path.
 * @returns The relative path between the two.
 */
export function relativePath(from: string, to: string): string {
    const start = normalise(from);
    const end = normalise(to);
    if (start.absolute !== end.absolute) return render(end);
    let common = 0;
    while (
        common < start.segments.length &&
        common < end.segments.length &&
        start.segments[common] === end.segments[common]
    ) {
        common += 1;
    }
    const up = start.segments.slice(common).map(() => "..");
    return [...up, ...end.segments.slice(common)].join("/");
}
