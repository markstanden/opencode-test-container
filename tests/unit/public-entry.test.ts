import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as publicEntry from "../../src/index.ts";
import * as docsEntry from "../../src/evaluators/docs/index.ts";
import {
    DOCUMENTATION_OUTCOMES,
    buildAcPrompt,
    parseAcJudgement,
} from "../../src/evaluators/docs/scoring.ts";
import { assessDocsTrial } from "../../src/evaluators/docs/assess.ts";
import { runCampaign } from "../../src/campaign/run.ts";
import { parseArgs } from "../../src/cli/otc.ts";

describe("public entry", () => {
    it("re-exports the campaign and CLI surface", () => {
        // Act & Assert
        assert.deepEqual(
            {
                runCampaign: publicEntry.runCampaign,
                parseArgs: publicEntry.parseArgs,
            },
            { runCampaign, parseArgs },
        );
    });

    it("re-exports the docs evaluator surface", () => {
        // Act & Assert
        assert.deepEqual(
            {
                assessDocsTrial: publicEntry.assessDocsTrial,
                buildAcPrompt: publicEntry.buildAcPrompt,
                documentationOutcomes: publicEntry.DOCUMENTATION_OUTCOMES,
            },
            {
                assessDocsTrial,
                buildAcPrompt,
                documentationOutcomes: DOCUMENTATION_OUTCOMES,
            },
        );
    });
});

describe("docs evaluator entry", () => {
    it("re-exports the docs evaluator surface", () => {
        // Act & Assert
        assert.deepEqual(
            {
                assessDocsTrial: docsEntry.assessDocsTrial,
                buildAcPrompt: docsEntry.buildAcPrompt,
                parseAcJudgement: docsEntry.parseAcJudgement,
                documentationOutcomes: docsEntry.DOCUMENTATION_OUTCOMES,
            },
            {
                assessDocsTrial,
                buildAcPrompt,
                parseAcJudgement,
                documentationOutcomes: DOCUMENTATION_OUTCOMES,
            },
        );
    });
});
