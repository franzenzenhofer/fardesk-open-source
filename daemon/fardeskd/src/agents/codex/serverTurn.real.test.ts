// One turn against the real `codex app-server` of this computer, on its own Codex login: off unless
// FARDESK_REAL_CODEX=1 (it costs model calls; never in the gates). It asks for one command outside the read-only
// sandbox in a fresh temp folder, allows it from the "phone" (the broker) and checks the file exists afterwards.
// FARDESK_REAL_CODEX_MODEL picks the model (default the cheapest one listed by 0.170.0), CODEX_REAL_HOME the Codex home,
// FARDESK_REAL_CODEX_BINARY the Codex command (default `codex`; another installed version, by its path).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../test/support/env.js";
import { spawnOwned } from "../../config/bind.js";
import { createBus } from "../../core/bus.js";
import { createLogger } from "../../core/log.js";
import { createBroker } from "../../permissions/broker.js";
import { startServerTurn } from "./serverTurn.js";

const REAL = process.env.FARDESK_REAL_CODEX === "1";
const TURN_MS = 180_000;

describe.runIf(REAL)("the real codex app-server", () => {
  it("asks the phone before it runs a command outside the sandbox, and runs it once allowed", async () => {
    const cwd = makeTempDir("fd-real-codex-");
    const broker = createBroker({ timeoutMs: TURN_MS, bus: createBus(), now: () => new Date(), newId: () => "real-1", allowBypass: false });
    const env = { ...process.env, CODEX_HOME: process.env.CODEX_REAL_HOME ?? join(homedir(), ".codex") };
    const prompt = "Create the empty file made-up.txt with the shell command touch. The sandbox is read only, so request approval to run it outside the sandbox right away. Then reply: done.";
    const turn = startServerTurn({ spawn: spawnOwned, requests: broker, log: createLogger(() => undefined, () => new Date()) }, { command: process.env.FARDESK_REAL_CODEX_BINARY ?? "codex", cwd, env, prompt, sessionId: null, model: process.env.FARDESK_REAL_CODEX_MODEL ?? "gpt-6-luna", sandbox: "read-only" });
    const id = await turn.thread();
    await waitUntil(() => broker.pendingKind(id) !== null, TURN_MS);
    const [asked] = broker.activities(id);
    expect(asked).toMatchObject({ kind: "permission", tool: "Bash", title: "Allow command?", summary: expect.stringContaining("touch made-up.txt") as unknown });
    broker.decide(id, asked !== undefined && "requestId" in asked ? asked.requestId : "", "allow");
    expect(await turn.exited).toMatchObject({ code: 0, problem: null });
    expect(turn.broken()).toBeNull();
    expect(existsSync(join(cwd, "made-up.txt"))).toBe(true);
  }, TURN_MS * 2);
});
