/**
 * Campaign bundle loading from disk.
 *
 * The pure validation contract lives in `src/contracts/validate-pure.ts`; this
 * reader owns the two filesystem reads and binds the observed bytes to the
 * parsed bundle.
 */
import { readFileSync } from "../adapters/fs.ts";
import { dirname, resolve } from "node:path";
import { sha256Bytes } from "../contracts/canonical.ts";
import type { ObservedCampaignBundle } from "../contracts/types.ts";
import {
    errorText,
    parseCampaignText,
    readCampaignDocument,
    type Parsed,
    validateBundle,
    validateCampaign,
} from "../contracts/validate-pure.ts";

/** Read JSON from a path, preserving parse failure as a problem. */
export function readJson(
    path: string,
): { ok: true; value: unknown } | { ok: false; problem: string } {
    try {
        return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) };
    } catch (error) {
        return {
            ok: false,
            problem: `${path}: ${errorText(error)}`,
        };
    }
}

/**
 * Read and validate a campaign and its suite from disk.
 *
 * Each original document is read exactly once. The returned bundle carries the
 * observed text and raw digests so staging and receipts bind to the same bytes
 * that were parsed, never to a later observation of the path.
 * @param campaignPath The campaign document path.
 * @param readDocument Reads one document's complete bytes; injectable so a test
 * can prove that a changing file cannot mix two source versions.
 * @returns The observed bundle, or actionable problems including unreadable files.
 */
export function loadCampaignBundle(
    campaignPath: string,
    readDocument: (path: string) => Buffer = (path) => readFileSync(path),
): Parsed<ObservedCampaignBundle> {
    const resolvedCampaign = resolve(campaignPath);
    const campaignRead = readCampaignDocument(resolvedCampaign, readDocument);
    if (!campaignRead.ok) return campaignRead;
    const campaignJson = parseCampaignText(
        resolvedCampaign,
        campaignRead.value.text,
    );
    if (!campaignJson.ok) return campaignJson;
    const parsed = validateCampaign(
        campaignJson.value,
        dirname(resolvedCampaign),
    );
    if (!parsed.ok) {
        return { ok: false, problems: parsed.problems };
    }
    const suitePath = resolve(
        dirname(resolvedCampaign),
        parsed.value.suite.path,
    );
    const suiteRead = readCampaignDocument(suitePath, readDocument);
    if (!suiteRead.ok) return suiteRead;
    const suiteJson = parseCampaignText(suitePath, suiteRead.value.text);
    if (!suiteJson.ok) return suiteJson;
    const suiteSha256 = sha256Bytes(suiteRead.value.bytes);
    if (parsed.value.suite.sha256 !== undefined) {
        if (suiteSha256 !== parsed.value.suite.sha256) {
            return {
                ok: false,
                problems: [
                    `suite sha256 mismatch: declared ${parsed.value.suite.sha256}, observed ${suiteSha256}`,
                ],
            };
        }
    }
    const bundle = validateBundle(
        campaignJson.value,
        suiteJson.value,
        resolvedCampaign,
        suitePath,
    );
    return bundle.ok
        ? {
              ok: true,
              value: {
                  ...bundle.value,
                  campaignText: campaignRead.value.text,
                  suiteText: suiteRead.value.text,
                  campaignSha256: sha256Bytes(campaignRead.value.bytes),
                  suiteSha256,
              },
          }
        : bundle;
}
