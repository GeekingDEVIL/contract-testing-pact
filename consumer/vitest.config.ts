import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/globalSetup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    reporters: ["default", "junit"],
    outputFile: { junit: "reports/junit.xml" },
    // Each pact test file owns its mock server; run files one at a time so the pact file is written once.
    fileParallelism: false,
  },
});
