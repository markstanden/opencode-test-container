import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    rmdirSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
    changedInventoryPaths,
    inventory,
    inventoryDifferences,
    inventoryEntryDifferences,
    stageTree,
} from "../../src/campaign/inventory.ts";

/** A temporary tree. */
function tree(): string {
    return mkdtempSync(join(tmpdir(), "otc-inventory-"));
}

/** Inventory a tree, asserting success. */
function entries(root: string) {
    const observed = inventory(root);
    assert.equal(observed.ok, true, observed.ok ? "" : observed.problem);
    return observed.ok ? observed.entries : [];
}

describe("inventory identity", () => {
    it("detects a link retargeted to identical bytes", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "a.md"), "same\n");
            writeFileSync(join(root, "b.md"), "same\n");
            symlinkSync("a.md", join(root, "link.md"));
            const before = entries(root);
            rmSync(join(root, "link.md"));
            symlinkSync("b.md", join(root, "link.md"));

            // Act
            const differences = inventoryDifferences(root, before);

            // Assert
            assert.deepEqual(differences, [
                "retargeted link link.md (a.md -> b.md)",
            ]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("detects file-to-link and link-to-file changes", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "doc.md"), "same\n");
            writeFileSync(join(root, "target.md"), "same\n");
            const fileEntry = entries(root).find(
                (entry) => entry.path === "doc.md",
            );
            assert.notEqual(fileEntry, undefined);
            rmSync(join(root, "doc.md"));
            symlinkSync("target.md", join(root, "doc.md"));
            const linkEntry = entries(root)[0];
            assert.notEqual(linkEntry, undefined);

            // Act
            const [forward, backward] = [
                inventoryEntryDifferences("doc.md", fileEntry!, linkEntry!),
                inventoryEntryDifferences("doc.md", linkEntry!, fileEntry!),
            ];

            // Assert
            assert.match(forward.join("; "), /changed kind/);
            assert.match(backward.join("; "), /changed kind/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("reports added, removed and retargeted links through the shared comparator", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "a.md"), "a\n");
            writeFileSync(join(root, "b.md"), "a\n");
            symlinkSync("a.md", join(root, "link.md"));
            const before = entries(root);
            rmSync(join(root, "link.md"));
            symlinkSync("b.md", join(root, "link.md"));
            writeFileSync(join(root, "new.md"), "new\n");

            // Act
            const changed = changedInventoryPaths(before, entries(root));

            // Assert
            assert.deepEqual(changed, ["link.md", "new.md"]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses an escaping symlink and a broken symlink", () => {
        // Arrange
        const root = tree();
        const external = tree();
        try {
            writeFileSync(join(external, "secret.md"), "secret\n");
            symlinkSync(join(external, "secret.md"), join(root, "out.md"));
            symlinkSync("missing.md", join(root, "broken.md"));

            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(observed.ok ? "" : observed.problem, /symlink/);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: spawnSync only creates the FIFO fixture with
    // the host mkfifo; the subject is inventory refusing it without blocking.
    it("refuses a symlink to a FIFO without blocking", () => {
        // Arrange
        const root = tree();
        try {
            assert.equal(spawnSync("mkfifo", [join(root, "z-pipe")]).status, 0);
            symlinkSync("z-pipe", join(root, "a-link"));

            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /non-regular file/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a symlink to a directory as a controlled problem", () => {
        // Arrange
        const root = tree();
        try {
            mkdirSync(join(root, "z-dir"));
            symlinkSync("z-dir", join(root, "a-link"));

            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /non-regular file/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses a symlinked directory rather than walking it", () => {
        // Arrange
        const root = tree();
        const external = tree();
        try {
            writeFileSync(join(external, "secret.md"), "secret\n");
            symlinkSync(external, join(root, "docs"));

            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(external, { recursive: true, force: true });
        }
    });

    // Why use process-spawn here: spawnSync only creates the FIFO fixture with
    // the host mkfifo; the subject is inventory's controlled refusal.
    it("refuses a FIFO with a controlled problem", () => {
        // Arrange
        const root = tree();
        try {
            assert.equal(spawnSync("mkfifo", [join(root, "pipe")]).status, 0);

            // Act
            const observed = inventory(root);

            // Assert
            assert.equal(observed.ok, false);
            assert.match(
                observed.ok ? "" : observed.problem,
                /not a regular file/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("leaves ordinary unchanged files and contained links unchanged", () => {
        // Arrange
        const root = tree();
        try {
            mkdirSync(join(root, "docs"));
            writeFileSync(join(root, "docs", "a.md"), "a\n");
            symlinkSync("a.md", join(root, "docs", "alias.md"));
            const before = entries(root);

            // Act
            const differences = inventoryDifferences(root, before);

            // Assert
            assert.deepEqual(differences, []);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("versioned inventory identity", () => {
    it("records execute bits and empty directories in version 2 only", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "run.sh"), "#!/bin/sh\nexit 0\n", {
                mode: 0o755,
            });
            writeFileSync(join(root, "read.md"), "text\n", { mode: 0o644 });
            mkdirSync(join(root, "empty"));

            const historical = inventory(root);

            // Act
            const current = inventory(root, { version: 2 });

            // Assert
            assert.equal(current.ok, true, current.ok ? "" : current.problem);
            const script = current.ok
                ? current.entries.find((entry) => entry.path === "run.sh")
                : undefined;
            const read = current.ok
                ? current.entries.find((entry) => entry.path === "read.md")
                : undefined;
            assert.equal(script?.executable, true);
            assert.equal(read?.executable, false);
            assert.deepEqual(
                current.ok
                    ? current.entries.find((entry) => entry.path === "empty")
                    : undefined,
                { path: "empty", sha256: "", kind: "directory" },
            );
            assert.deepEqual(
                historical.ok
                    ? historical.entries.map((entry) => entry.path)
                    : [],
                ["read.md", "run.sh"],
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("detects a removed execute bit and a lost empty directory", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "run.sh"), "#!/bin/sh\n", {
                mode: 0o755,
            });
            mkdirSync(join(root, "cache"));
            const before = entriesV2(root);
            chmodSync(join(root, "run.sh"), 0o644);
            rmdirSync(join(root, "cache"));

            // Act
            const differences = inventoryDifferences(root, before, {
                version: 2,
            });

            // Assert
            assert.deepEqual(differences.sort(), [
                "changed executable bit run.sh (on -> off)",
                "missing cache",
            ]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("keeps historical version 1 comparisons to content only", () => {
        // Arrange
        const root = tree();
        try {
            writeFileSync(join(root, "run.sh"), "#!/bin/sh\n", {
                mode: 0o644,
            });
            const historical = entries(root);
            chmodSync(join(root, "run.sh"), 0o755);
            mkdirSync(join(root, "empty"));

            // Act
            const differences = inventoryDifferences(root, historical);

            // Assert
            assert.deepEqual(differences, []);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("preserves the executable bit when staging a tree", () => {
        // Arrange
        const source = tree();
        const destination = join(tree(), "staged");
        try {
            writeFileSync(join(source, "run.sh"), "#!/bin/sh\n", {
                mode: 0o755,
            });
            mkdirSync(join(source, "empty"));

            // Act
            const staged = stageTree(source, destination);

            // Assert
            assert.equal(staged.ok, true, staged.ok ? "" : staged.problem);
            assert.equal(
                statSync(join(destination, "run.sh")).mode & 0o111,
                0o111,
            );
            assert.equal(
                statSync(join(destination, "empty")).isDirectory(),
                true,
            );
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });

    it("refuses a duplicate include instead of copying it twice", () => {
        // Arrange
        const source = tree();
        const destination = join(tree(), "staged");
        writeFileSync(join(source, "a.txt"), "a", "utf8");

        try {
            // Act
            const staged = stageTree(source, destination, ["a.txt", "a.txt"]);

            // Assert
            assert.equal(staged.ok, false);
            if (!staged.ok) {
                assert.match(staged.problem, /duplicate include a\.txt/);
            }
        } finally {
            rmSync(source, { recursive: true, force: true });
            rmSync(dirname(destination), { recursive: true, force: true });
        }
    });
});

/** Inventory a tree as version 2, asserting success. */
function entriesV2(root: string) {
    const observed = inventory(root, { version: 2 });
    assert.equal(observed.ok, true, observed.ok ? "" : observed.problem);
    return observed.ok ? observed.entries : [];
}
