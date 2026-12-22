// `fardeskd chats`, `fardeskd notify` and `fardeskd status --json` against real daemons.
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApnsClient, startApnsServer } from "../../test/support/apnsServer.js";
import type { ApnsTestServer } from "../../test/support/apnsServer.js";
import { captureIo, runWithoutProcesses, writeCliConfig } from "../../test/support/cliConfig.js";
import { startTestDaemon, writeConfigFile } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { addIdleSession } from "../../test/support/hubRig.js";
import { startMemberRig } from "../../test/support/memberRig.js";
import type { MemberRig } from "../../test/support/memberRig.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { readDaemonVersion } from "../service/machine.js";
import { inFolder } from "./chatList.js";
import type { ChatRow } from "./chatList.js";
import { runCli } from "./index.js";

let daemon: TestDaemon | null = null;
let apns: ApnsTestServer | null = null;
let rig: MemberRig | null = null;

afterEach(async () => {
  await daemon?.close();
  await apns?.stop();
  await rig?.close();
  daemon = null;
  apns = null;
  rig = null;
});

type Ran = { code: number; out: string; err: string };

async function cli(target: Pick<TestDaemon, "config">, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Ran> {
  const io = captureIo(env);
  const code = await runCli([...args, "--config", writeConfigFile(target.config)], io, { createOwned: createRealOwned, run: runWithoutProcesses, publisherKeys: [], restartWaitMs: 0 });
  return { code, out: io.out.join("\n"), err: io.err.join("\n") };
}

const row = (folder: string): ChatRow => ({ computer: "Laptop", id: folder, title: "t", agent: "a", folder, status: "idle", waitingFor: null, backgroundJobs: 0, startedByFardesk: false, thisChat: false, updatedAt: "2026-12-22T10:00:00.000Z" });

describe("fardeskd chats", () => {
  it("lists this computer's chats with state, folder and id, marks the one it runs in, and filters by folder", async () => {
    daemon = await startTestDaemon();
    const id = await addIdleSession(daemon);
    const { cwd } = daemon.services.sessions().find((session) => session.id === id) ?? { cwd: "" };
    const { code, out } = await cli(daemon, ["chats"], { CLAUDE_CODE_SESSION_ID: id });
    expect(code).toBe(0);
    expect(out).toMatch(new RegExp(`^idle, this chat .*${id}$`, "m"));
    const inside = JSON.parse((await cli(daemon, ["chats", "--json", "--folder", cwd])).out) as { chats: ChatRow[]; everyComputer: boolean };
    expect(inside).toMatchObject({ everyComputer: false, chats: [{ id, folder: cwd, thisChat: false, startedByFardesk: false }] });
    expect((await cli(daemon, ["chats", "--folder", "/nowhere/else"])).out).toBe("no chat found");
  });

  it("says which chats a restart of the daemon ends, and whether this one is among them", async () => {
    daemon = await startTestDaemon();
    const id = await addIdleSession(daemon);
    expect((await cli(daemon, ["chats"])).out).toMatch(/\n\nA restart of the daemon on test-mac ends no chat\.\nTo restart it: fardeskd serve$/);
    const [chat] = daemon.services.sessions();
    const answers = createServer((_request, response) => { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ ...chat, owned: true }])); }).listen(0, "127.0.0.1");
    try {
      await once(answers, "listening");
      const target = { config: { ...daemon.config, bind: { ...daemon.config.bind, port: (answers.address() as AddressInfo).port } } };
      expect((await cli(target, ["chats"], { CLAUDE_CODE_SESSION_ID: id })).out).toMatch(/^idle, started by Fardesk, this chat [^]*ends 1 chat \(started by Fardesk\); this chat is one of them\.\nTo restart it: .* \(the person decides\)$/);
      expect((await cli(target, ["chats"])).out).toContain("this chat is not one of them");
      // an agent that another agent started carries both ids: it must not read the chat that started it as itself
      expect((await cli(target, ["chats"], { CLAUDE_CODE_SESSION_ID: id, CODEX_THREAD_ID: "inner" })).out).toMatch(/^idle, started by Fardesk, this chat or the one that started it [^]*; this chat or the one that started it is one of them\./);
    } finally {
      answers.closeAllConnections();
      answers.close();
    }
  });

  it("counts an open chat the list leaves out: a restart ends it too, and the folder question finds it", async () => {
    daemon = await startTestDaemon();
    await addIdleSession(daemon);
    const [chat] = daemon.services.sessions();
    const quiet = { ...chat, id: "quiet-one", owned: true };
    const answers = createServer((request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(request.url?.includes("scope=all") === true ? [{ ...chat, status: "ended" }, quiet] : []));
    }).listen(0, "127.0.0.1");
    try {
      await once(answers, "listening");
      const target = { config: { ...daemon.config, bind: { ...daemon.config.bind, port: (answers.address() as AddressInfo).port } } };
      const { out } = await cli(target, ["chats"]);
      expect(out).toContain("no chat found\n\nNot listed: 1 open chat on test-mac");
      expect(out).toContain("ends 1 chat (started by Fardesk)");
      expect((await cli(target, ["chats", "--folder", chat?.cwd ?? ""])).out).toMatch(/^idle, started by Fardesk .*quiet-one$/);
    } finally {
      answers.closeAllConnections();
      answers.close();
    }
  });

  it("counts a chat in the folder, below it and in a repository around it, but not one in the home folder", () => {
    const chats = ["/home/user/dev/app", "/home/user/dev/app/src", "/home/user/dev", "/home/user", "/home/user/dev/app-two", "/"].map(row);
    expect(inFolder(chats, "/home/user/dev/app", "/home/user").map((chat) => chat.folder)).toEqual(["/home/user/dev/app", "/home/user/dev/app/src", "/home/user/dev"]);
  });

  it("lists the chats of every computer on the hub, and names a computer that is away", async () => {
    rig = await startMemberRig();
    const { hub, member } = rig;
    const id = await addIdleSession(member);
    await waitUntil(async () => (await cli(hub, ["chats"])).out.includes(id));
    const { code, out } = await cli(hub, ["chats"]);
    expect(code).toBe(0);
    expect(out).toMatch(new RegExp(`^idle .* Laptop .*${id}$`, "m"));
    expect(out).toMatch(/^Box: its chats could not be read: /m);
  });
});

describe("fardeskd notify", () => {
  it("sends the note about the chat it runs in, and says so when the phone hides the words", async () => {
    apns = await startApnsServer();
    daemon = await startTestDaemon({ push: { content: "generic", mode: "direct" } }, { apns: createTestApnsClient(apns) });
    const id = await addIdleSession(daemon);
    daemon.services.registerDevice({ apnsToken: "aa".repeat(32), environment: "sandbox", name: "Phone", notifications: ["done"] });
    const sent = await cli(daemon, ["notify", "Build finished", "All tests are green."], { CLAUDE_CODE_SESSION_ID: "an-outer-chat", CODEX_THREAD_ID: id });
    expect(sent).toMatchObject({ code: 0, err: "" });
    expect(sent.out).toContain("sent to 1 phone");
    expect(sent.out).toContain("push privacy on this computer hides the words");
    expect(JSON.parse(apns.requests[0]?.body ?? "{}")).toMatchObject({ sessionId: id });
  });

  it("explains itself outside a chat and with a missing text", async () => {
    daemon = await startTestDaemon();
    expect(await cli(daemon, ["notify", "Done", "x"])).toMatchObject({ code: 1, err: expect.stringContaining("name one with --chat <id>") as string });
    expect(await cli(daemon, ["notify", "Done"])).toMatchObject({ code: 2, err: expect.stringContaining("usage: fardeskd notify") as string });
  });
});

describe("fardeskd status --json", () => {
  it("gives every fact as an item, with the versions, the role and a fix for what is wrong", async () => {
    daemon = await startTestDaemon({ name: "Laptop" });
    const { code, out } = await cli(daemon, ["status", "--json"]);
    expect(code).toBe(0);
    const report = JSON.parse(out) as { items: { area: string; ok: boolean; fix: string | null }[] };
    expect(report).toMatchObject({ ok: false, thisComputer: "Laptop", role: "single", installedVersion: readDaemonVersion(), daemonVersion: readDaemonVersion() });
    expect(report.items.find((item) => item.area === "hooks")).toMatchObject({ ok: false, fix: "fardeskd install-hooks" });
    expect(report.items.find((item) => item.area === "daemon")).toMatchObject({ ok: true, fix: null });
    expect(out).not.toContain(daemon.config.token);
  });

  it("does not send a slow daemon straight to a restart, which would end its chats, and names each fix once", async () => {
    const slow = createServer(() => undefined).listen(0, "127.0.0.1");
    try {
      await once(slow, "listening");
      const home = makeTempDir("fdh-");
      for (const folder of [".claude", ".codex"]) mkdirSync(join(home, folder));
      const { path } = writeCliConfig({ claudeHome: join(home, ".claude"), port: (slow.address() as AddressInfo).port, overrides: { codexHomes: [join(home, ".codex")] } });
      const io = captureIo({ HOME: home });
      expect(await runCli(["status", "--config", path], io, { createOwned: createRealOwned, run: runWithoutProcesses, publisherKeys: [], requestTimeoutMs: 200 })).toBe(1);
      const out = io.out.join("\n");
      expect(out).toContain("daemon: no answer within 0.2 s, it is running but slow");
      expect(out).toMatch(/To fix:\n {2}- run fardeskd status again in a minute: .* Only when it stays like this, restart the daemon: /);
      expect(out.match(/- fardeskd install-skill/g)).toHaveLength(1);
    } finally {
      slow.closeAllConnections();
      slow.close();
    }
  });

  it("says that the sandbox of the agent is the reason when it blocks the network", async () => {
    daemon = await startTestDaemon();
    const blocked = { CODEX_SANDBOX_NETWORK_DISABLED: "1" };
    expect((await cli(daemon, ["status"], blocked)).err).toBe("");
    await daemon.stop();
    const status = (await cli(daemon, ["status"], blocked)).out;
    expect(status).toContain("daemon and Tailscale: not checked, this command has no network access");
    expect(status).not.toMatch(/not running|start the daemon|bind address/);
    for (const args of [["status"], ["chats"], ["network"], ["notify", "Done", "x", "--chat", "a"]]) {
      expect(await cli(daemon, args, blocked)).toMatchObject({ code: 1, err: expect.stringContaining("run it again outside the sandbox") as string });
    }
  });

  it("prints the running version and, for a daemon that is off, the restart command of its service", async () => {
    daemon = await startTestDaemon();
    const running = (await cli(daemon, ["status"])).out;
    expect(running).toContain(`daemon version: ${readDaemonVersion()}`);
    expect(running).toMatch(/^push: (on|off), /m);
    for (const args of [["version"], ["--version"]]) expect(await cli(daemon, args)).toEqual({ code: 0, out: readDaemonVersion(), err: "" });
    await daemon.stop();
    const home = join(daemon.home.dir, "user");
    mkdirSync(join(home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(join(home, "Library/LaunchAgents/com.example.fardeskd.plist"), `<string>${home}/.local/share/fardeskd/deploy/run</string>`);
    const io = captureIo({ HOME: home });
    const code = await runCli(["status", "--config", writeConfigFile(daemon.config)], io, { createOwned: createRealOwned, run: runWithoutProcesses, publisherKeys: [], platform: "darwin" });
    expect(code).toBe(1);
    const out = io.out.join("\n");
    expect(out).toContain("daemon: not running (connection refused)");
    expect(out).toContain("To fix:\n  - start the daemon: launchctl kickstart -k gui/$(id -u)/com.example.fardeskd");
  });
});
