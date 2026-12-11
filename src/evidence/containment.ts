/**
 * Contained evidence reads.
 *
 * Trial workspaces are written by an untrusted subject, so every host-side
 * read of workspace content goes through this module. A workspace (or lake)
 * root must be a real directory, no symlinked ancestor may leave it, and a
 * file read opens the final component with `O_NOFOLLOW`. Directories reached
 * through a symlink are never traversed, and special files are refused rather
 * than opened (a FIFO would otherwise hang the reader).
 *
 * Threat model: the subject runs in a container that has stopped before these
 * reads. A final-component swap is defeated by `O_NOFOLLOW`; a parent swap
 * needs write access to the campaign root after the container stops, which is
 * the same trust as editing the evidence directly and is out of scope. This
 * detects an escaping object, not a host operator who can rewrite every record.
 */
import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    openSync,
    readFileSync,
    readdirSync,
    realpathSync,
    type Stats,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathWithin } from "./paths.ts";

/** One successful contained text read, or the refusal. */
export type ContainedText =
    { ok: true; text: string } | { ok: false; problem: string };

/** One successful contained document, or the refusal. */
export type ContainedDocuments =
    | { ok: true; documents: Array<{ path: string; contents: string }> }
    | { ok: false; problem: string };

/** Whether a relative path stays under its root without normalisation tricks. */
export function isSafeRelativePath(path: string): boolean {
    if (path === "" || isAbsolute(path) || path.includes("\0")) return false;
    const normalised = resolve("/", path);
    const rel = relative("/", normalised);
    return rel !== ".." && !rel.startsWith(`..${sep}`);
}

/** Resolve a root, refusing a symlink at the root itself. */
function realRoot(
    root: string,
): { ok: true; path: string } | { ok: false; problem: string } {
    try {
        const stat = lstatSync(root);
        if (stat.isSymbolicLink()) {
            return {
                ok: false,
                problem: `${root} is a symlink; a workspace root must be a real directory`,
            };
        }
        if (!stat.isDirectory()) {
            return { ok: false, problem: `${root} is not a directory` };
        }
        return { ok: true, path: realpathSync(root) };
    } catch (error) {
        return {
            ok: false,
            problem: `${root}: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
}

/** Whether a resolved path is inside a resolved root. */
function inside(root: string, path: string): boolean {
    return pathWithin(root, path);
}

/**
 * Resolve one path relative to a contained root. A symlink at any component is
 * allowed only when its target stays inside the root; the returned path is the
 * real target, which the caller opens without following a final symlink.
 * @param root The contained root (a real directory).
 * @param path The root-relative path.
 * @returns The real path, or the refusal.
 */
export function resolveContained(
    root: string,
    path: string,
): { ok: true; path: string } | { ok: false; problem: string } {
    if (!isSafeRelativePath(path)) {
        return { ok: false, problem: `${path} is not a safe relative path` };
    }
    const base = realRoot(root);
    if (!base.ok) return base;
    const candidate = join(base.path, path);
    try {
        const real = realpathSync(candidate);
        if (!inside(base.path, real)) {
            return { ok: false, problem: `${path} resolves outside ${root}` };
        }
        return { ok: true, path: real };
    } catch (error) {
        return {
            ok: false,
            problem: `${path}: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
}

/**
 * Read one root-relative regular file's exact bytes without following a
 * symlink at the final component.
 * @param root The contained root.
 * @param path The root-relative path.
 * @param options Optional hook run after classification and before the open.
 * @param options.beforeOpen Runs after classification and before the open.
 * @returns The bytes, or the refusal.
 */
export function readContainedBytes(
    root: string,
    path: string,
    options: { beforeOpen?: (realPath: string) => void } = {},
): { ok: true; bytes: Buffer } | { ok: false; problem: string } {
    const resolved = resolveContained(root, path);
    if (!resolved.ok) return resolved;
    let fd: number | null = null;
    try {
        // Classify before opening: opening a FIFO would block before fstat.
        const pre = lstatSync(resolved.path);
        if (!pre.isFile()) {
            return { ok: false, problem: `${path} is not a regular file` };
        }
        options.beforeOpen?.(resolved.path);
        // O_NONBLOCK closes the replacement race: if a FIFO appears between
        // the classification and the open, the open returns immediately and
        // the descriptor check rejects it.
        fd = openSync(
            resolved.path,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const stat = fstatSync(fd);
        if (!stat.isFile()) {
            return {
                ok: false,
                problem: `${path} is not a regular file`,
            };
        }
        return { ok: true, bytes: readFileSync(fd) };
    } catch (error) {
        return {
            ok: false,
            problem: `${path}: ${error instanceof Error ? error.message : String(error)}`,
        };
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

/**
 * Read one root-relative regular file without following a symlink at the final
 * component.
 * @param root The contained root.
 * @param path The root-relative path.
 * @param options Optional hook run after classification and before the open.
 * @param options.beforeOpen Runs after classification and before the open.
 * @returns The text, or the refusal.
 */
export function readContainedFile(
    root: string,
    path: string,
    options: { beforeOpen?: (realPath: string) => void } = {},
): ContainedText {
    const read = readContainedBytes(root, path, options);
    return read.ok ? { ok: true, text: read.bytes.toString("utf8") } : read;
}

/** A snapshot of one directory's regular files, refused on any unsafe object. */
type WalkResult =
    | {
          ok: true;
          problem: null;
          files: Array<{ path: string; contents: string }>;
      }
    | {
          ok: false;
          problem: string;
          files: Array<{ path: string; contents: string }>;
      };

/** Walk one directory without traversing symlinked directories or special files. */
function fileAt(
    root: string,
    relativePath: string,
    name: string,
    accept: (name: string) => boolean,
):
    | { ok: true; file: { path: string; contents: string } | null }
    | {
          ok: false;
          problem: string;
      } {
    if (!accept(name)) return { ok: true, file: null };
    const text = readContainedFile(root, relativePath);
    return text.ok
        ? { ok: true, file: { path: relativePath, contents: text.text } }
        : { ok: false, problem: text.problem };
}

/** Read one symlink's target, refusing directory traversal and special files. */
function symlinkFile(
    root: string,
    realBase: string,
    path: string,
    name: string,
    accept: (name: string) => boolean,
):
    | { ok: true; file: { path: string; contents: string } | null }
    | {
          ok: false;
          problem: string;
      } {
    const relativePath = relative(realBase, path).split(sep).join("/");
    const resolved = resolveContained(root, relativePath);
    if (!resolved.ok) return { ok: false, problem: resolved.problem };
    const target = lstatSync(resolved.path);
    if (target.isDirectory()) {
        return {
            ok: false,
            problem: `${relativePath} is a symlinked directory; directories are not traversed`,
        };
    }
    if (!target.isFile()) {
        return {
            ok: false,
            problem: `${relativePath} resolves to a special file`,
        };
    }
    return fileAt(root, relativePath, name, accept);
}

function walk(
    root: string,
    realBase: string,
    directory: string,
    accept: (name: string) => boolean,
): WalkResult {
    const files: Array<{ path: string; contents: string }> = [];
    const names = readdirSync(directory, { withFileTypes: true }).sort(
        (left, right) => left.name.localeCompare(right.name),
    );
    for (const entry of names) {
        const walked = walkEntry(root, realBase, directory, entry.name, accept);
        if (!walked.ok) return { ok: false, problem: walked.problem, files };
        files.push(...walked.files);
    }
    return { ok: true, problem: null, files };
}

/** A walk entry result. */
type WalkEntryResult =
    | { ok: true; files: Array<{ path: string; contents: string }> }
    | { ok: false; problem: string };

/** One symlink's contribution to the walk. */
function symlinkEntry(
    root: string,
    realBase: string,
    path: string,
    name: string,
    accept: (name: string) => boolean,
): WalkEntryResult {
    const linked = symlinkFile(root, realBase, path, name, accept);
    if (!linked.ok) return { ok: false, problem: linked.problem };
    return { ok: true, files: linked.file === null ? [] : [linked.file] };
}

/** One directory's contribution to the walk. */
function directoryEntry(
    root: string,
    realBase: string,
    path: string,
    accept: (name: string) => boolean,
): WalkEntryResult {
    const nested = walk(root, realBase, path, accept);
    if (!nested.ok) return { ok: false, problem: nested.problem };
    return { ok: true, files: nested.files };
}

/** One regular file's contribution to the walk. */
function fileEntry(
    root: string,
    realBase: string,
    path: string,
    name: string,
    accept: (name: string) => boolean,
): WalkEntryResult {
    const plain = fileAt(
        root,
        relative(realBase, path).split(sep).join("/"),
        name,
        accept,
    );
    if (!plain.ok) return { ok: false, problem: plain.problem };
    return { ok: true, files: plain.file === null ? [] : [plain.file] };
}

/** One directory entry's contribution to the walk. */
function walkEntry(
    root: string,
    realBase: string,
    directory: string,
    name: string,
    accept: (name: string) => boolean,
): WalkEntryResult {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
        return symlinkEntry(root, realBase, path, name, accept);
    }
    if (stat.isDirectory()) {
        return directoryEntry(root, realBase, path, accept);
    }
    if (!stat.isFile()) {
        return {
            ok: false,
            problem: `${relative(realBase, path)} is not a regular file`,
        };
    }
    return fileEntry(root, realBase, path, name, accept);
}

/**
 * Read every accepted regular file under one contained directory.
 * @param root The contained root (a real directory).
 * @param directory The root-relative directory; "" means the root itself.
 * @param accept A filename predicate, such as a `.md` suffix.
 * @returns The documents keyed by root-relative path, or the refusal.
 */
export function readContainedDocuments(
    root: string,
    directory: string,
    accept: (name: string) => boolean,
): ContainedDocuments {
    const base = realRoot(root);
    if (!base.ok) return base;
    const directoryPath = directory === "" ? root : join(root, directory);
    let realDirectory: string;
    try {
        const stat = lstatSync(directoryPath);
        if (stat.isSymbolicLink()) {
            return {
                ok: false,
                problem: `${directory} is a symlink; a lake root must be a real directory`,
            };
        }
        if (!stat.isDirectory()) {
            return { ok: false, problem: `${directory} is not a directory` };
        }
        realDirectory = realpathSync(directoryPath);
        if (!inside(base.path, realDirectory)) {
            return {
                ok: false,
                problem: `${directory} resolves outside ${root}`,
            };
        }
    } catch (error) {
        return {
            ok: false,
            problem: `${directory}: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
    const walked = walk(root, base.path, realDirectory, accept);
    return walked.ok
        ? { ok: true, documents: walked.files }
        : { ok: false, problem: walked.problem ?? "unsafe evidence object" };
}

/** The kinds one contained entry can be. */
type EntryKind = "missing" | "file" | "directory" | "symlink" | "special";

/** The kind of object at a root-relative path, without opening it. */
export type ContainedEntry =
    | {
          ok: true;
          kind: EntryKind;
      }
    | { ok: false; problem: string };

/** Classify one existing object for the final path component. */
function kindOf(stat: Stats): "file" | "directory" | "special" {
    if (stat.isDirectory()) return "directory";
    return stat.isFile() ? "file" : "special";
}

/**
 * Classify one root-relative path without following a final symlink. A
 * dangling or escaping symlink is a refusal, never "missing": refusing is the
 * only safe interpretation when the object's identity is unknown.
 * @param root The contained root.
 * @param path The root-relative path.
 * @returns The entry kind, or the refusal.
 */
export function containedEntry(root: string, path: string): ContainedEntry {
    if (!isSafeRelativePath(path)) {
        return { ok: false, problem: `${path} is not a safe relative path` };
    }
    const base = realRoot(root);
    if (!base.ok) return base;
    const parts = path.split("/").filter((part) => part !== "");
    const finalPart = parts.pop();
    if (finalPart === undefined) return { ok: true, kind: "directory" };
    let current = base.path;
    for (const part of parts) {
        const step = descendInto(base.path, current, part, path);
        if (!step.ok) return step;
        if ("kind" in step) return { ok: true, kind: step.kind };
        current = step.next;
    }
    return finalEntry(base.path, current, finalPart, path);
}

/** lstat that treats an unreadable entry as absent. */
function statOrNull(path: string): Stats | null {
    try {
        return lstatSync(path);
    } catch {
        return null;
    }
}

/** One non-final component: the next directory, a missing path, or a refusal. */
type DescendStep =
    | { ok: false; problem: string }
    | { ok: true; kind: "missing" }
    | { ok: true; next: string };

/**
 * Descend through one non-final component. A symlink is resolved and must lead
 * to a directory; a missing component classifies the whole path as missing.
 * @param base The contained root.
 * @param current The directory the walk stands in.
 * @param part The next component name.
 * @param path The whole root-relative path, for refusal messages.
 * @returns The next directory, a missing classification, or the refusal.
 */
function descendInto(
    base: string,
    current: string,
    part: string,
    path: string,
): DescendStep {
    const candidate = join(current, part);
    const stat = statOrNull(candidate);
    if (stat === null) return { ok: true, kind: "missing" };
    if (stat.isSymbolicLink()) {
        const linked = linkedTarget(base, candidate, path);
        if (!linked.ok) return linked;
        return lstatSync(linked.real).isDirectory()
            ? { ok: true, next: linked.real }
            : {
                  ok: false,
                  problem: `${path} crosses a symlink to a non-directory`,
              };
    }
    return stat.isDirectory()
        ? { ok: true, next: candidate }
        : { ok: false, problem: `${path} crosses a non-directory` };
}

/**
 * Classify the final component, without following a final symlink.
 * @param base The contained root.
 * @param current The directory the walk stands in.
 * @param part The final component name.
 * @param path The whole root-relative path, for refusal messages.
 * @returns The entry kind, or the refusal.
 */
function finalEntry(
    base: string,
    current: string,
    part: string,
    path: string,
): ContainedEntry {
    const candidate = join(current, part);
    const stat = statOrNull(candidate);
    if (stat === null) return { ok: true, kind: "missing" };
    if (stat.isSymbolicLink()) {
        const linked = linkedTarget(base, candidate, path);
        return linked.ok ? { ok: true, kind: "symlink" } : linked;
    }
    return { ok: true, kind: kindOf(stat) };
}

/** Resolve one symlink and prove its target stays inside the root. */
function linkedTarget(
    base: string,
    candidate: string,
    path: string,
): { ok: true; real: string } | { ok: false; problem: string } {
    let real: string;
    try {
        real = realpathSync(candidate);
    } catch {
        return {
            ok: false,
            problem: `${path} is a dangling or unreadable symlink`,
        };
    }
    return inside(base, real)
        ? { ok: true, real }
        : { ok: false, problem: `${path} resolves outside the root` };
}
