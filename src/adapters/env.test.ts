import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir as osTmpdir } from "node:os";
import { all, read, tmpdir } from "./env.ts";

const NAME = "OTC_ADAPTER_ENV_TEST";

// Why use ambient-environment here: the Environment adapter reads the live process environment; the test sets and restores a unique variable.
test("read returns the named environment value", () => {
    // Arrange
    const previous = process.env[NAME];
    process.env[NAME] = "abc";
    try {
        // Act
        const value = read(NAME);

        // Assert
        assert.equal(value, "abc");
    } finally {
        if (previous === undefined) delete process.env[NAME];
        else process.env[NAME] = previous;
    }
});

// Why use ambient-environment here: the Environment adapter reads the live process environment; the test removes and restores a unique variable.
test("read returns undefined for an absent name", () => {
    // Arrange
    const previous = process.env[NAME];
    delete process.env[NAME];
    try {
        // Act
        const value = read(NAME);

        // Assert
        assert.equal(value, undefined);
    } finally {
        if (previous === undefined) delete process.env[NAME];
        else process.env[NAME] = previous;
    }
});

// Why use ambient-environment here: the Environment adapter exposes a snapshot of the live process environment; the test sets and restores a unique variable.
test("all returns the current environment values", () => {
    // Arrange
    const previous = process.env[NAME];
    process.env[NAME] = "snapshot";
    try {
        // Act
        const values = all();

        // Assert
        assert.equal(values[NAME], "snapshot");
    } finally {
        if (previous === undefined) delete process.env[NAME];
        else process.env[NAME] = previous;
    }
});

// Why use ambient-environment here: the Environment adapter exposes the host temp directory; the test pins it to the same os query.
test("tmpdir returns the host temporary directory", () => {
    // Act & Assert
    assert.equal(tmpdir(), osTmpdir());
});
