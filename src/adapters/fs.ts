/**
 * Filesystem port and its `node:fs` adapter.
 *
 * Thin wiring only: the synchronous reads, writes, metadata probes, links and
 * directory operations OTC's lifecycle modules and core evaluators depend on.
 */
import {
    appendFileSync as nodeAppendFileSync,
    chmodSync as nodeChmodSync,
    closeSync as nodeCloseSync,
    copyFileSync as nodeCopyFileSync,
    existsSync as nodeExistsSync,
    fstatSync as nodeFstatSync,
    linkSync as nodeLinkSync,
    lstatSync as nodeLstatSync,
    mkdirSync as nodeMkdirSync,
    mkdtempSync as nodeMkdtempSync,
    openSync as nodeOpenSync,
    readFileSync as nodeReadFileSync,
    readdirSync as nodeReaddirSync,
    readlinkSync as nodeReadlinkSync,
    realpathSync as nodeRealpathSync,
    renameSync as nodeRenameSync,
    rmSync as nodeRmSync,
    statSync as nodeStatSync,
    symlinkSync as nodeSymlinkSync,
    unlinkSync as nodeUnlinkSync,
    writeFileSync as nodeWriteFileSync,
    type Dirent,
    type Stats,
} from "node:fs";

export { constants } from "node:fs";
export type { Dirent, Stats };

/** Options accepted when writing a UTF-8 file. */
export type WriteOptions =
    | "utf8"
    | {
          /** The encoding used for text data. */
          encoding?: "utf8";
          /** The open flag; `wx` refuses an existing file. */
          flag?: string;
          /** The permission mode for a newly created file. */
          mode?: number;
      };

/** The filesystem capability OTC's reads, plans and evidence writers depend on. */
export interface FileSystem {
    /** Whether a path exists. */
    existsSync(path: string): boolean;
    /** Read a file's exact bytes, from a path or open descriptor. */
    readFileSync(path: string | number): Buffer;
    /** Read a file's UTF-8 text. */
    readFileSync(path: string | number, encoding: "utf8"): string;
    /** Write text to a path or open descriptor. */
    writeFileSync(
        path: string | number,
        data: string,
        options?: WriteOptions,
    ): void;
    /** Append UTF-8 text to a file. */
    appendFileSync(path: string, data: string, encoding: "utf8"): void;
    /** Create a directory. */
    mkdirSync(path: string, options?: { recursive?: boolean }): void;
    /** Create and return a unique temporary directory from a template. */
    mkdtempSync(prefix: string): string;
    /** List directory entry names. */
    readdirSync(path: string): string[];
    /** List directory entries with their file types. */
    readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
    /** Remove a path. */
    rmSync(
        path: string,
        options?: { recursive?: boolean; force?: boolean },
    ): void;
    /** Remove one path. */
    unlinkSync(path: string): void;
    /** Create a hard link. */
    linkSync(existingPath: string, newPath: string): void;
    /** Rename a path. */
    renameSync(oldPath: string, newPath: string): void;
    /** Copy one file's bytes. */
    copyFileSync(src: string, dest: string): void;
    /** Change a path's permission mode. */
    chmodSync(path: string, mode: number): void;
    /** Resolve a path to its canonical absolute form. */
    realpathSync(path: string): string;
    /** Read metadata for a path without following a symbolic link. */
    lstatSync(path: string): Stats;
    /** Read metadata for a path, following symbolic links. */
    statSync(path: string): Stats;
    /** Read metadata for an open descriptor. */
    fstatSync(fd: number): Stats;
    /** Open a path and return its descriptor. */
    openSync(path: string, flags: "wx" | number, mode?: number): number;
    /** Close an open descriptor. */
    closeSync(fd: number): void;
    /** Read a symbolic link's target. */
    readlinkSync(path: string): string;
    /** Create a symbolic link. */
    symlinkSync(target: string, path: string): void;
}

/**
 * Report whether a path exists.
 *
 * @param path Path to test.
 * @returns True when the path exists.
 */
export function existsSync(path: string): boolean {
    return nodeExistsSync(path);
}

/**
 * Read a file's exact bytes.
 *
 * @param path File path or open descriptor.
 * @returns The file's bytes.
 */
export function readFileSync(path: string | number): Buffer;
/**
 * Read a file's UTF-8 text.
 *
 * @param path File path or open descriptor.
 * @param encoding The text encoding.
 * @returns The file's text.
 */
export function readFileSync(path: string | number, encoding: "utf8"): string;
export function readFileSync(
    path: string | number,
    encoding?: "utf8",
): Buffer | string {
    return encoding === undefined
        ? nodeReadFileSync(path)
        : nodeReadFileSync(path, encoding);
}

/**
 * Write text to a path or open descriptor.
 *
 * @param path File path or open descriptor.
 * @param data Text to write.
 * @param options Encoding, flag or mode options.
 */
export function writeFileSync(
    path: string | number,
    data: string,
    options?: WriteOptions,
): void {
    nodeWriteFileSync(path, data, options);
}

/**
 * Append UTF-8 text to a file.
 *
 * @param path File path.
 * @param data Text to append.
 * @param encoding The text encoding.
 */
export function appendFileSync(
    path: string,
    data: string,
    encoding: "utf8",
): void {
    nodeAppendFileSync(path, data, encoding);
}

/**
 * Create a directory.
 *
 * @param path Directory path.
 * @param options Creation options.
 * @param options.recursive Whether missing parent directories are created.
 */
export function mkdirSync(
    path: string,
    options?: { recursive?: boolean },
): void {
    nodeMkdirSync(path, options);
}

/**
 * Create and return a unique temporary directory.
 *
 * @param prefix Template prefix.
 * @returns The created directory path.
 */
export function mkdtempSync(prefix: string): string {
    return nodeMkdtempSync(prefix);
}

/**
 * List directory entry names.
 *
 * @param path Directory path.
 * @returns Entry names.
 */
export function readdirSync(path: string): string[];
/**
 * List directory entries with their file types.
 *
 * @param path Directory path.
 * @param options Directory entry options.
 * @param options.withFileTypes Include file-type predicates.
 * @returns Directory entries.
 */
export function readdirSync(
    path: string,
    options: { withFileTypes: true },
): Dirent[];
/**
 * List directory entries.
 *
 * @param path Directory path.
 * @param options Directory entry options.
 * @param options.withFileTypes Include file-type predicates.
 * @returns Entry names or entries.
 */
export function readdirSync(
    path: string,
    options?: { withFileTypes: true },
): string[] | Dirent[] {
    return options === undefined
        ? nodeReaddirSync(path)
        : nodeReaddirSync(path, options);
}

/**
 * Remove a path.
 *
 * @param path Path to remove.
 * @param options Removal options.
 * @param options.recursive Remove directories recursively.
 * @param options.force Ignore missing paths.
 */
export function rmSync(
    path: string,
    options?: { recursive?: boolean; force?: boolean },
): void {
    nodeRmSync(path, options);
}

/**
 * Remove one path.
 *
 * @param path Path to remove.
 */
export function unlinkSync(path: string): void {
    nodeUnlinkSync(path);
}

/**
 * Create a hard link.
 *
 * @param existingPath Existing path.
 * @param newPath New link path.
 */
export function linkSync(existingPath: string, newPath: string): void {
    nodeLinkSync(existingPath, newPath);
}

/**
 * Rename a path.
 *
 * @param oldPath Current path.
 * @param newPath New path.
 */
export function renameSync(oldPath: string, newPath: string): void {
    nodeRenameSync(oldPath, newPath);
}

/**
 * Copy one file's bytes.
 *
 * @param src Source path.
 * @param dest Destination path.
 */
export function copyFileSync(src: string, dest: string): void {
    nodeCopyFileSync(src, dest);
}

/**
 * Change a path's permission mode.
 *
 * @param path Path to change.
 * @param mode Permission mode.
 */
export function chmodSync(path: string, mode: number): void {
    nodeChmodSync(path, mode);
}

/**
 * Resolve a path to its canonical absolute form.
 *
 * @param path Path to resolve.
 * @returns The canonical path.
 */
export function realpathSync(path: string): string {
    return nodeRealpathSync(path);
}

/**
 * Read metadata for a path without following a symbolic link.
 *
 * @param path Path to inspect.
 * @returns The path metadata.
 */
export function lstatSync(path: string): Stats {
    return nodeLstatSync(path);
}

/**
 * Read metadata for a path, following symbolic links.
 *
 * @param path Path to inspect.
 * @returns The path metadata.
 */
export function statSync(path: string): Stats {
    return nodeStatSync(path);
}

/**
 * Read metadata for an open descriptor.
 *
 * @param fd Open descriptor.
 * @returns The descriptor metadata.
 */
export function fstatSync(fd: number): Stats {
    return nodeFstatSync(fd);
}

/**
 * Open a path and return its descriptor.
 *
 * @param path Path to open.
 * @param flags Open flags.
 * @param mode Permission mode for a created file.
 * @returns The open descriptor.
 */
export function openSync(
    path: string,
    flags: "wx" | number,
    mode?: number,
): number {
    return nodeOpenSync(path, flags, mode);
}

/**
 * Close an open descriptor.
 *
 * @param fd Open descriptor.
 */
export function closeSync(fd: number): void {
    nodeCloseSync(fd);
}

/**
 * Read a symbolic link's target.
 *
 * @param path Symbolic link path.
 * @returns The target path.
 */
export function readlinkSync(path: string): string {
    return nodeReadlinkSync(path);
}

/**
 * Create a symbolic link.
 *
 * @param target Link target.
 * @param path Link path.
 */
export function symlinkSync(target: string, path: string): void {
    nodeSymlinkSync(target, path);
}

/** The `node:fs`-backed FileSystem adapter. */
export const nodeFs = {
    existsSync,
    readFileSync,
    writeFileSync,
    appendFileSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    unlinkSync,
    linkSync,
    renameSync,
    copyFileSync,
    chmodSync,
    realpathSync,
    lstatSync,
    statSync,
    fstatSync,
    openSync,
    closeSync,
    readlinkSync,
    symlinkSync,
} satisfies FileSystem;
