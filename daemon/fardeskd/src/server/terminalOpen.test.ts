// POST /v1/sessions/:id/terminal and new chats with terminal: true on a real test daemon. A stand-in osascript records
// the tab Ghostty is asked to open, so no window opens on the machine running the tests.
import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { addEndedSession, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { createFakeOsascript } from "../../test/support/fakeOsascript.js";
import type { FakeOsascript } from "../../test/support/fakeOsascript.js";
import { TEST_MODEL, TURN_TIMEOUT_MS } from "../../test/support/owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "../../test/support/projectFolders.js";
import { actionResultSchema, machineSchema } from "../contract/schema.js";
import { OPEN_TERMINAL_FEATURE } from "../agents/claude/service/terminalOpen.js";
import { CONSENT_DIALOG } from "../agents/claude/foreign/ghostty.js";

const FAKE_CLAUDE = fileURLToPath(new URL("../../test/support/fakeDialogClaude.mjs", import.meta.url));
/** The folder the transcript fixture 01b-minimal-session names. */
const FIXTURE_CWD = "/Users/dev/dev";
const daemons: TestDaemon[] = [];
let ownedCwd = "";

afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.close();
  if (ownedCwd !== "") removeProjectFolders(ownedCwd);
  ownedCwd = "";
});

/** `tabs`: how many tabs the daemon asked to open. */
type Rig = { daemon: TestDaemon; opened: () => string[]; tabs: () => number; osascript: FakeOsascript };

/** `slowOpen`: opening a tab takes a second, like a real Ghostty, so a second call comes while the first one opens. */
type RigOptions = { available?: boolean; running?: boolean; denied?: boolean; slowOpen?: boolean };

const SLOW_OPEN_SECONDS = 1;

/** The stand-in osascript behind a script that waits before it opens a tab. */
function slowOpening(binary: string): string {
  const slow = join(makeTempDir("fdosa-slow-"), "osascript");
  writeFileSync(slow, `#!/bin/sh\ncase "$1" in *ghostty-open.applescript) sleep ${SLOW_OPEN_SECONDS} ;; esac\nexec '${binary}' "$@"\n`);
  chmodSync(slow, 0o755);
  return slow;
}

/** A test daemon whose osascript is a stand-in that records every tab it is asked to open: no window opens here. */
async function rig(config: Record<string, unknown> = {}, { available = true, running = true, denied = false, slowOpen = false }: RigOptions = {}): Promise<Rig> {
  const osascript = createFakeOsascript();
  if (denied) osascript.deny();
  const terminal = { available: (): boolean => available, running: async (): Promise<boolean> => Promise.resolve(running), listedWait: { waitMs: 3000, pollMs: 50 } };
  const binary = slowOpen ? slowOpening(osascript.binary) : osascript.binary;
  const daemon = await startTestDaemon({ osascriptBinary: binary, ...config }, { terminal });
  daemons.push(daemon);
  return { daemon, opened: () => osascript.opened().at(-1) ?? [], tabs: () => osascript.opened().length, osascript };
}

/** The probe at start (#157) made Ghostty control ok: only then does a new chat get its tab instead of the fallback. */
async function ghosttyReady(daemon: TestDaemon): Promise<void> {
  await waitUntilAsync(async () => machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).ghosttyAutomation === "ok");
}

/** POST /v1/sessions/new and, once the stand-in tab was asked to open, register the chat as Claude Code would in that tab. */
async function startRegistered(daemon: TestDaemon, opened: () => string[], body: Record<string, unknown>): ReturnType<TestDaemon["call"]> {
  const response = daemon.call("POST", "/v1/sessions/new", body);
  await waitUntil(() => opened().length > 0);
  const sessionId = /--session-id\W+([0-9a-f-]{36})/.exec(opened()[1] ?? "")?.[1] ?? "";
  daemon.home.addRegistry({ fixture: "idle", sessionId, overrides: { cwd: opened()[0] } });
  return response;
}

describe("POST /v1/sessions/:id/terminal", () => {
  it("opens a stopped chat in a terminal window in its folder with claude --resume, and announces the feature", async () => {
    const { daemon, opened } = await rig();
    const id = await addEndedSession(daemon);
    const response = await daemon.call("POST", `/v1/sessions/${id}/terminal`);
    expect(response.status).toBe(200);
    expect(actionResultSchema.parse(response.json)).toEqual({ sessionId: id });
    const [folder = "", command = ""] = opened();
    expect(folder).toMatch(/^\//);
    for (const part of ["--resume", id, "--permission-mode"]) expect(command).toContain(part);
    expect(machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).features).toContain(OPEN_TERMINAL_FEATURE);
  });

  it("refuses a chat that runs in a terminal (409), an unknown chat (404), and everything without a terminal app (501)", async () => {
    const { daemon, opened } = await rig();
    const live = daemon.home.addTranscript({ fixture: "01-simple-session" }).sessionId;
    daemon.home.addRegistry({ fixture: "idle", sessionId: live });
    await waitUntil(() => daemon.services.sessions().find((session) => session.id === live)?.status === "idle");
    expect((await daemon.call("POST", `/v1/sessions/${live}/terminal`)).status).toBe(409);
    expect((await daemon.call("POST", "/v1/sessions/no-such-chat/terminal")).status).toBe(404);
    expect(opened()).toEqual([]);

    const without = await rig({}, { available: false });
    const id = await addEndedSession(without.daemon);
    expect((await without.daemon.call("POST", `/v1/sessions/${id}/terminal`)).status).toBe(501);
    expect(machineSchema.parse((await without.daemon.call("GET", "/v1/machine")).json).features).not.toContain(OPEN_TERMINAL_FEATURE);
  });

  it("asks Ghostty once at start, then starts a new chat in a terminal window with a fixed id (terminal: true)", async () => {
    const { daemon, opened } = await rig();
    // Nobody asked: the probe at start (#157) is what makes the status ok.
    await ghosttyReady(daemon);
    const cwd = makeTempDir();
    const response = await startRegistered(daemon, opened, { cwd, prompt: "Fix the flicker.", worktree: false, model: "opus", terminal: true });
    expect(response.status).toBe(200);
    const { sessionId } = actionResultSchema.parse(response.json);
    const [folder, command = ""] = opened();
    expect(folder).toBe(cwd);
    for (const part of ["--session-id", sessionId, "--model", "opus", "Fix the flicker."]) expect(command).toContain(part);
    expect(command).not.toContain("--resume");
    expect(daemon.services.sessions().some((session) => session.id === sessionId)).toBe(true);
  });

  it("takes only a model this machine lists for a new terminal chat, before a tab opens (SEC-06, F17)", async () => {
    const { daemon, opened } = await rig();
    await ghosttyReady(daemon);
    for (const model of ["--dangerously-skip-permissions", "-p", "gpt-x", "opus --verbose"]) {
      const refused = await daemon.call("POST", "/v1/sessions/new", { cwd: makeTempDir(), prompt: "hi", worktree: false, model, terminal: true });
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.json)).toContain(`unknown model ${model}: use one of`);
    }
    expect(opened()).toEqual([]);
    const listed = await startRegistered(daemon, opened, { cwd: makeTempDir(), prompt: "hi", worktree: false, model: "sonnet", terminal: true });
    expect(listed.status).toBe(200);
    expect(opened()[1]).toContain("sonnet");
  });

  it("starts an empty chat under the app's id, trusts its folder first, and lists it before it answers (start-empty)", async () => {
    const { daemon, opened } = await rig();
    await ghosttyReady(daemon);
    const cwd = makeTempDir();
    const id = randomUUID();
    const response = await startRegistered(daemon, opened, { cwd, sessionId: id, worktree: false, model: null, terminal: true });
    expect(response.status).toBe(200);
    expect(actionResultSchema.parse(response.json)).toEqual({ sessionId: id });
    const command = opened()[1] ?? "";
    expect(command).toContain(id);
    expect(command).not.toContain("'\\''--'\\''");
    const config = JSON.parse(readFileSync(join(daemon.home.dir, ".claude.json"), "utf8")) as { projects: Record<string, { hasTrustDialogAccepted?: boolean }> };
    expect(config.projects[cwd]?.hasTrustDialogAccepted).toBe(true);
    expect(machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).features).toContain("start-empty");
  });

  it("refuses an id that is taken (409), and says so when Claude never shows up in the window (409, #217)", async () => {
    const { daemon } = await rig();
    await ghosttyReady(daemon);
    const taken = await addEndedSession(daemon);
    const request = { cwd: makeTempDir(), worktree: false, model: null, terminal: true };
    expect((await daemon.call("POST", "/v1/sessions/new", { ...request, sessionId: taken })).status).toBe(409);
    const silent = await daemon.call("POST", "/v1/sessions/new", request);
    expect(silent.status).toBe(409);
    expect(JSON.stringify(silent.json)).toContain('"code":"conflict"');
    expect(JSON.stringify(silent.json)).toContain("Claude did not start in the terminal window");
  });

  it("ends a chat the daemon runs, then opens it in the terminal (real claude, haiku)", { timeout: 240_000 }, async () => {
    ownedCwd = makeTempDir("fd-terminal-");
    const { daemon, opened } = await rig({ claudeHomes: [CLAUDE_HOME], intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 } });
    const started = await daemon.call("POST", "/v1/sessions/new", { cwd: ownedCwd, prompt: "Reply with the single word OK.", worktree: false, model: TEST_MODEL });
    const id = actionResultSchema.parse(started.json).sessionId;
    await waitUntil(() => daemon.services.sessions().find((session) => session.id === id)?.owned === true, TURN_TIMEOUT_MS);
    expect((await daemon.call("POST", `/v1/sessions/${id}/terminal`)).status).toBe(200);
    expect(daemon.services.sessions().find((session) => session.id === id)?.owned).toBe(false);
    expect(opened()[1]).toContain("--resume");
    expect(opened()[1]).toContain(id);
  });
});

describe("one open at a time, and nothing lost when the tab cannot open (#315)", () => {
  afterEach(() => {
    for (const name of ["FAKE_DIALOG_LOG", "FAKE_SESSION_ID"]) Reflect.deleteProperty(process.env, name);
  });

  it("opens one tab when the same chat is opened twice at once", async () => {
    const { daemon, tabs } = await rig({}, { slowOpen: true });
    const id = await addEndedSession(daemon);
    const both = await Promise.all([daemon.call("POST", `/v1/sessions/${id}/terminal`), daemon.call("POST", `/v1/sessions/${id}/terminal`)]);
    expect(both.map((response) => response.status)).toEqual([200, 200]);
    expect(tabs()).toBe(1);
  });

  it("opens one tab when a new terminal chat is started twice under one id", async () => {
    const { daemon, opened, tabs } = await rig({}, { slowOpen: true });
    await ghosttyReady(daemon);
    const sessionId = randomUUID();
    const body = { cwd: makeTempDir(), sessionId, worktree: false, model: null, terminal: true };
    const both = Promise.all([daemon.call("POST", "/v1/sessions/new", body), daemon.call("POST", "/v1/sessions/new", body)]);
    await waitUntil(() => tabs() > 0);
    daemon.home.addRegistry({ fixture: "idle", sessionId, overrides: { cwd: opened()[0] } });
    expect((await both).map((response) => response.status)).toEqual([200, 200]);
    expect(tabs()).toBe(1);
  });

  it("keeps a chat the daemon runs owned and running when the tab cannot open", async () => {
    const sessionId = randomUUID();
    process.env["FAKE_DIALOG_LOG"] = join(makeTempDir("fd-open-"), "cli.jsonl");
    process.env["FAKE_SESSION_ID"] = sessionId;
    const { daemon, tabs, osascript } = await rig({ claudeBinary: FAKE_CLAUDE });
    const cwd = makeTempDir("fd-cwd-");
    const started = await daemon.call("POST", "/v1/sessions/new", { cwd, worktree: false, model: null, sessionId, prompt: "hello" });
    expect(started.status).toBe(200);
    // The transcript's folder is the chat's folder, where a resume starts claude again.
    const { path } = daemon.home.addTranscript({ fixture: "01b-minimal-session", sessionId });
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(`"cwd":"${FIXTURE_CWD}"`, `"cwd":${JSON.stringify(cwd)}`));
    const owned = (): boolean => daemon.services.sessions().find((session) => session.id === sessionId)?.owned === true;
    await waitUntil(owned);
    osascript.deny();
    expect((await daemon.call("POST", `/v1/sessions/${sessionId}/terminal`)).status).not.toBe(200);
    expect(tabs()).toBe(0);
    await waitUntil(owned);
  });
});

describe("New Session never fails because of Ghostty (#157)", () => {
  const startHeadless = async (options: RigOptions): Promise<{ notice: string | undefined; opened: string[]; owned: boolean | undefined }> => {
    ownedCwd = makeTempDir("fd-terminal-fallback-");
    const { daemon, opened } = await rig({ claudeHomes: [CLAUDE_HOME], intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 } }, options);
    await waitUntilAsync(async () => machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).ghosttyAutomation !== "unknown");
    const response = await daemon.call("POST", "/v1/sessions/new", { cwd: ownedCwd, prompt: "Reply with the single word OK.", worktree: false, model: TEST_MODEL, terminal: true });
    expect(response.status).toBe(200);
    const { sessionId, notice } = actionResultSchema.parse(response.json);
    await waitUntil(() => daemon.services.sessions().find((session) => session.id === sessionId)?.owned === true, TURN_TIMEOUT_MS);
    return { notice, opened: opened(), owned: daemon.services.sessions().find((session) => session.id === sessionId)?.owned };
  };

  it("starts the chat itself, without a tab, when Ghostty control was refused, and names the dialog (real claude, haiku)", { timeout: 240_000 }, async () => {
    const { notice, opened, owned } = await startHeadless({ denied: true });
    expect(opened).toEqual([]);
    expect(owned).toBe(true);
    expect(notice).toContain("Started without a terminal tab: Ghostty control was refused on");
    expect(notice).toContain(CONSENT_DIALOG);
    expect(notice).toContain("System Settings > Privacy & Security > Automation > node > Ghostty");
  });

  it("starts the chat itself, without a tab, when Ghostty is not running (real claude, haiku)", { timeout: 240_000 }, async () => {
    const { notice, opened, owned } = await startHeadless({ running: false });
    expect(opened).toEqual([]);
    expect(owned).toBe(true);
    expect(notice).toMatch(/^Started without a terminal tab: Ghostty is not running on .+\. The chat runs on .+ and answers here\.$/);
  });
});

