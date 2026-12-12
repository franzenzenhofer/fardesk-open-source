// The pi chats Fardesk starts itself, against a fake pi that speaks the rpc protocol and writes real session files.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../test/support/env.js";
import { createPiHome } from "../../../test/support/piHome.js";
import type { PiTestHome } from "../../../test/support/piHome.js";
import { spawnOwned } from "../../config/bind.js";
import { programMissing } from "../../config/workFolder.js";
import { createLogger } from "../../core/log.js";
import type { NewSessionRequest } from "../../contract/schema.js";
import type { AgentHost } from "../types.js";
import { piConfigSchema } from "./config.js";
import { PI_READ_ONLY_MESSAGE } from "./descriptor.js";
import { createPiRpc, startArgs } from "./rpc.js";
import type { RpcDeps } from "./rpc.js";
import type { ChatRunner } from "../ownedView.js";
import { within } from "../codex/turns.js";

type Logged = { type?: string; args?: string[]; cwd?: string; message?: string; streamingBehavior?: string };
type Rig = { rpc: ChatRunner; home: PiTestHome; changed: string[]; lines: string[]; refreshes: number[]; files: Map<string, { file: string; cwd: string }>; commands: () => Logged[] };

const open: ChatRunner[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map(async (rpc) => rpc.close()));
});

function rig(env: Record<string, string> = {}, deps: Partial<RpcDeps> = {}, binary?: string): Rig {
  const home = createPiHome();
  const changed: string[] = [];
  const lines: string[] = [];
  const refreshes: number[] = [];
  const files = new Map<string, { file: string; cwd: string }>();
  const logPath = join(home.dir, "pi.log");
  const sessions = { refresh: (): void => { refreshes.push(1); } } as unknown as AgentHost["sessions"];
  const host = { spawn: spawnOwned, log: createLogger((line) => lines.push(line), () => new Date()), emit: { activity: (): void => undefined, changed: (id: string): void => { changed.push(id); } }, sessions };
  const rpc = createPiRpc({
    host, config: piConfigSchema.parse({ binary: binary ?? home.fakePi() }), homes: [{ name: "pi", sessionsDir: home.sessionsDir }], lookup: (id) => files.get(id),
    env: { ...process.env, FAKE_PI_LOG: logPath, FAKE_PI_TURN_MS: "60", ...env }, graceMs: 100, fileWaitMs: 400, requestTimeoutMs: 3000, ...deps,
  });
  open.push(rpc);
  const commands = (): Logged[] => (existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Logged) : []);
  return { rpc, home, changed, lines, refreshes, files, commands };
}

const request = (patch: Partial<NewSessionRequest> = {}): NewSessionRequest => ({ cwd: makeTempDir("fd-pi-cwd-"), prompt: "hello pi", worktree: false, model: null, ...patch });

/** The one session file the fake pi wrote. */
const chatFile = (home: PiTestHome): string => {
  const folder = join(home.sessionsDir, "--fake--");
  const [name] = readdirSync(folder);
  return join(folder, name ?? "");
};

describe("starting a pi chat", () => {
  it("starts pi in the session folder of the home, sends the first message and returns once the chat file exists", async () => {
    const { rpc, home, commands, refreshes } = rig();
    const cwd = makeTempDir("fd-pi-cwd-");
    const id = await rpc.actions.start(request({ cwd, model: "small" }));
    const [started, state, prompt] = commands();
    expect(started).toMatchObject({ args: ["--mode", "rpc", "--session-dir", home.sessionsDir, "--model", "small"], cwd });
    expect([state?.type, prompt?.type, prompt?.message]).toEqual(["get_state", "prompt", "hello pi"]);
    expect(existsSync(chatFile(home))).toBe(true);
    expect(rpc.view.state(id)).toBe("working");
    expect(rpc.view.pid(id)).toBe([...rpc.pids()][0]);
    expect(refreshes).toHaveLength(1);
    await waitUntil(() => rpc.view.state(id) === "idle");
  });

  it("leaves the model to pi when none is named, and refuses a terminal window and an unknown home", async () => {
    expect(startArgs(request(), { name: "pi", sessionsDir: "/s" })).toEqual(["--mode", "rpc", "--session-dir", "/s"]);
    expect(startArgs(request({ model: "default" }), { name: "pi", sessionsDir: "/s" })).toEqual(["--mode", "rpc", "--session-dir", "/s"]);
    const { rpc, commands } = rig();
    await expect(rpc.actions.start(request({ terminal: true }))).rejects.toThrow("not in a terminal window");
    await expect(rpc.actions.start(request({ home: "other" }))).rejects.toThrow('unknown pi home "other": this machine has "pi"');
    expect(commands()).toEqual([]);
    await expect(rig({}, { homes: [] }).rpc.actions.start(request())).rejects.toThrow('unknown pi home "": this machine has ');
  });

  it("fails when pi cannot start, names no session, writes no file or does not answer", async () => {
    // a missing folder and a missing program are told apart (#238), with the code the app gets
    await expect(rig({}, {}).rpc.actions.start(request({ cwd: "/no/such/folder" }))).rejects.toMatchObject({ code: "invalid_request", message: "The folder /no/such/folder does not exist on this computer. Pick a folder on this computer." });
    // a pinned pi that is not there is refused by the lookup before anything starts, one that went away after it by the start
    await expect(rig({}, {}, "/no/such/pi").rpc.actions.start(request())).rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining("pi was not found at /no/such/pi (agents.pi.binary in config.json)") as string });
    const gone = { find: (): Promise<string> => Promise.resolve("/no/such/pi") };
    await expect(rig({}, { programs: gone }).rpc.actions.start(request())).rejects.toMatchObject({ code: "unsupported", message: programMissing("/no/such/pi") });
    const asked: string[] = [];
    const named = rig({}, { programs: { find: (spec: { configured: string }): Promise<string> => { asked.push(spec.configured); return Promise.resolve(named.home.fakePi()); } } }, "pi-by-name");
    await expect(named.rpc.actions.start(request())).resolves.toMatch(/.+/);
    expect(asked).toEqual(["pi-by-name"]);
    await expect(rig({ FAKE_PI_NO_ID: "1" }).rpc.actions.start(request())).rejects.toThrow("pi did not name its session");
    await expect(rig({ FAKE_PI_NO_FILE: "1" }).rpc.actions.start(request())).rejects.toThrow("pi did not write the chat file");
    await expect(rig({ FAKE_PI_SILENT: "1" }, { requestTimeoutMs: 150 }).rpc.actions.start(request())).rejects.toThrow("pi did not answer get_state within 0.15 s");
  });
});

describe("a pi that ends before it answers (#217)", () => {
  it("says why in words with a code the app can show, and logs its exit and error output", async () => {
    const { rpc, lines } = rig({ FAKE_PI_EXIT: "3", FAKE_PI_STDERR: "fake pi: the model list is empty\nsecond line\n" });
    await expect(rpc.actions.start(request())).rejects.toMatchObject({ code: "conflict", message: "Pi ended while starting: fake pi: the model list is empty" });
    const exited = lines.filter((line) => line.includes("pi_rpc_exited"));
    expect(exited).toHaveLength(1);
    expect(exited[0]).toContain('"result":"3"');
    expect(exited[0]).toContain("the model list is empty\\nsecond line");
    expect(rpc.pids().size).toBe(0);
  });

  it("names the exit code when pi wrote nothing, and answers a refused or unanswered command with a conflict", async () => {
    await expect(rig({ FAKE_PI_EXIT: "3" }).rpc.actions.start(request())).rejects.toMatchObject({ code: "conflict", message: "Pi ended while starting (exit code 3) and said nothing" });
    await expect(rig({ FAKE_PI_SILENT: "1" }, { requestTimeoutMs: 150 }).rpc.actions.start(request())).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("a pi chat whose pi ended (#217)", () => {
  const ENDED_WORDS = { code: "conflict", message: "Pi ended before it answered: fake pi: out of memory" };

  it("answers the message it ended on, and every later message and interrupt, with why in words; ending it still works", async () => {
    const { rpc } = rig({ FAKE_PI_DIE_ON: "prompt:boom", FAKE_PI_STDERR: "fake pi: out of memory\n" });
    const id = await rpc.actions.start(request());
    await waitUntil(() => rpc.view.state(id) === "idle");
    await expect(rpc.actions.message(id, "boom", [])).rejects.toMatchObject(ENDED_WORDS);
    await expect(rpc.actions.message(id, "again", [])).rejects.toMatchObject(ENDED_WORDS);
    await expect(rpc.actions.interrupt(id)).rejects.toMatchObject(ENDED_WORDS);
    await expect(rpc.actions.end(id, false)).resolves.toBe("none");
    await expect(rpc.actions.message(id, "after the end", [])).rejects.toThrow(PI_READ_ONLY_MESSAGE);
  });

  it("answers an interrupt it ended on with why in words", async () => {
    const { rpc } = rig({ FAKE_PI_DIE_ON: "abort", FAKE_PI_STDERR: "fake pi: out of memory\n", FAKE_PI_TURN_MS: "5000" });
    const id = await rpc.actions.start(request());
    await expect(rpc.actions.interrupt(id)).rejects.toMatchObject(ENDED_WORDS);
  });
});

describe("a start that fails after pi named its session", () => {
  it("ends the pi process when the chat file never appears", async () => {
    const { rpc } = rig({ FAKE_PI_NO_FILE: "1" });
    await expect(rpc.actions.start(request())).rejects.toThrow("pi did not write the chat file");
    expect(rpc.pids().size).toBe(0);
  });
});

describe("talking to a pi chat Fardesk runs", () => {
  it("delivers a message to an idle chat, queues it behind a running turn, and interrupts", async () => {
    const { rpc, commands } = rig({ FAKE_PI_TURN_MS: "5000" });
    const id = await rpc.actions.start(request());
    await expect(rpc.actions.message(id, "more", [])).resolves.toBe("queued");
    await rpc.actions.interrupt(id);
    await waitUntil(() => rpc.view.state(id) === "idle");
    await expect(rpc.actions.message(id, "again", [])).resolves.toBe("delivered");
    expect(commands().filter((command) => command.type === "prompt").map((command) => [command.message, command.streamingBehavior])).toEqual([["hello pi", undefined], ["more", "followUp"], ["again", undefined]]);
    expect(commands().some((command) => command.type === "abort")).toBe(true);
  });

  it("refuses a chat that was started in a terminal, and an unknown one, with the read only message", async () => {
    const { rpc } = rig();
    for (const id of ["terminal-chat", "nobody"]) {
      await expect(rpc.actions.message(id, "hi", [])).rejects.toThrow(PI_READ_ONLY_MESSAGE);
      await expect(rpc.actions.interrupt(id)).rejects.toThrow(PI_READ_ONLY_MESSAGE);
      await expect(rpc.actions.end(id, false)).rejects.toThrow(PI_READ_ONLY_MESSAGE);
    }
    expect(rpc.view.state("nobody")).toBeNull();
    expect(rpc.view.pid("nobody")).toBeNull();
  });
});

describe("ending and resuming", () => {
  it("ends pi by closing its input, forgets the chat, and resumes it from its file", async () => {
    const { rpc, home, commands, changed, files, lines } = rig();
    const cwd = makeTempDir("fd-pi-cwd-");
    const id = await rpc.actions.start(request({ cwd }));
    await waitUntil(() => rpc.view.state(id) === "idle");
    await expect(rpc.actions.end(id, true)).resolves.toBe("none");
    expect(rpc.view.state(id)).toBeNull();
    expect(rpc.pids().size).toBe(0);
    expect(changed.at(-1)).toBe(id);
    expect(lines.some((line) => line.includes("pi_rpc_exited"))).toBe(false);
    await expect(rpc.actions.resume(id)).rejects.toThrow(`no pi session ${id}`);
    files.set(id, { file: chatFile(home), cwd });
    await expect(rpc.actions.resume(id)).resolves.toBe(id);
    expect(commands().at(-2)).toMatchObject({ args: ["--mode", "rpc", "--session", chatFile(home)], cwd });
    expect(rpc.view.state(id)).toBe("idle");
    await expect(rpc.actions.resume(id)).resolves.toBe(id);
    expect(commands().filter((command) => command.args !== undefined)).toHaveLength(2);
  });

  it("opens one process for two resumes at the same time", async () => {
    const { rpc, home, files, commands } = rig();
    const cwd = makeTempDir("fd-pi-cwd-");
    const id = await rpc.actions.start(request({ cwd }));
    await waitUntil(() => rpc.view.state(id) === "idle");
    await rpc.actions.end(id, false);
    files.set(id, { file: chatFile(home), cwd });
    const [first, second] = await Promise.all([rpc.actions.resume(id), rpc.actions.resume(id)]);
    expect([first, second]).toEqual([id, id]);
    expect(commands().filter((command) => command.args !== undefined)).toHaveLength(2);
    expect(rpc.pids().size).toBe(1);
  });

  it("ends a pi that ignores its closed input with a signal, and says so", async () => {
    const { rpc, lines } = rig({ FAKE_PI_IGNORE_EOF: "1" });
    const id = await rpc.actions.start(request());
    await rpc.actions.end(id, false);
    expect(lines.some((line) => line.includes("pi_rpc_exited") && line.includes("143"))).toBe(true);
  });

  it("does not take a chat for another one: pi that opens a different session is ended again", async () => {
    const { rpc, files, home } = rig();
    const id = await rpc.actions.start(request());
    await waitUntil(() => rpc.view.state(id) === "idle");
    await rpc.actions.end(id, false);
    files.set(id, { file: chatFile(home), cwd: makeTempDir("fd-pi-cwd-") });
    const other = rig({ FAKE_PI_OTHER_ID: "1" });
    other.files.set(id, { file: chatFile(home), cwd: makeTempDir("fd-pi-cwd-") });
    await expect(other.rpc.actions.resume(id)).rejects.toThrow("pi opened");
    expect(other.rpc.pids().size).toBe(0);
  });

  it("takes a chat for running when pi says a turn is going on, and ignores what it said before it was asked", async () => {
    const { rpc, commands } = rig({ FAKE_PI_STREAMING: "1" });
    const id = await rpc.actions.start(request());
    expect(commands().filter((command) => command.type === "prompt")).toHaveLength(1);
    await expect(rpc.actions.message(id, "more", [])).resolves.toBe("queued");
  });

  it("ends every chat when it is closed", async () => {
    const { rpc } = rig();
    const first = await rpc.actions.start(request());
    const second = await rpc.actions.start(request());
    expect(rpc.pids().size).toBe(2);
    await rpc.close();
    expect([rpc.view.state(first), rpc.view.state(second)]).toEqual([null, null]);
  });

  it("ends a pi that has not said who it is yet, so its start fails at once", async () => {
    const { rpc, commands } = rig({ FAKE_PI_SILENT: "1" }, { requestTimeoutMs: 20_000 });
    const started = rpc.actions.start(request());
    const failed = started.then(() => false, () => true);
    await waitUntil(() => commands().some((command) => command.type === "get_state"));
    await rpc.close();
    expect(await within(failed, 2000)).toBe(true);
    await expect(started).rejects.toMatchObject({ code: "conflict", message: "Pi ended while starting (exit code 0) and said nothing" });
  });
});
