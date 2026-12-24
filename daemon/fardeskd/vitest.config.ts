import { defineConfig } from "vitest/config";

// Pragmatic floor: cannot regress far, but the last lines of glue are not chased.
const COVERAGE_FLOOR = 90;

// 4 on a computer that is used for other work too (see maxWorkers below). The gate hands its budget in FARDESK_TEST_WORKERS
// (scripts/gates.sh); on a computer that does nothing else it is higher: most tests wait for real programs and models
// (8 cores, 2026-12-23, all green: 6 workers 310 s, 14 workers 147 s).
const WORKERS = Math.max(1, Number(process.env.FARDESK_TEST_WORKERS) || 4);

export default defineConfig({
  test: {
    // Every delivery (inbox socket, tmux, osascript) must stay inside the run's temp folder: see src/core/sandbox.ts.
    // test/support/globalSetup.ts makes that folder and sets TMPDIR and FARDESK_TEST_SANDBOX to it (#439).
    // Test homes and folders live in the temp dir, which production treats as automation: point the automation
    // roots at a folder no test uses, so the suites see their sessions. src/agents/claude/sessions/automation.test.ts sets its own.
    // FARDESK_LABEL empty: a shell started by an owner's daemon inherits the daemon's label, and the updater would then
    // treat the test daemon as an install that can update itself (update.test.ts failed so on 2026-12-12).
    env: { FARDESK_LABEL: "", FARDESK_AUTOMATION_ROOTS: "/fardesk-test-no-automation-root", CODEX_HOME: "/fardesk-test-no-codex-home", PI_CODING_AGENT_DIR: "/fardesk-test-no-pi-home", PI_CODING_AGENT_SESSION_DIR: "/fardesk-test-no-pi-home" },
    include: ["src/**/*.test.ts"],
    // Takes away the socket files of test tmux servers that are gone, before and after the run (EBADF of 2026-12-02).
    globalSetup: ["test/support/globalSetup.ts"],
    setupFiles: ["test/support/ownTmuxFolder.ts"],
    // Many suites start real claude, tmux and daemons: with one worker per core they starve each other
    // and time out (3 timeouts on 2026-11-16 at 10 workers; every one passed alone).
    maxWorkers: WORKERS,
    // A different real-process test timed out in each full run (sendEscape, /clear, version probe) and
    // each passed alone in about 1 s: process starts slow down under load. One retry; a real bug fails twice.
    // 2026-11-17: the real-claude compact/queued tests timed out in 4 of 7 full runs (private and export alike), twice in a row
    // on the same test, each passing alone in seconds: so two retries. A real bug still fails three times.
    retry: 2,
    // First runs of freshly written test executables are sometimes held by macOS for over 20 s (two timeouts on
    // 2026-11-16 at load 3.4, both passing alone), so real-process tests get 60 s.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      thresholds: {
        lines: COVERAGE_FLOOR,
        branches: COVERAGE_FLOOR,
        functions: COVERAGE_FLOOR,
        statements: COVERAGE_FLOOR,
      },
    },
  },
});
