/**
 * The docs evaluator: checked recording, judgement classification, packet
 * construction and deterministic trial assessment.
 *
 * The historical recorded-evidence analyser was retired with the legacy replay
 * surface; these modules are the live evaluator surface used by the campaign
 * lifecycle.
 */

export {
    DOCUMENTATION_OUTCOMES,
    PRESERVATION_CASE,
    buildAcPrompt,
    finalistQualifies,
    judgeFailureClass,
    parseAcJudgement,
    rankCandidates,
    sensitivity,
    summariseArm,
    validateAcJudgement,
    type DocumentationOutcome,
    type JudgeFailureClass,
    type PreservationState,
} from "./scoring.ts";
export { assessDocsTrial } from "./assess.ts";
export {
    buildPacket,
    blindingProblems,
    docStateFor,
    type BlindnessIdentity,
} from "./packet.ts";
export {
    classifyAttempt,
    type AttemptOutcome,
    type JudgeAttemptStatus,
} from "./verdict.ts";
