import fc from "fast-check";

import { resolveSeed } from "./support/property-seed-resolve.ts";

/**
 * This run's seed. Every property asserts with it; a failure is reproducible
 * by rerunning with `PROPERTY_SEED=<seed>`.
 */
export const PROPERTY_SEED = resolveSeed(process.env, Math.random);

console.error(`property seed: ${PROPERTY_SEED}`);

// Backstop: a property that forgets its explicit seed still inherits the
// channel instead of flaking CI on a fresh seed.
fc.configureGlobal({ seed: PROPERTY_SEED });
