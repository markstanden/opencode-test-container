// Reads a Stryker JSON report and an lcov report, writes a per-module summary
// table and a survivor/no-coverage ledger. Usage:
//   node mutation-summary.mts <stryker.json> <lcov.info> <out-dir>
//
// Vendored 2026-12-09 from megacortex
// `projects/defined/scripts/mutation-summary.mts`, so a checkout's audit does
// not depend on one machine's lake layout. Keep behaviour in step with that
// source; the copy is pinned by this audit's reproduction evidence.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

interface Mutant {
    id: string;
    mutatorName: string;
    replacement: string;
    status: "Killed" | "Survived" | "Timeout" | "NoCoverage" | string;
    static?: boolean;
    coveredBy?: readonly string[];
    location: { start: { line: number; column: number } };
}

interface Report {
    files: Record<string, { mutants: Mutant[] }>;
    testFiles?: Record<string, { tests?: readonly { id?: string }[] }>;
}

interface FanOut {
    count: number;
    median: number;
    p90: number;
    max: number;
}

function fanOutOf(values: readonly number[]): FanOut | null {
    if (values.length === 0) {
        return null;
    }
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    const median =
        sorted.length % 2 === 0
            ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
            : (sorted[middle] ?? 0);
    const p90Index = Math.max(0, Math.ceil(sorted.length * 0.9) - 1);
    return {
        count: sorted.length,
        median,
        p90: sorted[p90Index] ?? 0,
        max: sorted.at(-1) ?? 0,
    };
}

function notCoveringTests(report: Report): string[] {
    const covered = new Set<string>();
    for (const data of Object.values(report.files)) {
        for (const mutant of data.mutants) {
            for (const id of mutant.coveredBy ?? []) {
                covered.add(id);
            }
        }
    }
    return Object.entries(report.testFiles ?? {})
        .filter(([, data]) => {
            const tests = data.tests ?? [];
            return (
                tests.length > 0 &&
                tests.every(
                    (test) => test.id === undefined || !covered.has(test.id),
                )
            );
        })
        .map(([file]) => file)
        .sort((left, right) => left.localeCompare(right));
}

const [reportPath, lcovPath, outDir] = process.argv.slice(2);
if (
    reportPath === undefined ||
    lcovPath === undefined ||
    outDir === undefined
) {
    console.error(
        "usage: node mutation-summary.mts <stryker.json> <lcov.info> <out-dir>",
    );
    process.exit(2);
}

const report = JSON.parse(readFileSync(reportPath, "utf8")) as Report;

/* Line hits per source file, from lcov. */
const hits = new Map<string, Map<number, number>>();
let current: Map<number, number> | null = null;
for (const line of readFileSync(lcovPath, "utf8").split("\n")) {
    const sf = /^SF:(.+)$/u.exec(line);
    if (sf !== null) {
        current = new Map();
        hits.set(sf[1]!, current);
        continue;
    }
    if (line === "end_of_record") {
        current = null;
        continue;
    }
    const da = /^DA:(\d+),(\d+)/u.exec(line);
    if (da !== null && current !== null) {
        const n = Number(da[1]);
        current.set(n, Math.max(current.get(n) ?? 0, Number(da[2])));
    }
}

interface Row {
    file: string;
    mutants: number;
    killed: number;
    survived: number;
    timeout: number;
    noCoverage: number;
    survivorLines: number;
    coveredSurvivorLines: number;
    score: string;
    coveredScore: string;
}

const rows: Row[] = [];
const survivorRows: string[] = ["file,line,column,status,mutator,replacement"];
const mutantTotals: Record<string, number> = {};
const survivorsByMutator: Record<string, number> = {};
const timeoutCoveredBy: number[] = [];

for (const [file, data] of Object.entries(report.files)) {
    for (const mutant of data.mutants) {
        if (mutant.status === "Timeout") {
            timeoutCoveredBy.push(mutant.coveredBy?.length ?? 0);
        }
    }
    const count = (status: string) =>
        data.mutants.filter((m) => m.status === status).length;
    const killed = count("Killed");
    const timeout = count("Timeout");
    const survived = count("Survived");
    const noCoverage = count("NoCoverage");
    const total = data.mutants.length;
    const survivorLines = new Set(
        data.mutants
            .filter((m) => m.status === "Survived")
            .map((m) => m.location.start.line),
    );
    const fileHits = hits.get(file) ?? new Map<number, number>();
    const coveredSurvivorLines = [...survivorLines].filter(
        (line) => (fileHits.get(line) ?? 0) > 0,
    ).length;
    const score = total === 0 ? 1 : (killed + timeout) / total;
    const coveredTotal = killed + timeout + survived;
    const coveredScore =
        coveredTotal === 0 ? 1 : (killed + timeout) / coveredTotal;

    for (const m of data.mutants) {
        mutantTotals[m.status] = (mutantTotals[m.status] ?? 0) + 1;
        if (m.status === "Survived") {
            survivorsByMutator[m.mutatorName] =
                (survivorsByMutator[m.mutatorName] ?? 0) + 1;
        }
        if (m.status === "Survived" || m.status === "NoCoverage") {
            const replacement = m.replacement
                .replace(/"/gu, '""')
                .replace(/\r?\n/gu, "\\n");
            survivorRows.push(
                `${file},${m.location.start.line},${m.location.start.column},${m.status},${m.mutatorName},"${replacement}"`,
            );
        }
    }

    rows.push({
        file,
        mutants: total,
        killed,
        survived,
        timeout,
        noCoverage,
        survivorLines: survivorLines.size,
        coveredSurvivorLines,
        score: (score * 100).toFixed(2),
        coveredScore: (coveredScore * 100).toFixed(2),
    });
}

rows.sort((a, b) => b.survived - a.survived || a.file.localeCompare(b.file));
const sum = (key: keyof Row) =>
    rows.reduce((acc, row) => acc + Number(row[key]), 0);
const total = sum("mutants");
const killed = sum("killed");
const survived = sum("survived");
const timeout = sum("timeout");
const noCoverage = sum("noCoverage");

const lines: string[] = [];
lines.push(
    "| Module | Mutants | Killed | Survived | Timeout | No cov | Score | Covered | Survivor lines | Covered survivor lines |",
);
lines.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
);
for (const row of rows) {
    lines.push(
        `| \`${row.file}\` | ${row.mutants} | ${row.killed} | ${row.survived} | ${row.timeout} | ${row.noCoverage} | ${row.score}% | ${row.coveredScore}% | ${row.survivorLines} | ${row.coveredSurvivorLines} |`,
    );
}
lines.push(
    `| **All** | **${total}** | **${killed}** | **${survived}** | **${timeout}** | **${noCoverage}** | **${(((killed + timeout) / total) * 100).toFixed(2)}%** | **${(((killed + timeout) / (killed + timeout + survived)) * 100).toFixed(2)}%** | — | — |`,
);
const timeoutFanOut = fanOutOf(timeoutCoveredBy);
const notCovering = notCoveringTests(report);
if (timeoutFanOut !== null) {
    lines.push(
        "",
        `Timeout coveredBy fan-out: median **${timeoutFanOut.median}**, p90 **${timeoutFanOut.p90}**, max ${timeoutFanOut.max} (n=${timeoutFanOut.count}).`,
    );
}
if (notCovering.length > 0) {
    const files = notCovering.map((file) => `\`${file}\``).join(", ");
    lines.push(
        `Tests covering no mutants (NotCovering): **${notCovering.length}** — ${files}.`,
    );
}

const mutators = Object.entries(survivorsByMutator).sort((a, b) => b[1] - a[1]);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "module-summary.md"), lines.join("\n") + "\n");
writeFileSync(join(outDir, "survivors.csv"), survivorRows.join("\n") + "\n");

console.log(
    `total=${total} killed=${killed} survived=${survived} timeout=${timeout} noCoverage=${noCoverage}`,
);
if (timeoutFanOut !== null) {
    console.log(
        `timeoutFanOut=median=${timeoutFanOut.median} p90=${timeoutFanOut.p90} max=${timeoutFanOut.max} n=${timeoutFanOut.count}`,
    );
}
if (notCovering.length > 0) {
    console.log(`notCoveringTests=${notCovering.join(",")}`);
}
console.log(`statuses: ${JSON.stringify(mutantTotals)}`);
console.log(`top modules by survivors:`);
for (const row of rows.slice(0, 12)) {
    console.log(
        `  ${row.survived.toString().padStart(4)} ${row.score.padStart(6)}% ${row.file}`,
    );
}
console.log(
    `survivors by mutator: ${mutators.map(([k, v]) => `${k}:${v}`).join(" ")}`,
);
