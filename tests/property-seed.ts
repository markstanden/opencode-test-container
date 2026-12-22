import fc from "fast-check";

/**
 * The committed CI seed; bump deliberately to re-arm CI with a fresh world.
 */
export const PROPERTY_PIN = 20261222;

/**
 * Resolve this run's seed: an explicit `PROPERTY_SEED` override wins, then
 * the CI pin, then a fresh random seed so local runs keep exploring.
 * @param env The environment map to read.
 * @param random A `[0, 1)` draw.
 * @returns A non-negative integer seed for the run.
 * @throws When `PROPERTY_SEED` is set but is not a non-negative integer.
 */
export function resolveSeed(
    env: Readonly<Record<string, string | undefined>>,
    random: () => number,
): number {
    if (env.PROPERTY_SEED !== undefined) {
        if (!/^\d+$/u.test(env.PROPERTY_SEED)) {
            throw new Error("PROPERTY_SEED must be a non-negative integer");
        }
        return Number(env.PROPERTY_SEED);
    }
    if (env.CI !== undefined || env.TF_BUILD !== undefined) {
        return PROPERTY_PIN;
    }
    return Math.floor(random() * 0x7fffffff);
}

/**
 * This run's seed. Every property asserts with it; a failure is reproducible
 * by rerunning with `PROPERTY_SEED=<seed>`.
 */
export const PROPERTY_SEED = resolveSeed(process.env, Math.random);

console.error(`property seed: ${PROPERTY_SEED}`);

// Backstop: a property that forgets its explicit seed still inherits the
// channel instead of flaking CI on a fresh seed.
fc.configureGlobal({ seed: PROPERTY_SEED });
