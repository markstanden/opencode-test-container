import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

import {
    consumerDocuments,
    guidanceIndex,
    relativeLinks,
} from "../support/markdown-documents.ts";

describe("consumer-facing Markdown links", () => {
    it("discovers the guidance index through the recursive walk", () => {
        // Act & Assert
        assert.ok(
            consumerDocuments().includes(guidanceIndex),
            "docs/guidance/README.md is missing from the discovered set",
        );
    });

    it("reads relative links from the guidance index", () => {
        // Act & Assert
        assert.ok(
            relativeLinks(readFileSync(guidanceIndex, "utf8")).length >= 5,
            "the guidance index yielded fewer relative links than expected",
        );
    });
});
