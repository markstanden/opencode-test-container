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
 * The documented consumer-document domain: a full permutation of every
 * Markdown document a consumer can reach from the package or repo root.
 */
const consumerDocumentSetArbitrary = fc.shuffledSubarray(documents, {
    minLength: documents.length,
    maxLength: documents.length,
});

/**
 * Whether a relative link resolves from the document's directory.
 */
function hasResolvedLink(document: string, link: string): boolean {
    return existsSync(resolve(dirname(document), link));
}

/**
 * The documented link law: every consumer-facing Markdown document resolves
 * every relative link it declares.
 */
it("consumerDocuments_ForEveryDocument_ResolvesEveryRelativeLink", () => {
    // Act & Assert
    fc.assert(
        fc.property(consumerDocumentSetArbitrary, (documentSet) => {
            return documentSet.every((document) =>
                relativeLinks(readFileSync(document, "utf8")).every((link) =>
                    hasResolvedLink(document, link),
                ),
            );
        }),
        { seed: PROPERTY_SEED },
    );
});

it("consumerDocumentSetArbitrary reaches every consumer document", () => {
    // Act
    const samples = fc.sample(consumerDocumentSetArbitrary, {
        seed: PROPERTY_SEED,
        numRuns: 100,
    });

    // Assert
    assert.equal(
        samples.every(
            (documentSet) =>
                documentSet.length === documents.length &&
                documentSet.includes(guidanceIndex) &&
                documentSet.includes(join(repoRoot, "README.md")),
        ),
        true,
        "every document set carries the whole discovered inventory",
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
        judge: () => hasResolvedLink(guidanceIndex, "../../README.md"),
    },
    {
        because:
            "an unresolved relative link must be rejected by the resolution clause",
        expected: false,
        judge: () => hasResolvedLink(guidanceIndex, "missing-target.md"),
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
