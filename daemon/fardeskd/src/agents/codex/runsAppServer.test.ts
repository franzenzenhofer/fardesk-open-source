// Codex chats Fardesk runs through the app-server (`codex.appServer`): the recorded exchanges play the server, the fake
// `codex exec` the old path. The row of such a chat says it can be answered and what it waits for; a path that breaks
// says so in the chat and the chat goes on through `codex exec`.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { spawnOwned } from "../../config/bind.js";
import type { SpawnOwned } from "../../config/bind.js";
import { codexSchema } from "../../config/config.js";
import { createReplay, recording } from "../../../test/support/appServerReplay.js";
import type { Block, ReplayControl } from "../../../test/support/appServerReplay.js";
import { makeTempDir, waitUntil } from "../../../test/support/env.js";
import { createFakeCodex } from "../../../test/support/fakeCodex.js";
import type { FakeCodex } from "../../../test/support/fakeCodex.js";
import { quietStoreDeps } from "../../../test/support/storeDeps.js";
import { codexLine, createCodexHome } from "../../../test/support/codexHome.js";
import type { CodexTestHome } from "../../../test/support/codexHome.js";
import { createBus } from "../../core/bus.js";
import { createLogger } from "../../core/log.js";
import { createBroker } from "../../permissions/broker.js";
import type { Broker } from "../../permissions/broker.js";
import type { AgentHost, SessionSource } from "../types.js";
import { createCodexRuns } from "./runs.js";
import type { CodexRuns } from "./runs.js";
import { createCodexSessionSource } from "./source.js";

const THREAD = "00000001-0000-7000-8000-000000000001";
const OFF = "Approvals from the phone are off for Codex chats on this computer until Fardesk restarts";

type Rig = { runs: CodexRuns; source: SessionSource; broker: Broker; fake: FakeCodex; cwd: string };

const open: CodexRuns[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map(async (runs) => runs.close()));
});

/** The thread the server opens shows up in the Codex home, as the real server writes it there. */
const listsThread = (codex: CodexTestHome, cwd: string): ((control: ReplayControl) => void) => () => {
  codex.addThread({ id: THREAD, rollout: [codexLine.meta(THREAD, cwd, new Date().toISOString())], cwd, updatedAtMs: Date.now() });
};

/** `serverSpawn`: how the app-server process is started; absent: the replay plays it. */
function rig(blocks: (codex: CodexTestHome, cwd: string) => { blocks: Block[]; after: Record<number, (control: ReplayControl) => void> }, serverSpawn?: SpawnOwned): Rig {
  const codex = createCodexHome();
  const cwd = makeTempDir("fd-codex-cwd-");
  const fake = createFakeCodex();
  const script = blocks(codex, cwd);
  const replay = createReplay(script.blocks, script.after);
  const spawn: SpawnOwned = (job) => (job.args[0] === "app-server" ? (serverSpawn ?? replay.spawn)(job) : spawnOwned(job));
  const broker = createBroker({ timeoutMs: 60_000, bus: createBus(), now: () => new Date(), newId: () => `r${String(Date.now())}`, allowBypass: false });
  const homes = [{ path: codex.dir, name: "codex-test" }];
  const holder: { source: SessionSource | null } = { source: null };
  const sessions = { refresh: (): void => { holder.source?.refresh(true); }, find: (id: string) => holder.source?.find(id) } as unknown as AgentHost["sessions"];
  const host = { spawn, log: createLogger(() => undefined, () => new Date()), emit: { activity: (): void => undefined, changed: (): void => undefined }, sessions };
  const runs = createCodexRuns({
    host, settings: codexSchema.parse({ binary: fake.binary, appServer: true }), homes, lookup: () => undefined, appServer: { requests: broker, answerWaitMs: 2000 },
    env: { ...process.env, FAKE_CODEX_LOG: fake.logPath, FAKE_CODEX_TURN_MS: "60" }, graceMs: 150, startWaitMs: 3000, listedWaitMs: 1500,
  });
  open.push(runs);
  const source = createCodexSessionSource(quietStoreDeps("/no/such/home", { codexHomes: homes, pendingKind: (id) => broker.pendingKind(id) }), { owned: runs.view, writable: true, asks: runs.asks, notices: runs.notices });
  if (source === null) throw new Error("the source must exist with a home");
  holder.source = source;
  return { runs, source, broker, fake, cwd };
}

const facts = (source: SessionSource, id: string): ReturnType<SessionSource["find"]> => {
  source.refresh(true);
  return source.find(id);
};

describe("a Codex chat Fardesk runs through the app-server", () => {
  it("waits for the phone while Codex asks, and its row offers approve and answer", async () => {
    const { runs, source, broker, cwd, fake } = rig((codex, folder) => ({ blocks: recording("command").slice(0, 5), after: { 2: listsThread(codex, folder) } }));
    const id = await runs.actions.start({ cwd, prompt: "made-up prompt", worktree: false, model: null });
    expect(id).toBe(THREAD);
    expect(runs.asks(id)).toBe(true);
    await waitUntil(() => broker.pendingKind(id) === "permission");
    expect(facts(source, id)).toMatchObject({ status: "waiting", waitingFor: "permission", canStop: true, owned: true });
    expect(facts(source, id)?.capabilities).toEqual(["list", "read", "live", "name", "message", "interrupt", "end", "approve", "answer"]);
    const asked = broker.activities(id)[0];
    broker.decide(id, asked !== undefined && "requestId" in asked ? asked.requestId : "", "allow");
    await waitUntil(() => runs.view.state(id) === "idle");
    expect(facts(source, id)).toMatchObject({ status: "idle", waitingFor: null });
    expect(facts(source, id)?.capabilities).toEqual(["list", "read", "live", "name", "message", "end", "approve", "answer"]);
    expect(fake.runs()).toEqual([]);
  });

  it("says so in the chat when the path breaks mid-turn, and goes on through codex exec", async () => {
    const broken = (control: ReplayControl): void => { setTimeout(() => { control.emit("{not json"); }, 30); };
    const { runs, source, fake, cwd } = rig((codex, folder) => ({ blocks: recording("command").slice(0, 4), after: { 2: listsThread(codex, folder), 3: broken } }));
    expect(runs.serverOn()).toBe(true);
    const id = await runs.actions.start({ cwd, prompt: "made-up prompt", worktree: false, model: null });
    await waitUntil(() => !runs.asks(id) && runs.view.state(id) === "idle");
    const said = source.activities(id).filter((row) => row.kind === "system").map((row) => ("text" in row ? row.text : ""));
    expect(said).toEqual([expect.stringContaining(OFF)]);
    expect(said[0]).toContain("not its protocol: {not json");
    expect(facts(source, id)?.capabilities).not.toContain("approve");
    await expect(runs.actions.message(id, "next", [])).resolves.toBe("delivered");
    await waitUntil(() => fake.runs().length === 1 && runs.view.state(id) === "idle");
    expect(fake.runs()[0]?.args.slice(0, 2)).toEqual(["exec", "resume"]);
  });

  it("turns the app-server off for every Codex chat after a protocol error, and only that: new chats start through codex exec", async () => {
    const broken = (control: ReplayControl): void => { setTimeout(() => { control.emit("{not json"); }, 30); };
    const { runs, fake, cwd } = rig((codex, folder) => ({ blocks: recording("command").slice(0, 4), after: { 2: listsThread(codex, folder), 3: broken } }));
    const id = await runs.actions.start({ cwd, prompt: "made-up prompt", worktree: false, model: null });
    await waitUntil(() => runs.view.state(id) === "idle");
    expect(runs.serverOn()).toBe(false);
    const other = await runs.actions.start({ cwd, prompt: "another made-up prompt", worktree: false, model: null });
    expect(other).not.toBe(id);
    expect(runs.asks(other)).toBe(false);
    expect(fake.runs()[0]?.args[0]).toBe("exec");
  });

  it("starts through codex exec when the app-server breaks before a chat exists, and says so in that chat", async () => {
    const { runs, source, fake, cwd } = rig(() => ({ blocks: recording("command").slice(0, 1), after: { 0: (control): void => { control.emit("{not json"); } } }));
    const id = await runs.actions.start({ cwd, prompt: "made-up prompt", worktree: false, model: null });
    expect(fake.runs()[0]?.args[0]).toBe("exec");
    expect(runs.asks(id)).toBe(false);
    expect(source.activities(id).some((row) => row.kind === "system" && row.text.includes(OFF))).toBe(true);
  });

  it("refuses a start whose process cannot start with the folder error, and keeps the app-server path on for the other chats", async () => {
    const { runs, fake } = rig(() => ({ blocks: [], after: {} }), spawnOwned);
    const gone = join(makeTempDir("fd-codex-gone-"), "renamed");
    await expect(runs.actions.start({ cwd: gone, prompt: "made-up prompt", worktree: false, model: null })).rejects.toMatchObject({ code: "invalid_request", message: expect.stringContaining(`The folder ${gone} does not exist`) as string });
    expect(runs.serverOn()).toBe(true);
    expect(fake.runs()).toEqual([]);
  });

  it("starts a chat in a worktree through codex exec, which has the worktree flag", async () => {
    const { runs, fake, cwd } = rig(() => ({ blocks: [], after: {} }));
    const id = await runs.actions.start({ cwd, prompt: "made-up prompt", worktree: true, model: null });
    expect(runs.asks(id)).toBe(false);
    expect(fake.runs()[0]?.args).toContain("--worktree");
  });
});
