import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
    closeSync as nodeCloseSync,
    fstatSync as nodeFstatSync,
    lstatSync as nodeLstatSync,
    mkdirSync as nodeMkdirSync,
    mkdtempSync as nodeMkdtempSync,
    openSync as nodeOpenSync,
    readFileSync as nodeReadFileSync,
    readlinkSync as nodeReadlinkSync,
    realpathSync as nodeRealpathSync,
    statSync as nodeStatSync,
    symlinkSync as nodeSymlinkSync,
    writeFileSync as nodeWriteFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    appendFileSync,
    chmodSync,
    closeSync,
    copyFileSync,
    existsSync,
    fstatSync,
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "./fs.ts";

/** A fresh scratch directory removed when the test finishes. */
function tempDir(t: TestContext): string {
    const root = nodeMkdtempSync(join(tmpdir(), "otc-adapter-fs-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

test("existsSync reports an existing path", (t) => {
    // Arrange
    const path = join(tempDir(t), "present.txt");
    nodeWriteFileSync(path, "x");

    // Act & Assert
    assert.equal(existsSync(path), true);
});

test("existsSync reports a missing path", (t) => {
    // Arrange
    const path = join(tempDir(t), "missing.txt");

    // Act & Assert
    assert.equal(existsSync(path), false);
});

test("readFileSync returns exact bytes", (t) => {
    // Arrange
    const path = join(tempDir(t), "bytes.bin");
    nodeWriteFileSync(path, Buffer.from([0, 1, 2, 255]));

    // Act
    const bytes = readFileSync(path);

    // Assert
    assert.deepEqual([...bytes], [0, 1, 2, 255]);
});

test("readFileSync decodes UTF-8 text", (t) => {
    // Arrange
    const path = join(tempDir(t), "text.txt");
    nodeWriteFileSync(path, "héllo", "utf8");

    // Act
    const text = readFileSync(path, "utf8");

    // Assert
    assert.equal(text, "héllo");
});

test("writeFileSync writes text with options", (t) => {
    // Arrange
    const path = join(tempDir(t), "written.txt");

    // Act
    writeFileSync(path, "hello", { encoding: "utf8", flag: "wx" });

    // Assert
    assert.equal(nodeReadFileSync(path, "utf8"), "hello");
});

test("writeFileSync writes through an open descriptor", (t) => {
    // Arrange
    const path = join(tempDir(t), "descriptor.txt");
    const fd = openSync(path, "wx", 0o600);
    try {
        // Act
        writeFileSync(fd, "descriptor", "utf8");
    } finally {
        closeSync(fd);
    }

    // Assert
    assert.equal(nodeReadFileSync(path, "utf8"), "descriptor");
});

test("appendFileSync appends after existing content", (t) => {
    // Arrange
    const path = join(tempDir(t), "append.txt");
    nodeWriteFileSync(path, "first");

    // Act
    appendFileSync(path, "second", "utf8");

    // Assert
    assert.equal(nodeReadFileSync(path, "utf8"), "firstsecond");
});

test("mkdirSync creates nested directories recursively", (t) => {
    // Arrange
    const path = join(tempDir(t), "a", "b");

    // Act
    mkdirSync(path, { recursive: true });

    // Assert
    assert.equal(nodeStatSync(path).isDirectory(), true);
});

test("mkdtempSync creates a unique directory under the template prefix", () => {
    // Arrange
    const prefix = join(tmpdir(), "otc-adapter-mkdtemp-");
    let created = "";
    try {
        // Act
        created = mkdtempSync(prefix);

        // Assert
        assert.equal(created.startsWith(prefix), true);
        assert.equal(nodeStatSync(created).isDirectory(), true);
    } finally {
        if (created !== "") rmSync(created, { recursive: true, force: true });
    }
});

test("readdirSync lists directory names", (t) => {
    // Arrange
    const root = tempDir(t);
    nodeWriteFileSync(join(root, "b.txt"), "b");
    nodeWriteFileSync(join(root, "a.txt"), "a");

    // Act
    const names = readdirSync(root);

    // Assert
    assert.deepEqual(names.sort(), ["a.txt", "b.txt"]);
});

test("readdirSync returns entries with file types", (t) => {
    // Arrange
    const root = tempDir(t);
    nodeWriteFileSync(join(root, "file.txt"), "x");
    nodeMkdirSync(join(root, "folder"));

    // Act
    const entries = readdirSync(root, { withFileTypes: true });

    // Assert
    assert.deepEqual(
        entries
            .map((entry) => ({
                name: entry.name,
                isFile: entry.isFile(),
                isDirectory: entry.isDirectory(),
            }))
            .sort((left, right) => (left.name < right.name ? -1 : 1)),
        [
            { name: "file.txt", isFile: true, isDirectory: false },
            { name: "folder", isFile: false, isDirectory: true },
        ],
    );
});

test("rmSync removes a file with force", (t) => {
    // Arrange
    const path = join(tempDir(t), "removed.txt");
    nodeWriteFileSync(path, "x");

    // Act
    rmSync(path, { force: true });

    // Assert
    assert.equal(existsSync(path), false);
});

test("rmSync removes a directory tree recursively", (t) => {
    // Arrange
    const root = tempDir(t);
    const nested = join(root, "nested");
    nodeMkdirSync(nested);
    nodeWriteFileSync(join(nested, "file.txt"), "x");

    // Act
    rmSync(nested, { recursive: true, force: true });

    // Assert
    assert.equal(existsSync(nested), false);
});

test("unlinkSync removes one path", (t) => {
    // Arrange
    const path = join(tempDir(t), "unlink.txt");
    nodeWriteFileSync(path, "x");

    // Act
    unlinkSync(path);

    // Assert
    assert.equal(existsSync(path), false);
});

test("linkSync creates another name for the same file", (t) => {
    // Arrange
    const root = tempDir(t);
    const original = join(root, "original.txt");
    const linked = join(root, "linked.txt");
    nodeWriteFileSync(original, "shared");

    // Act
    linkSync(original, linked);

    // Assert
    assert.equal(nodeReadFileSync(linked, "utf8"), "shared");
});

test("renameSync moves a path", (t) => {
    // Arrange
    const root = tempDir(t);
    const from = join(root, "from.txt");
    const to = join(root, "to.txt");
    nodeWriteFileSync(from, "moved");

    // Act
    renameSync(from, to);

    // Assert
    assert.equal(nodeReadFileSync(to, "utf8"), "moved");
    assert.equal(existsSync(from), false);
});

test("copyFileSync copies file bytes", (t) => {
    // Arrange
    const root = tempDir(t);
    const from = join(root, "from.txt");
    const to = join(root, "to.txt");
    nodeWriteFileSync(from, "copied");

    // Act
    copyFileSync(from, to);

    // Assert
    assert.equal(nodeReadFileSync(to, "utf8"), "copied");
});

test("chmodSync sets the file mode", (t) => {
    // Arrange
    const path = join(tempDir(t), "mode.txt");
    nodeWriteFileSync(path, "x");

    // Act
    chmodSync(path, 0o640);

    // Assert
    assert.equal(nodeStatSync(path).mode & 0o777, 0o640);
});

test("realpathSync resolves a symlink", (t) => {
    // Arrange
    const root = tempDir(t);
    const target = join(root, "target.txt");
    const link = join(root, "link.txt");
    nodeWriteFileSync(target, "x");
    nodeSymlinkSync(target, link);

    // Act
    const real = realpathSync(link);

    // Assert
    assert.equal(real, nodeRealpathSync(target));
});

test("lstatSync reports a symlink without following it", (t) => {
    // Arrange
    const root = tempDir(t);
    const target = join(root, "target.txt");
    const link = join(root, "link.txt");
    nodeWriteFileSync(target, "x");
    nodeSymlinkSync(target, link);

    // Act
    const stats = lstatSync(link);

    // Assert
    assert.equal(stats.isSymbolicLink(), true);
    assert.equal(nodeLstatSync(link).isSymbolicLink(), true);
});

test("statSync reports a regular file", (t) => {
    // Arrange
    const path = join(tempDir(t), "file.txt");
    nodeWriteFileSync(path, "x");

    // Act
    const stats = statSync(path);

    // Assert
    assert.equal(stats.isFile(), true);
});

test("fstatSync reports an open descriptor", (t) => {
    // Arrange
    const path = join(tempDir(t), "fd.txt");
    const fd = openSync(path, "wx", 0o600);

    // Act
    const stats = fstatSync(fd);

    // Assert
    assert.equal(stats.isFile(), true);
    closeSync(fd);
});

test("openSync creates an exclusive descriptor", (t) => {
    // Arrange
    const path = join(tempDir(t), "exclusive.txt");

    // Act
    const fd = openSync(path, "wx", 0o600);

    // Assert
    assert.equal(existsSync(path), true);
    nodeCloseSync(fd);
});

test("closeSync releases an open descriptor", (t) => {
    // Arrange
    const path = join(tempDir(t), "close.txt");
    const fd = nodeOpenSync(path, "wx", 0o600);

    // Act
    closeSync(fd);

    // Assert
    assert.throws(() => nodeFstatSync(fd), /EBADF/);
});

test("readlinkSync returns a symlink target", (t) => {
    // Arrange
    const root = tempDir(t);
    const target = join(root, "target.txt");
    const link = join(root, "link.txt");
    nodeWriteFileSync(target, "x");
    nodeSymlinkSync(target, link);

    // Act
    const read = readlinkSync(link);

    // Assert
    assert.equal(read, target);
    assert.equal(nodeReadlinkSync(link), target);
});

test("symlinkSync creates a link with the given target", (t) => {
    // Arrange
    const root = tempDir(t);
    const target = join(root, "target.txt");
    const link = join(root, "link.txt");
    nodeWriteFileSync(target, "x");

    // Act
    symlinkSync(target, link);

    // Assert
    assert.equal(nodeReadlinkSync(link), target);
});
