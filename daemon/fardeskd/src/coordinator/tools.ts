// The coordinator tools as an in-process MCP server. Each one is a thin call into the backend.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { OWN_SERVER_NAME } from "../agents/ownServer.js";
import { DEFAULT_FOLDER_LIMIT, DEFAULT_SCAN_ROOTS, MAX_FOLDER_LIMIT, describeScanRoots } from "../folders/search.js";
import { answer, machine, sessionId } from "./toolKit.js";
import type { ToolFactory, ToolList } from "./toolKit.js";
import { reportBug } from "./toolsBugReport.js";
import { deskTools } from "./toolsDesk.js";
import type { Desk } from "./toolsDesk.js";
import { readFailure } from "./toolsFailure.js";
import { manageTools } from "./toolsManage.js";
import type { CoordinatorBackend } from "./types.js";

const DEFAULT_ACTIVITY_LIMIT = 20;
const MAX_ACTIVITY_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 30;
const MAX_LIST_LIMIT = 200;
const MAX_TITLE_CHARS = 80;
const MAX_BODY_CHARS = 300;

const listSessions: ToolFactory = (backend) =>
  tool(
    "list_sessions",
    "List coding-agent sessions (Claude Code, Codex, ...) of this machine and every linked machine as compact rows (machine, id, title, agent, can, status, waitingFor, summary, updatedAt; and family, name and emoji when the chat has one: chats with the same family belong to one project; dismissed: true on a wait at the computer the owner dismissed from his phone: it still waits, but does not need him, do not count it among the chats that need him), waiting first, then working, idle, ended, newest first. can lists what a session allows now (message, interrupt, end, resume, clear, ...): check it before you act, an action a session lacks is refused. The answer also gives each machine's total session count (count), whether it is linked or reachable, the coding agents it has and what each can do (agents), and how many rows matched (matching) when more than limit match.",
    {
      machine: z.string().min(1).optional().describe("Only this machine"),
      status: z.enum(["working", "waiting", "idle", "ended"]).optional(),
      limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
    },
    async (args) => answer(async () => JSON.stringify(await backend.listSessions({ machine: args.machine ?? null, status: args.status ?? null, limit: args.limit }))),
  );

const readActivity: ToolFactory = (backend) =>
  tool(
    "read_activity",
    "Read the last activity rows of one session as short text lines, oldest first.",
    { machine, sessionId, limit: z.number().int().min(1).max(MAX_ACTIVITY_LIMIT).default(DEFAULT_ACTIVITY_LIMIT) },
    async (args) => answer(async () => (await backend.readActivity(args.machine, args.sessionId, args.limit)).join("\n")),
  );

const sendMessage: ToolFactory = (backend) =>
  tool(
    "send_message",
    "Send a prompt to a session as if the user typed it. Only sessions whose can lists message (owned by Fardesk or in a terminal that accepts them) can be reached; a read only session answers unsupported.",
    { machine, sessionId, text: z.string().min(1) },
    async (args) =>
      answer(async () => {
        await backend.sendMessage(args.machine, args.sessionId, args.text);
        return "sent";
      }),
  );

const spawnSession: ToolFactory = (backend) =>
  tool(
    "spawn_session",
    "Start a new coding-agent session in a folder on a machine. agent names which one (an id from the machine's agents in list_sessions; it must be able to start); default: the machine's main agent. Returns the new session id.",
    { machine, cwd: z.string().min(1), prompt: z.string().min(1), model: z.string().min(1).optional(), worktree: z.boolean().optional(), agent: z.string().min(1).optional() },
    async (args) =>
      answer(async () => {
        const request = { cwd: args.cwd, prompt: args.prompt, model: args.model ?? null, worktree: args.worktree ?? false, ...(args.agent === undefined ? {} : { agent: args.agent }) };
        return `started session ${await backend.spawnSession(args.machine, request)}`;
      }),
  );

const stopSession: ToolFactory = (backend) =>
  tool(
    "stop_session",
    "Interrupt the turn a session is currently running. The session stays open and can be messaged again.",
    { machine, sessionId },
    async (args) =>
      answer(async () => {
        await backend.stopSession(args.machine, args.sessionId);
        return "stopped";
      }),
  );

const findFolders: ToolFactory = (backend) =>
  tool(
    "find_folders",
    `Find folders on a machine whose name contains the query (case-insensitive): recently used folders first, then git repos and folders under the machine's scan roots (folders.scanRoots in its config.json; default: ${describeScanRoots(DEFAULT_SCAN_ROOTS)}). Returns one path per line, marked recent when it was used lately. Use it to resolve a loosely named folder before spawn_session.`,
    {
      machine,
      query: z.string().min(1),
      limit: z.number().int().min(1).max(MAX_FOLDER_LIMIT).default(DEFAULT_FOLDER_LIMIT),
    },
    async (args) =>
      answer(async () => {
        const { folders } = await backend.findFolders(args.machine, args.query, args.limit);
        if (folders.length === 0) return `no folder on ${args.machine} matches "${args.query}"`;
        return folders.map((folder) => (folder.recent ? `${folder.path} (recent)` : folder.path)).join("\n");
      }),
  );

const notifyPhone: ToolFactory = (backend) =>
  tool(
    "notify_phone",
    "Send a push notification to the owner's phone(s) registered on this daemon. Tapping it opens this coordinator session.",
    { title: z.string().min(1).max(MAX_TITLE_CHARS), body: z.string().min(1).max(MAX_BODY_CHARS) },
    async (args) => answer(async () => `sent to ${await backend.notifyPhone(args.title, args.body)} devices`),
  );

export function coordinatorTools(backend: CoordinatorBackend): ToolList {
  return [listSessions, readActivity, sendMessage, spawnSession, stopSession, findFolders, notifyPhone, readFailure, reportBug, ...manageTools].map((factory) => factory(backend));
}

export function createCoordinatorServer(desk: Desk): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: OWN_SERVER_NAME, tools: [...deskTools(desk), ...coordinatorTools(desk.backend)] });
}
