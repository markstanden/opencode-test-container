/**
 * Pure resolution of the property-test seed from injected environment and
 * randomness inputs. The ambient loader is in `property-seed.ts`.
 * @pure Module: environment and random inputs are parameters; no ambient
 * effects, I/O or mutation.
 */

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
