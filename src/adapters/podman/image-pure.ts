/** Extract a version from `opencode --version` output. */
export function parseOpencodeVersion(stdout: string): string | null {
    const match =
        /(?:opencode\s+)?v?(\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?)/.exec(
            stdout.trim(),
        );
    return match?.[1] ?? null;
}
