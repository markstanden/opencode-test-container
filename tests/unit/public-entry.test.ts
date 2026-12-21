import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as publicEntry from "../../src/index.ts";
import * as docsEntry from "../../src/evaluators/docs/index.ts";
import * as canonical from "../../src/contracts/canonical.ts";
import * as version from "../../src/contracts/version.ts";
import * as toolIdentity from "../../src/evidence/tool-identity.ts";
import * as validate from "../../src/contracts/validate.ts";
import * as bundle from "../../src/evidence/bundle.ts";
import * as prepare from "../../src/campaign/prepare.ts";
import * as freeze from "../../src/campaign/freeze.ts";
import * as ledger from "../../src/campaign/ledger.ts";
import * as run from "../../src/campaign/run.ts";
import * as judge from "../../src/campaign/judge.ts";
import * as primary from "../../src/campaign/primary.ts";
import * as assess from "../../src/campaign/assess.ts";
import * as assessments from "../../src/evidence/assessments.ts";
import * as eligibility from "../../src/campaign/eligibility.ts";
import * as close from "../../src/campaign/close.ts";
import * as status from "../../src/campaign/status.ts";
import * as report from "../../src/reporting/report.ts";
import * as events from "../../src/adapters/opencode/events.ts";
import * as container from "../../src/adapters/podman/container.ts";
import * as image from "../../src/adapters/podman/image.ts";
import * as journal from "../../src/evaluators/docs/journal.ts";
import * as skillsAssess from "../../src/evaluators/skills/assess.ts";
import * as cli from "../../src/cli/otc.ts";
import * as docsAssess from "../../src/evaluators/docs/assess.ts";
import * as scoring from "../../src/evaluators/docs/scoring.ts";
import * as packet from "../../src/evaluators/docs/packet.ts";
import * as verdict from "../../src/evaluators/docs/verdict.ts";

const EXPECTED_DOCS = {
    DOCUMENTATION_OUTCOMES: scoring.DOCUMENTATION_OUTCOMES,
    PRESERVATION_CASE: scoring.PRESERVATION_CASE,
    buildAcPrompt: scoring.buildAcPrompt,
    finalistQualifies: scoring.finalistQualifies,
    judgeFailureClass: scoring.judgeFailureClass,
    parseAcJudgement: scoring.parseAcJudgement,
    rankCandidates: scoring.rankCandidates,
    sensitivity: scoring.sensitivity,
    summariseArm: scoring.summariseArm,
    validateAcJudgement: scoring.validateAcJudgement,
    assessDocsTrial: docsAssess.assessDocsTrial,
    buildPacket: packet.buildPacket,
    blindingProblems: packet.blindingProblems,
    docStateFor: packet.docStateFor,
    classifyAttempt: verdict.classifyAttempt,
};

const EXPECTED_PUBLIC = {
    ...EXPECTED_DOCS,
    canonicalJson: canonical.canonicalJson,
    sha256Bytes: canonical.sha256Bytes,
    sha256Of: canonical.sha256Of,
    EVALUATOR_VERSION: version.EVALUATOR_VERSION,
    PACKAGE_NAME: version.PACKAGE_NAME,
    packageVersion: toolIdentity.packageVersion,
    toolIdentity: toolIdentity.toolIdentity,
    ID_PATTERN: validate.ID_PATTERN,
    isId: validate.isId,
    isSafeRelativePath: validate.isSafeRelativePath,
    validateBundle: validate.validateBundle,
    validateCampaign: validate.validateCampaign,
    validateSuite: validate.validateSuite,
    loadCampaignBundle: bundle.loadCampaignBundle,
    DEFAULT_PLUGIN_INCLUDE: prepare.DEFAULT_PLUGIN_INCLUDE,
    loadPreparedManifest: prepare.loadPreparedManifest,
    manifestSha256: prepare.manifestSha256,
    normaliseCampaign: prepare.normaliseCampaign,
    prepareCampaign: prepare.prepareCampaign,
    preparedDifferences: prepare.preparedDifferences,
    deliveryCheck: freeze.deliveryCheck,
    freezeCampaign: freeze.freezeCampaign,
    freezeDifferences: freeze.freezeDifferences,
    freezeIdentity: freeze.freezeIdentity,
    loadFrozen: freeze.loadFrozen,
    appendLedgerEvent: ledger.appendLedgerEvent,
    launchRefusal: ledger.launchRefusal,
    parseLedger: ledger.parseLedger,
    readLedger: ledger.readLedger,
    trialStarts: ledger.trialStarts,
    launchSha256: run.launchSha256,
    planTrial: run.planTrial,
    runCampaign: run.runCampaign,
    trialDirectory: run.trialDirectory,
    judgeCampaign: judge.judgeCampaign,
    buildJudgePacketForSlot: judge.buildJudgePacketForSlot,
    checkedSelection: judge.checkedSelection,
    checkedSelectionForSlot: judge.checkedSelectionForSlot,
    readJudgeAttempts: judge.readJudgeAttempts,
    readSelectedJudgement: judge.readSelectedJudgement,
    selectionPath: judge.selectionPath,
    executePrimaryCheck: primary.executePrimaryCheck,
    primaryCheckPlan: primary.primaryCheckPlan,
    readPrimaryCheck: primary.readPrimaryCheck,
    assessCampaign: assess.assessCampaign,
    assessmentPath: assess.assessmentPath,
    readAssessments: assess.readAssessments,
    checkedAssessments: assessments.checkedAssessments,
    assessmentRecordPath: assessments.assessmentRecordPath,
    judgeStateOf: eligibility.judgeStateOf,
    closeCampaign: close.closeCampaign,
    statusOf: status.statusOf,
    analyseCampaign: report.analyseCampaign,
    reportIdentity: report.reportIdentity,
    reportIntact: report.reportIntact,
    decodeTrail: events.decodeTrail,
    captureProblems: events.captureProblems,
    skillCalls: events.skillCalls,
    containerArgv: container.containerArgv,
    mountProblems: container.mountProblems,
    runContainer: container.runContainer,
    buildImage: image.buildImage,
    containerfileText: image.containerfileText,
    parseOpencodeVersion: image.parseOpencodeVersion,
    resolveImage: image.resolveImage,
    docsVerbOf: docsAssess.docsVerbOf,
    hostDispatchesFromTrail: journal.hostDispatchesFromTrail,
    isServedRecord: journal.isServedRecord,
    journalIdentityFromTrail: journal.journalIdentityFromTrail,
    journalMacValid: journal.journalMacValid,
    verifyOperationsJournal: journal.verifyOperationsJournal,
    assessSkillTrial: skillsAssess.assessSkillTrial,
    main: cli.main,
    parseArgs: cli.parseArgs,
    USAGE: cli.USAGE,
};

describe("public entry", () => {
    it("re-exports the complete runtime surface", () => {
        // Act & Assert
        assert.deepEqual({ ...publicEntry }, EXPECTED_PUBLIC);
    });
});

describe("docs evaluator entry", () => {
    it("re-exports the complete runtime surface", () => {
        // Act & Assert
        assert.deepEqual({ ...docsEntry }, EXPECTED_DOCS);
    });
});
