import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    basenameOfPath,
    dirnameOfPath,
    isAbsolutePath,
    joinPath,
    relativePath,
    resolvePath,
} from "../../src/contracts/paths-pure.ts";

describe("pure path calculations", () => {
    // Why use assertion-in-loop here: one table of independent path shapes is asserted per row by the test name.
    // Why not use property here: the rows are the three absolute-path classes, not a sweep.
    for (const [path, expected] of [
        ["/a/b", true],
        ["a/b", false],
        ["", false],
    ] as const) {
        it(`classifies ${JSON.stringify(path)} as absolute=${String(expected)}`, () => {
            // Act
            const result = isAbsolutePath(path);

            // Assert
            assert.equal(result, expected);
        });
    }

    // Why not use property here: each row pins a distinct join normalisation shape.
    for (const [parts, expected] of [
        [["/campaign", "evidence"], "/campaign/evidence"],
        [["/campaign/", "", "evidence"], "/campaign/evidence"],
        [["/campaign", ".", "evidence"], "/campaign/evidence"],
        [["/campaign", "..", "evidence"], "/evidence"],
        [["a", ".", "b"], "a/b"],
        [["..", "a"], "../a"],
        [["..", ".."], "../.."],
        [[".", ""], "."],
    ] as const) {
        it(`joins ${JSON.stringify(parts)} to ${expected}`, () => {
            // Act
            const result = joinPath(...parts);

            // Assert
            assert.equal(result, expected);
        });
    }

    // Why not use property here: each row pins a distinct resolve base/absolute combination.
    for (const [base, path, expected] of [
        ["/root", "child", "/root/child"],
        ["/root", "/absolute", "/absolute"],
        ["/root", "../other", "/other"],
        ["", "child", "child"],
        ["/root", ".", "/root"],
    ] as const) {
        it(`resolves ${path} against ${JSON.stringify(base)} to ${expected}`, () => {
            // Act
            const result = resolvePath(base, path);

            // Assert
            assert.equal(result, expected);
        });
    }

    // Why not use property here: each row pins a separate dirname boundary.
    for (const [path, expected] of [
        ["/a/b/c", "/a/b"],
        ["/a/b/", "/a"],
        ["/a", "/"],
        ["name", "."],
        ["/", "/"],
        ["", "."],
    ] as const) {
        it(`takes the directory of ${JSON.stringify(path)} as ${expected}`, () => {
            // Act
            const result = dirnameOfPath(path);

            // Assert
            assert.equal(result, expected);
        });
    }

    // Why not use property here: each row pins a separate basename boundary.
    for (const [path, expected] of [
        ["/a/b/c.txt", "c.txt"],
        ["/a/b/", "b"],
        ["name", "name"],
        ["/", ""],
    ] as const) {
        it(`takes the basename of ${JSON.stringify(path)} as ${JSON.stringify(expected)}`, () => {
            // Act
            const result = basenameOfPath(path);

            // Assert
            assert.equal(result, expected);
        });
    }

    // Why not use property here: each row pins a distinct relative-path topology.
    for (const [from, to, expected] of [
        ["/a/b", "/a/b/c", "c"],
        ["/a/b/c", "/a/b", ".."],
        ["/a/b", "/a/x", "../x"],
        ["/a", "/b", "../b"],
        ["a", "a/b", "b"],
        ["a", "/b", "/b"],
    ] as const) {
        it(`relates ${from} to ${to} as ${JSON.stringify(expected)}`, () => {
            // Act
            const result = relativePath(from, to);

            // Assert
            assert.equal(result, expected);
        });
    }
});
