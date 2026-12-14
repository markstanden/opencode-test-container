// Isolated comparison arm for the OTC mutation audit: absolute timeout budget
// (timeoutFactor 0) and its own report/incremental/sandbox paths so it is
// never mixed into the estate baseline.
import base from "./stryker.config.mjs";

export default {
    ...base,
    timeoutFactor: 0,
    incremental: false,
    incrementalFile: ".mutation-testing/trial-incremental.json",
    tempDirName: ".mutation-testing/trial-sandbox",
    jsonReporter: { fileName: ".mutation-testing/trial.json" },
};
