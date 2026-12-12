import type { SourceIdentity } from "./source-identity.ts";

/**
 * Artifact fields that are present but unsafe to hash.
 * @param identity The observed identity.
 * @returns Field names carrying the "unsafe" marker.
 */
export function unsafeIdentityFields(identity: SourceIdentity): string[] {
    return (Object.keys(identity) as Array<keyof SourceIdentity>).filter(
        (field) => identity[field] === "unsafe",
    );
}
