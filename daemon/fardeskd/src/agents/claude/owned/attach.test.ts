import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import { fixturePath, makeTempDir, sleep, waitUntil } from "../../../../test/support/env.js";
import { neverStartingDeps } from "../../../../test/support/ownedDeps.js";
import { createOwnedRunner } from "./runner.js";

const FAKE_CLAUDE = fixturePath("..", "support", "fakeClaude.sh");
const home = createClaudeHome();

afterAll(() => { home.dispose(); });
afterEach(() => { delete process.env.FAKE_CLAUDE_LOG; });

describe("two calls that resume the same chat at once (M10)", () => {
  it("start one claude and give both callers the same id", async () => {
    const dir = makeTempDir("fd-attach-");
    const log = join(dir, "started.log");
    process.env.FAKE_CLAUDE_LOG = log;
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    const runner = createOwnedRunner(neverStartingDeps(dir, { claudeBinary: FAKE_CLAUDE, claudeHomes: [{ path: home.dir, name: "a" }], findHome: () => home.dir }));
    const [first, second, third] = await Promise.all([runner.resume(sessionId), runner.resume(sessionId), runner.takeover(sessionId)]);
    expect([first, second, third]).toEqual([sessionId, sessionId, sessionId]);
    expect(runner.isOwned(sessionId)).toBe(true);
    await waitUntil(() => existsSync(log), 10_000);
    await sleep(500);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([home.dir]);
    await runner.close();
  });
});
