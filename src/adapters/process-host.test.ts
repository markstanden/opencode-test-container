import test from "node:test";
import assert from "node:assert/strict";
import {
    argv,
    cwd,
    gid,
    offSignal,
    onSignal,
    pid,
    setExitCode,
    uid,
} from "./process-host.ts";

// Why use ambient-environment here: the Process adapter exposes the running process id; the test pins it to the same process query.
test("pid returns the running process id", () => {
    // Act & Assert
    assert.equal(pid(), process.pid);
});

// Why use ambient-environment here: the Process adapter exposes the running working directory; the test pins it to the same process query.
test("cwd returns the running working directory", () => {
    // Act & Assert
    assert.equal(cwd(), process.cwd());
});

// Why use ambient-environment here: the Process adapter exposes the live argument vector; the test pins it to the same process query.
test("argv returns the process argument vector", () => {
    // Act
    const observed = argv();

    // Assert
    assert.deepEqual([...observed], process.argv);
});

// Why use ambient-environment here: the Process adapter exposes the running user id; the test pins it to the same process query.
test("uid returns the running user id", () => {
    // Act & Assert
    assert.equal(uid(), process.getuid?.());
});

// Why use ambient-environment here: the Process adapter's user id has a 1000 fallback; the test temporarily removes the process query to pin it.
test("uid falls back to 1000 when the process has no user id", () => {
    // Arrange
    const descriptor = Object.getOwnPropertyDescriptor(process, "getuid");
    Object.defineProperty(process, "getuid", { value: undefined });
    try {
        // Act
        const value = uid();

        // Assert
        assert.equal(value, 1000);
    } finally {
        if (descriptor === undefined) delete process.getuid;
        else Object.defineProperty(process, "getuid", descriptor);
    }
});

// Why use ambient-environment here: the Process adapter exposes the running group id; the test pins it to the same process query.
test("gid returns the running group id", () => {
    // Act & Assert
    assert.equal(gid(), process.getgid?.());
});

// Why use ambient-environment here: the Process adapter's group id has a 1000 fallback; the test temporarily removes the process query to pin it.
test("gid falls back to 1000 when the process has no group id", () => {
    // Arrange
    const descriptor = Object.getOwnPropertyDescriptor(process, "getgid");
    Object.defineProperty(process, "getgid", { value: undefined });
    try {
        // Act
        const value = gid();

        // Assert
        assert.equal(value, 1000);
    } finally {
        if (descriptor === undefined) delete process.getgid;
        else Object.defineProperty(process, "getgid", descriptor);
    }
});

// Why use ambient-environment here: the Process adapter owns signal registration; the test observes the live process listener set and removes its own listener.
test("onSignal registers a listener", () => {
    // Arrange
    const listener = (): void => undefined;
    const before = process.listenerCount("SIGINT");

    // Act
    onSignal("SIGINT", listener);

    // Assert
    assert.equal(process.listenerCount("SIGINT"), before + 1);
    process.removeListener("SIGINT", listener);
});

// Why use ambient-environment here: the Process adapter owns signal registration; the test removes the listener it registered on the live process.
test("offSignal removes a registered listener", () => {
    // Arrange
    const listener = (): void => undefined;
    process.once("SIGINT", listener);
    const before = process.listenerCount("SIGINT");

    // Act
    offSignal("SIGINT", listener);

    // Assert
    assert.equal(process.listenerCount("SIGINT"), before - 1);
});

// Why use ambient-environment here: the Process adapter owns the exit code; the test saves and restores the live process exit code.
test("setExitCode assigns the process exit code", () => {
    // Arrange
    const original = process.exitCode;
    try {
        // Act
        setExitCode(7);

        // Assert
        assert.equal(process.exitCode, 7);
    } finally {
        process.exitCode = original;
    }
});
