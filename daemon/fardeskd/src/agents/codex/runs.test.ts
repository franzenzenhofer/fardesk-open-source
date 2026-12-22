// The Codex chats Fardesk runs, against a fake `codex exec` that does one turn per process and writes a real Codex home:
// the thread index, the rollout file and the writer lock.
import { renameSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../../test/support/codexHome.js";
import type { CodexTestHome } from "../../../test/support/codexHome.js";
import { makeTempDir, waitUntil } from "../../../test/support/env.js";
import { createFakeCodex } from "../../../test/support/fakeCodex.js";
import type { FakeCodex } from "../../../test/support/fakeCodex.js";
import { quietStoreDeps } from "../../../test/support/storeDeps.js";
import { spawnOwned } from "../../config/bind.js";
import { programMissing } from "../../config/workFolder.js";
import { codexSchema } from "../../config/config.js";
import type { NewSessionRequest } from "../../contract/schema.js";
import { FardeskError } from "../../core/errors.js";
import { createLogger } from "../../core/log.js";
import type { ProgramSpec } from "../program.js";
import { createMessageDedupe } from "../../server/messageDedupe.js";
import type { AgentHost, SessionSource } from "../types.js";
import type { CodexSessionSource } from "./source.js";
import { CODEX_HELD_MESSAGE } from "./descriptor.js";
import { createCodexRuns } from "./runs.js";
import type { CodexRuns, RunsDeps } from "./runs.js";
import { createCodexSessionSource } from "./source.js";
import { within } from "./turns.js";

type Rig = { runs: CodexRuns; codex: CodexTestHome; fake: FakeCodex; source: SessionSource; changed: string[]; lines: string[] };

const open: CodexRuns[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map(async (runs) => runs.close()));
});

function rig(env: Record<string, string> = {}, deps: Partial<RunsDeps> = {}, binary?: string): Rig {
  const codex = createCodexHome();
  const fake = createFakeCodex();
  const homes = [{ path: codex.dir, name: "codex-test" }];
  const holder: { source: CodexSessionSource | null } = { source: null };
  const sessions = { refresh: (): void => { holder.source?.refresh(true); }, find: (id: string) => holder.source?.find(id) } as unknown as AgentHost["sessions"];
  const lines: string[] = [];
  const changed: string[] = [];
  const host = { spawn: spawnOwned, log: createLogger((line) => lines.push(line), () => new Date()), emit: { activity: (): void => undefined, changed: (id: string): void => { changed.push(id); } }, sessions };
  const lookup: RunsDeps["lookup"] = (id) => {
    const facts = holder.source?.find(id);
    return facts === undefined ? undefined : { cwd: facts.cwd, home: facts.home ?? "", stale: holder.source?.stale(id) === true };
  };
  const runs = createCodexRuns({
    host, settings: codexSchema.parse({ binary: binary ?? fake.binary }), homes, lookup,
    env: { ...process.env, FAKE_CODEX_LOG: fake.logPath, FAKE_CODEX_TURN_MS: "60", ...env }, graceMs: 150, startWaitMs: 3000, listedWaitMs: 1500, ...deps,
  });
  open.push(runs);
  const source = createCodexSessionSource(quietStoreDeps("/no/such/home", { codexHomes: homes }), { owned: runs.view, writable: true });
  if (source === null) throw new Error("the source must exist with a home");
  holder.source = source;
  return { runs, codex, fake, source, changed, lines };
}

const request = (patch: Partial<NewSessionRequest> = {}): NewSessionRequest => ({ cwd: makeTempDir("fd-codex-cwd-"), prompt: "hello codex", worktree: false, model: null, ...patch });
const ID = "019e0000-0000-7000-8000-0000000000aa";
/** A chat of the Codex home that ended an hour ago: Fardesk did not start it. */
const addEnded = (codex: CodexTestHome, cwd: string): void => {
  codex.addThread({ id: ID, rollout: [codexLine.meta(ID, cwd, "2026-11-24T09:59:01.000Z"), codexLine.item({ type: "UserMessage", content: [{ text: "earlier" }] }, "2026-11-24T09:59:03.000Z")], cwd, updatedAtMs: Date.now() - 3_600_000 });
};
const idle = async (runs: CodexRuns, id: string): Promise<void> => { await waitUntil(() => runs.view.state(id) === "idle"); };

describe("the Codex program", () => {
  it("is looked up by its configured name at every start and resume, and the path found is what runs", async () => {
    const asked: string[] = [];
    const found = { path: "" };
    const programs = { find: (spec: ProgramSpec): Promise<string> => { asked.push(`${spec.configKey}=${spec.configured}`); return Promise.resolve(found.path); } };
    const { runs, fake, codex, source } = rig({}, { programs }, "codex-by-name");
    found.path = fake.binary;
    const id = await runs.actions.start(request());
    expect(asked).toEqual(["codex.binary=codex-by-name"]);
    expect(fake.runs()).toHaveLength(1);
    await idle(runs, id);
    addEnded(codex, makeTempDir("fd-codex-cwd-"));
    source.refresh(true);
    await expect(runs.actions.resume(ID)).resolves.toBe(ID);
    expect(asked).toHaveLength(2);
  });

  it("that is not found refuses the start with the lookup's own error, before any process runs", async () => {
    const notFound = new FardeskError("unsupported", "Codex was not found on this computer: looked for \"codex\" in /nowhere");
    const { runs, fake } = rig({}, { programs: { find: (): Promise<string> => Promise.reject(notFound) } });
    await expect(runs.actions.start(request())).rejects.toBe(notFound);
    expect(fake.runs()).toEqual([]);
    expect(runs.pids().size).toBe(0);
  });
});

describe("starting a Codex chat", () => {
  it("runs one codex exec in the folder, takes the chat id from its first line and lists the chat as one Fardesk drives", async () => {
    const { runs, fake, source, codex, changed } = rig();
    const cwd = makeTempDir("fd-codex-cwd-");
    const id = await runs.actions.start(request({ cwd, model: "small" }));
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fake.runs()).toEqual([{ args: ["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", cwd, "-m", "small", "-"], cwd, stdin: "hello codex", codexHome: codex.dir }]);
    expect(source.find(id)).toMatchObject({ owned: true, replyMode: "composer", status: "working", canStop: true });
    expect(source.find(id)?.capabilities).toEqual(["list", "read", "live", "name", "message", "interrupt", "end"]);
    expect(runs.pids().size).toBe(1);
    await idle(runs, id);
    expect(changed).toContain(id);
    await waitUntil(() => { source.refresh(true); return source.find(id)?.summary === "Done: hello codex"; });
    expect(source.find(id)).toMatchObject({ status: "idle", canStop: false });
    expect(source.find(id)?.capabilities).toEqual(["list", "read", "live", "name", "message", "end"]);
    expect(runs.pids().size).toBe(0);
  });

  it("fails with what codex said when it ends without a chat, and names a command that is not there", async () => {
    await expect(rig({ FAKE_CODEX_FAIL: "1" }).runs.actions.start(request())).rejects.toThrow("Codex did not start a chat (it exited with code 1): fake codex: not logged in");
    // a missing program and a missing folder are told apart (#238), with the code the app gets: a pinned codex that is not
    // there is refused by the lookup before anything starts, one that went away after the lookup by the start itself
    await expect(rig({}, {}, "/no/such/codex").runs.actions.start(request())).rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining("Codex was not found at /no/such/codex (codex.binary in config.json)") as string });
    const gone = { find: (): Promise<string> => Promise.resolve("/no/such/codex") };
    await expect(rig({}, { programs: gone }).runs.actions.start(request())).rejects.toMatchObject({ code: "unsupported", message: `Codex did not start a chat: ${programMissing("/no/such/codex")}` });
    await expect(rig().runs.actions.start(request({ cwd: "/no/such/folder" }))).rejects.toMatchObject({ code: "invalid_request", message: "Codex did not start a chat: The folder /no/such/folder does not exist on this computer. Pick a folder on this computer." });
  });

  it("ends the process and says so when codex never names a chat or the chat never shows up in its index", async () => {
    const hanging = rig({ FAKE_CODEX_HANG: "1" }, { startWaitMs: 300 });
    await expect(hanging.runs.actions.start(request())).rejects.toThrow("Codex did not answer within 0.3 s");
    const unindexed = rig({ FAKE_CODEX_NO_INDEX: "1" }, { listedWaitMs: 300 });
    await expect(unindexed.runs.actions.start(request())).rejects.toThrow("did not show up in its thread index");
    expect(unindexed.runs.pids().size).toBe(0);
    expect(unindexed.runs.view.state("anything")).toBeNull();
  });

  it("refuses a terminal window, an empty first message and an unknown home before any process starts", async () => {
    const { runs, fake } = rig();
    await expect(runs.actions.start(request({ terminal: true }))).rejects.toThrow("not in a terminal window");
    await expect(runs.actions.start(request({ prompt: "  " }))).rejects.toThrow("starts with its first message");
    await expect(runs.actions.start(request({ home: "other" }))).rejects.toThrow('unknown Codex home "other": this machine has "codex-test"');
    expect(fake.runs()).toEqual([]);
  });
});

describe("talking to a Codex chat Fardesk runs", () => {
  it("resumes an idle chat with the message, one process per turn, in the chat's folder", async () => {
    const { runs, fake, codex } = rig();
    const cwd = makeTempDir("fd-codex-cwd-");
    const id = await runs.actions.start(request({ cwd }));
    await idle(runs, id);
    await expect(runs.actions.message(id, "- more", [])).resolves.toBe("delivered");
    await idle(runs, id);
    expect(fake.runs()[1]).toEqual({ args: ["exec", "resume", "--json", "--skip-git-repo-check", "-c", 'sandbox_mode="workspace-write"', id, "-"], cwd, stdin: "- more", codexHome: codex.dir });
  });

  it("keeps a message that arrives during a turn and sends it as the next turn, in order", async () => {
    const { runs, fake } = rig({ FAKE_CODEX_TURN_MS: "300" });
    const id = await runs.actions.start(request());
    await expect(runs.actions.message(id, "second", [])).resolves.toBe("queued");
    await expect(runs.actions.message(id, "third", [])).resolves.toBe("queued");
    await waitUntil(() => fake.runs().length === 3 && runs.view.state(id) === "working");
    expect(fake.runs().map((run) => run.stdin)).toEqual(["hello codex", "second", "third"]);
    await waitUntil(() => runs.view.state(id) === "idle" && fake.runs().length === 3);
  });

  it("interrupts the running turn with SIGINT, and with SIGTERM when codex ignores it", async () => {
    const { runs, source } = rig({ FAKE_CODEX_TURN_MS: "20000" });
    const id = await runs.actions.start(request());
    await runs.actions.interrupt(id);
    expect(runs.view.state(id)).toBe("idle");
    await waitUntil(() => { source.refresh(true); return source.find(id)?.status === "idle"; });
    const stubborn = rig({ FAKE_CODEX_TURN_MS: "20000", FAKE_CODEX_IGNORE_SIGINT: "1" });
    const stuck = await stubborn.runs.actions.start(request());
    await stubborn.runs.actions.interrupt(stuck);
    expect(stubborn.runs.pids().size).toBe(0);
    expect(stubborn.lines.some((line) => line.includes("codex_turn_exited"))).toBe(false);
  });

  it("ends the chat: the turn stops, what waited is dropped, and the chat is no longer Fardesk's", async () => {
    const { runs, fake, source } = rig({ FAKE_CODEX_TURN_MS: "20000" });
    const id = await runs.actions.start(request());
    await runs.actions.message(id, "never sent", []);
    await expect(runs.actions.end(id, false)).resolves.toBe("none");
    expect(runs.view.state(id)).toBeNull();
    expect(runs.pids().size).toBe(0);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(fake.runs()).toHaveLength(1);
    source.refresh(true);
    expect(source.find(id)).toMatchObject({ owned: false });
    await expect(runs.actions.message(id, "x", [])).rejects.toThrow(CODEX_HELD_MESSAGE);
  });

  it("logs a turn that failed with what codex said, says so in the chat, and stays ready for the next message", async () => {
    const { runs, codex, source, lines } = rig({ FAKE_CODEX_FAIL: "1" });
    addEnded(codex, makeTempDir("fd-codex-cwd-"));
    source.refresh(true);
    await runs.actions.resume(ID);
    await expect(runs.actions.message(ID, "again", [])).resolves.toBe("delivered");
    await waitUntil(() => lines.some((line) => line.includes("codex_turn_exited") && line.includes("not logged in")));
    expect(runs.view.state(ID)).toBe("idle");
    expect(runs.notices(ID)).toMatchObject([{ kind: "system", text: expect.stringContaining("fake codex: not logged in") as string }]);
  });

  it("refuses a message whose turn cannot start with the folder error, and takes the same client message id again once the folder is back", async () => {
    const { runs, codex, source, fake } = rig();
    const cwd = makeTempDir("fd-codex-cwd-");
    addEnded(codex, cwd);
    source.refresh(true);
    await runs.actions.resume(ID);
    const dedupe = createMessageDedupe();
    const send = async (): Promise<string> => dedupe.once(ID, "client-1", async () => runs.actions.message(ID, "next", []), () => undefined);
    renameSync(cwd, `${cwd}-renamed`);
    await expect(send()).rejects.toMatchObject({ code: "invalid_request", message: expect.stringContaining(`The folder ${cwd} does not exist`) as string });
    await idle(runs, ID);
    expect(runs.notices(ID)).toEqual([]);
    renameSync(`${cwd}-renamed`, cwd);
    await expect(send()).resolves.toBe("delivered");
    await idle(runs, ID);
    await expect(send()).resolves.toBe("delivered");
    expect(fake.runs()).toMatchObject([{ cwd, stdin: "next" }]);
  });
});

describe("a chat Fardesk did not start", () => {
  it("is refused every write with the held message, whether it is unknown or listed", async () => {
    const { runs, codex, source } = rig();
    addEnded(codex, makeTempDir("fd-codex-cwd-"));
    source.refresh(true);
    for (const id of ["nobody", ID]) {
      await expect(runs.actions.message(id, "hi", [])).rejects.toThrow(CODEX_HELD_MESSAGE);
      await expect(runs.actions.interrupt(id)).rejects.toThrow(CODEX_HELD_MESSAGE);
      await expect(runs.actions.end(id, false)).rejects.toThrow(CODEX_HELD_MESSAGE);
    }
    expect(source.find(ID)?.capabilities).toEqual(["list", "read", "live", "name", "resume"]);
  });

  it("is resumed into a chat that takes messages, in its own folder and Codex home", async () => {
    const { runs, codex, source, fake } = rig();
    const cwd = makeTempDir("fd-codex-cwd-");
    addEnded(codex, cwd);
    source.refresh(true);
    await expect(runs.actions.resume(ID)).resolves.toBe(ID);
    await expect(runs.actions.resume(ID)).resolves.toBe(ID);
    source.recompute?.(ID);
    expect(source.find(ID)).toMatchObject({ owned: true, status: "idle", replyMode: "composer" });
    expect(source.find(ID)?.capabilities).toEqual(["list", "read", "live", "name", "message", "end"]);
    await expect(runs.actions.message(ID, "next", [])).resolves.toBe("delivered");
    await idle(runs, ID);
    expect(fake.runs()).toMatchObject([{ cwd, stdin: "next", codexHome: codex.dir }]);
    await expect(runs.actions.resume("nobody")).rejects.toThrow("no Codex session nobody");
  });

  it("stays read only while a Codex process Fardesk did not start holds it, and says why", async () => {
    const { runs, codex, source, fake } = rig();
    addEnded(codex, makeTempDir("fd-codex-cwd-"));
    codex.lock(ID);
    source.refresh(true);
    expect(source.find(ID)?.capabilities).toEqual(["list", "read", "live", "name"]);
    await expect(runs.actions.resume(ID)).rejects.toThrow("another Codex process (for example a terminal) holds it");
    codex.unlock(ID);
    await runs.actions.resume(ID);
    codex.lock(ID);
    await expect(runs.actions.message(ID, "hi", [])).rejects.toThrow(CODEX_HELD_MESSAGE);
    expect(fake.runs()).toEqual([]);
  });
});

describe("closing", () => {
  it("ends every running turn", async () => {
    const { runs } = rig({ FAKE_CODEX_TURN_MS: "20000" });
    const first = await runs.actions.start(request());
    const second = await runs.actions.start(request());
    expect(runs.pids().size).toBe(2);
    await runs.close();
    expect([runs.view.state(first), runs.view.state(second), runs.pids().size]).toEqual([null, null, 0]);
  });

  it("ends a first turn that has not named its chat yet, so its start fails at once", async () => {
    const { runs, fake } = rig({ FAKE_CODEX_HANG: "1" }, { startWaitMs: 20_000 });
    const started = runs.actions.start(request());
    const failed = started.then(() => false, () => true);
    await waitUntil(() => fake.runs().length === 1);
    await runs.close();
    expect(await within(failed, 2000)).toBe(true);
    await expect(started).rejects.toThrow("Codex did not start a chat (it was stopped)");
    expect(fake.runs()).toHaveLength(1);
  });
});
