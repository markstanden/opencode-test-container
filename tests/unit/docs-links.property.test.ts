import assert from "node:assert/strict";
import { it } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import fc from "fast-check";

import { PROPERTY_SEED } from "../property-seed.ts";
import {
    consumerDocuments,
    guidanceIndex,
    relativeLinks,
    repoRoot,
} from "../support/markdown-documents.ts";

const documents = consumerDocuments();

/**
 * The documented consumer-document domain: every Markdown document a
 * consumer can reach from the package or repository root.
 */
const consumerDocumentArbitrary = fc.constantFrom(...documents);

/**
 * Whether a relative link resolves from the document's directory.
 */
function hasResolvedLink(document: string, link: string): boolean {
    return existsSync(resolve(dirname(document), link));
}

/** Unresolved relative links for one document. */
function unresolvedRelativeLinks(
    document: string,
    links: readonly string[],
): string[] {
    return links.filter((link) => !hasResolvedLink(document, link));
}

/**
 * Whether every relative link in the document resolves.
 */
function hasResolvedRelativeLinks(
    document: string,
    links: readonly string[],
): boolean {
    return unresolvedRelativeLinks(document, links).length === 0;
}

/**
 * The documented link law: every consumer-facing Markdown document resolves
 * every relative link it declares.
 */
it("consumerDocuments_ForAnyDocument_ResolvesEveryRelativeLink", () => {
    // Act & Assert
    fc.assert(
        fc.property(consumerDocumentArbitrary, (document) => {
            const links = relativeLinks(readFileSync(document, "utf8"));
            return hasResolvedRelativeLinks(document, links);
        }),
        { seed: PROPERTY_SEED },
    );
});

it("every discovered consumer document resolves its relative links", () => {
    // Act
    const unresolved = documents.flatMap((document) => {
        const links = relativeLinks(readFileSync(document, "utf8"));
        return unresolvedRelativeLinks(document, links).map(
            (link) => `${document} -> ${link}`,
        );
    });

    // Assert
    assert.deepEqual(unresolved, []);
});

it("consumerDocumentArbitrary reaches every consumer document", () => {
    // Act
    const samples = fc.sample(consumerDocumentArbitrary, {
        seed: PROPERTY_SEED,
        numRuns: documents.length * 20,
    });

    // Assert
    assert.deepEqual(
        [...new Set(samples)].sort(),
        [...documents].sort(),
        "every discovered document is reached",
    );
    assert.equal(
        samples.includes(guidanceIndex),
        true,
        "the guidance index is reached",
    );
    assert.equal(
        samples.includes(join(repoRoot, "README.md")),
        true,
        "the root README is reached",
    );
});

/** One row of a canary matrix. */
interface MutationCase {
    readonly because: string;
    readonly expected: boolean;
    readonly judge: () => boolean;
}

const MUTATIONS: MutationCase[] = [
    {
        because: "control: a link to the repository README resolves",
        expected: true,
        judge: () =>
            hasResolvedRelativeLinks(guidanceIndex, ["../../README.md"]),
    },
    {
        because:
            "an unresolved relative link must be rejected by the resolution clause",
        expected: false,
        judge: () =>
            hasResolvedRelativeLinks(guidanceIndex, ["missing-target.md"]),
    },
];

it("consumerDocuments_WhenTheImplementationIsMutated_IsFalsified", () => {
    // Act
    const failed = MUTATIONS.filter(
        ({ expected, judge }) => judge() !== expected,
    ).map(({ because }) => because);

    // Assert
    assert.deepEqual(failed, []);
});
