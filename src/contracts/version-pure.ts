import { dirnameOfPath } from "./paths-pure.ts";

/** The installed package root, two levels above this module. */
export function packageRoot(): string {
    return dirnameOfPath(dirnameOfPath(import.meta.dirname));
}
