// Who gets a piece of work, when a watched chat is told about, and the tools that use both.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCAL_NAME, PEER_NAME, linkedPairSuite, runOf } from "../../test/support/coordinator.js";
import type { ToolText } from "../../test/support/coordinator.js";
import { makeTempDir } from "../../test/support/env.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import type { SessionSummary } from "../contract/schema.js";
import { withoutCoordinator } from "./chatId.js";
import { DIARY_FILE, openDiary } from "./diary.js";
import { chatLink, machineIn } from "./fleet.js";
import type { FleetMachine } from "./fleet.js";
import { MEMORY_FILE, openMemory } from "./memory.js";
import { deskTools } from "./toolsDesk.js";
import { createWatches } from "./watches.js";
import { choiceFromChats, choiceFromFolders, projectHomes } from "./work.js";

const NOW = Date.parse("2026-12-23T09:00:00.000Z");
const PAUSE = { ask: true, afterMinutes: 60, minTokens: 50_000 };
const iso = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const base = sessionSummaryFixtures["working"];
if (base === undefined) throw new Error("fixture missing");

const FREE = { status: "idle", background: 0, contextTokens: 30_000, cacheExpiresAt: iso(30), lastTurnAt: iso(-5), capabilities: ["read", "message"] } as const;
const chat = (id: string, cwd: string, over: Partial<SessionSummary> = {}): SessionSummary => ({ ...base, title: `Chat ${id}`, summary: "", ...FREE, capabilities: [...FREE.capabilities], updatedAt: iso(-5), id, cwd, ...over });
const machine = (name: string, sessions: SessionSummary[], online = true): FleetMachine => ({ name, online, sessions });
const choose = (fleet: FleetMachine[], project: string): ReturnType<typeof choiceFromChats> => choiceFromChats(fleet, project, PAUSE, NOW);

describe("who gets the work", () => {
  it("takes the newest open chat of the project that is free, warm and small", () => {
    const fleet = [machine("studio", [chat("old", "/work/shop", { updatedAt: iso(-50) }), chat("new", "/work/shop")]), machine("laptop", [chat("other", "/work/blog")])];
    expect(choose(fleet, "shop")).toMatchObject({ kind: "chat", chat: { machine: "studio", session: { id: "new" } } });
  });

  it.each([
    ["is busy", { status: "working" }],
    ["is busy", { background: 2 }],
    ["is large", { contextTokens: 300_000 }],
    ["after the long pause", { contextTokens: 90_000, cacheExpiresAt: iso(-60), lastTurnAt: iso(-120) }],
    ["takes no messages", { capabilities: ["read"] }],
    ["no chat of this project is open", { status: "ended" }],
  ] as [string, Partial<SessionSummary>][])("starts a new chat in the same folder when the open one %s", (why, over) => {
    const choice = choose([machine("studio", [chat("a", "/work/shop", over)])], "shop");
    expect(choice).toMatchObject({ kind: "folder", place: { machine: "studio", cwd: "/work/shop" } });
    expect(choice.kind === "folder" && choice.why).toContain(why);
  });

  it("starts in the repository, not in a worktree of an old chat, and takes the very name before a longer one", () => {
    const fleet = [machine("studio", [chat("a", "/work/shop/.claude/worktrees/fix-1", { status: "ended" }), chat("b", "/work/shop-admin")])];
    expect(choose(fleet, "Shop")).toMatchObject({ kind: "folder", place: { cwd: "/work/shop" } });
    expect(choose(fleet, "shop admin")).toMatchObject({ kind: "chat", chat: { session: { id: "b" } } });
    expect(choose(fleet, "/work/shop-admin/")).toMatchObject({ kind: "chat", chat: { session: { id: "b" } } });
  });

  it("names the projects when the words fit more than one, and never uses a computer that is away", () => {
    expect(choose([machine("studio", [chat("a", "/work/web-shop"), chat("b", "/work/web-blog")])], "web")).toEqual({ kind: "several", projects: ["web-shop", "web-blog"] });
    expect(choose([machine("studio", [chat("a", "/work/shop")], false)], "shop")).toEqual({ kind: "none" });
  });

  it("finds a folder without a chat: one used before first, then the computer with less to do", () => {
    const busy = machine("studio", [chat("x", "/work/x", { status: "working" })]);
    const free = machine("laptop", []);
    const folder = (recent: boolean): { path: string; recent: boolean }[] => [{ path: "/work/shop", recent }];
    expect(choiceFromFolders([{ machine: busy, folders: folder(false) }, { machine: free, folders: folder(false) }], "shop")).toMatchObject({ kind: "folder", place: { machine: "laptop" } });
    expect(choiceFromFolders([{ machine: busy, folders: folder(true) }, { machine: free, folders: folder(false) }], "shop")).toMatchObject({ kind: "folder", place: { machine: "studio" } });
    expect(choiceFromFolders([], "shop")).toEqual({ kind: "none" });
  });

  it("knows where new projects belong", () => {
    expect(projectHomes([machine("studio", [chat("a", "/work/shop"), chat("b", "/work/blog"), chat("c", "/other/x")]), machine("empty", [])])).toEqual([{ machine: "studio", cwd: "/work" }]);
  });
});

describe("a watched chat", () => {
  const watched = (): { watches: ReturnType<typeof createWatches>; path: string; clock: { at: number } } => {
    const path = join(makeTempDir("fd-watch-"), MEMORY_FILE);
    const clock = { at: NOW };
    return { watches: createWatches(openMemory(path, () => new Date(clock.at)), () => clock.at), path, clock };
  };
  const working = chat("a", "/work/shop", { status: "working" });

  it("is told about once, when it is done, also after a restart", () => {
    const { watches, path, clock } = watched();
    watches.add({ machine: "studio", session: working });
    expect(watches.due([machine("studio", [working])])).toEqual([]);
    const again = createWatches(openMemory(path, () => new Date(clock.at)), () => clock.at);
    expect(again.due([machine("studio", [chat("a", "/work/shop")])])).toEqual(['The chat "Chat a" on studio is done.']);
    expect(again.due([machine("studio", [chat("a", "/work/shop")])])).toEqual([]);
  });

  it("may begin its work a moment later", () => {
    const { watches, clock } = watched();
    watches.add({ machine: "studio", session: chat("a", "/work/shop") });
    expect(watches.due([machine("studio", [chat("a", "/work/shop")])])).toEqual([]);
    clock.at += 100_000;
    expect(watches.due([machine("studio", [chat("a", "/work/shop")])])).toHaveLength(1);
  });

  it("says that it waits, stopped or is gone, and nothing while its computer is away", () => {
    const { watches } = watched();
    const add = (): void => { watches.add({ machine: "studio", session: working }); };
    add();
    expect(watches.due([machine("studio", [], false)])).toEqual([]);
    expect(watches.due([machine("studio", [chat("a", "/work/shop", { status: "waiting", waitingFor: "permission" })])])[0]).toContain("waits for the owner");
    add();
    expect(watches.due([machine("studio", [chat("a", "/work/shop", { status: "ended" })])])[0]).toContain("stopped");
    add();
    expect(watches.due([machine("studio", [])])[0]).toContain("not in the list any more");
  });
});

describe("a link and a computer's name", () => {
  it("opens the chat with one tap, whatever the names hold", () => {
    expect(chatLink("Big one", "a/b", "Fix [the] shop")).toBe("[Fix the shop](fardesk://chat/Big%20one/a%2Fb)");
  });

  it("takes the configured and the shown name", () => {
    const fleet = [{ ...machine("studio", []), displayName: "Big one" }];
    expect(["studio", "big ONE", "Big one (studio)"].map((name) => machineIn(fleet, name).name)).toEqual(["studio", "studio", "studio"]);
    expect(() => machineIn(fleet, "laptop")).toThrow("unknown machine laptop; known machines: Big one (studio)");
  });
});

describe("the desk tools on two real daemons", () => {
  const suite = linkedPairSuite();

  function desk(): { run: (name: string, args: Record<string, unknown>) => Promise<ToolText>; sent: string[] } {
    const dir = makeTempDir("fd-desk-");
    const sent: string[] = [];
    // What would start or message a real chat is written down; everything else is the real backend.
    const backend = {
      ...suite.backend,
      sendMessage: async (on: string, id: string, text: string): Promise<void> => { sent.push(`${on} ${id}: ${text}`); return Promise.resolve(); },
      spawnSession: async (on: string, { cwd, prompt }: { cwd: string; prompt: string }): Promise<string> => { sent.push(`${on} new in ${cwd}: ${prompt}`); return Promise.resolve("new-id"); },
    };
    const lists = (): FleetMachine[] => [machine(LOCAL_NAME, withoutCoordinator(suite.pair.local.services.sessions())), machine(PEER_NAME, withoutCoordinator(suite.pair.peer.services.sessions())), machine("away", [], false)];
    const diary = openDiary(join(dir, DIARY_FILE), { warn: (): void => undefined });
    diary.add([{ piece: "p", activity: { id: "u1", ts: iso(-60), kind: "user", text: "The shop runs on Studio" } }]);
    const memory = openMemory(join(dir, MEMORY_FILE), () => new Date(NOW));
    const tools = deskTools({ backend, fleet: lists, pause: PAUSE, now: () => NOW, diary, memory, watches: createWatches(memory, () => NOW) });
    return { run: async (name, args) => runOf(tools, name, args), sent };
  }

  it("read_chat gives the whole picture of a chat on another computer", async () => {
    const { text } = await desk().run("read_chat", { machine: PEER_NAME, sessionId: suite.pair.peerSessionId });
    expect(text).toContain(`id ${suite.pair.peerSessionId}`);
    expect(text).toContain("Last messages, oldest first:");
    expect(text).toMatch(/ Owner: .+\n.* Chat: /s);
    expect(await desk().run("read_chat", { machine: PEER_NAME, sessionId: "nope" })).toMatchObject({ isError: true });
  });

  it("give_work starts a chat in the project's folder and answers with its link", async () => {
    const { run, sent } = desk();
    const cwd = suite.pair.peer.services.sessions().find(({ id }) => id === suite.pair.peerSessionId)?.cwd ?? "";
    const { text } = await run("give_work", { task: "Write the tests", project: cwd, machine: PEER_NAME, newChat: true });
    expect(sent).toEqual([`${PEER_NAME} new in ${cwd}: Write the tests`]);
    expect(text).toContain(`(fardesk://chat/${PEER_NAME}/new-id)`);
  });

  it("give_work starts nothing for an unknown project and says where projects live", async () => {
    const { run, sent } = desk();
    expect((await run("give_work", { task: "x", project: "zz-nothing-zz", newChat: false })).text).toContain("Nothing was started");
    expect(sent).toEqual([]);
  });

  it("computer_state names every computer, with its load, and the one that is away", async () => {
    const lines = (await desk().run("computer_state", {})).text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(new RegExp(`^${PEER_NAME}: online, Fardesk .+ load \\d+\\.\\d\\d per core.+ GB of disk free`));
    expect(lines[2]).toBe("away: not reachable");
  });

  it("search_history, remember and forget_note work on the chat's own past", async () => {
    const { run } = desk();
    expect((await run("search_history", { text: "studio SHOP" })).text).toContain("Owner: The shop runs on Studio");
    expect((await run("search_history", { text: "blog" })).text).toBe("nothing found");
    await run("remember", { text: "Answer in short sentences." });
    expect((await run("forget_note", { text: "short" })).text).toBe("forgotten: Answer in short sentences.");
    expect(await run("forget_note", { text: "short" })).toMatchObject({ isError: true });
  });

  it("tell_when_done takes the chat into the watch list", async () => {
    expect((await desk().run("tell_when_done", { machine: PEER_NAME, sessionId: suite.pair.peerSessionId })).text).toContain("watching");
  });
});
