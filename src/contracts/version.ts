/**
 * The frozen package and evaluator identity constants and shape.
 *
 * The filesystem-backed identity reads live in `src/evidence/tool-identity.ts`
 * so this foundational contract module stays free of effects.
 */

export { packageRoot } from "./version-pure.ts";

/**
 * The frozen evaluator-semantics version.
 *
 * Bumped to 2 when capture validity became raw-stream-derived and assessments
 * began binding the exact source-evidence bytes. Historical version-1 roots are
 * read-only historical material and are never rewritten.
 */
export const EVALUATOR_VERSION = 2;

/** The package name recorded in every manifest and freeze receipt. */
export const PACKAGE_NAME = "@markstanden/opencode-test-container";

/** The tool identity every manifest and freeze receipt carries. */
export interface ToolIdentity {
    /** The package name. */
    name: string;
    /** The installed package version, or `unknown`. */
    version: string;
    /** The checked evaluator-semantics version. */
    evaluatorVersion: number;
    /** The executing runtime content hash. */
    artifactSha256: string;
}
