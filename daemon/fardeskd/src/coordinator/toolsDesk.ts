// The tools that make the Coordinator a coordinator: give work to the right chat, know everything about one chat or one
// computer in a single call, hear when a chat is done, and remember. They read the live lists first (fleet.ts), so most of
// them need one request to one computer at most.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Machine } from "../contract/schema.js";
import { FardeskError, errorMessage } from "../core/errors.js";
import type { ColdLimits } from "../permissions/coldRule.js";
import { describeMachine } from "../service/machineNames.js";
import { chatReport } from "./chatReport.js";
import type { Diary } from "./diary.js";
import { chatLink, machineIn, titleOf } from "./fleet.js";
import type { Chat, Fleet, FleetMachine } from "./fleet.js";
import type { Memory } from "./memory.js";
import { PENDING_SCAN_ROWS } from "./openRequest.js";
import { chatLine } from "./overview.js";
import { isSpoken, spokenRows } from "./spoken.js";
import { answer, machine, sessionId } from "./toolKit.js";
import type { ToolList } from "./toolKit.js";
import type { CoordinatorBackend } from "./types.js";
import type { Watches } from "./watches.js";
import { choiceFromChats, choiceFromFolders, projectHomes } from "./work.js";
import type { WorkChoice, WorkPlace } from "./work.js";

export type Desk = { backend: CoordinatorBackend; fleet: Fleet; pause: ColdLimits; now: () => number; diary: Diary; memory: Memory; watches: Watches };
type DeskTool = (desk: Desk) => ToolList[number];

const FOLDERS_PER_MACHINE = 5;
const HISTORY = { maxChars: 600, totalChars: 6_000 };

function chatIn(fleet: readonly FleetMachine[], wanted: string, id: string): Chat {
  const home = machineIn(fleet, wanted);
  const session = home.sessions.find((candidate) => candidate.id === id);
  if (session === undefined) throw new FardeskError("not_found", `no chat ${id} in the list of ${describeMachine(home)}; search_sessions finds older ones`);
  return { machine: home.name, session };
}

const readChat: DeskTool = ({ backend, fleet, pause, now }) =>
  tool("read_chat", "Everything about one chat in one call: state, size, model, tasks, what it waits for (with requestId), its last steps and its last messages in full words. Costs the chat itself no tokens. Use it before you say what a chat is doing, or why it is stuck.", { machine, sessionId }, async (args) =>
    answer(async () => {
      const chat = chatIn(fleet(), args.machine, args.sessionId);
      return chatReport(chatLine(chat.machine, chat.session, pause, now()), chat, await backend.activities(chat.machine, chat.session.id, PENDING_SCAN_ROWS));
    }));

/** The live lists first; only a project none of them knows is searched for on the disks. */
async function choose({ backend, fleet, pause, now }: Desk, project: string, only: string | undefined): Promise<WorkChoice> {
  const machines = only === undefined ? fleet() : [machineIn(fleet(), only)];
  const known = choiceFromChats(machines, project, pause, now());
  if (known.kind !== "none") return known;
  const online = machines.filter((candidate) => candidate.online);
  const asked = await Promise.allSettled(online.map(async (home) => ({ machine: home, folders: (await backend.findFolders(home.name, project, FOLDERS_PER_MACHINE)).folders })));
  const choice = choiceFromFolders(asked.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])), project);
  const failed = asked.find((result) => result.status === "rejected");
  // "There is no such project" would be a guess while a computer did not answer.
  if (choice.kind === "none" && failed !== undefined) throw failed.reason;
  return choice;
}

const homesWords = (homes: readonly WorkPlace[]): string => homes.map(({ machine: name, cwd }) => `${cwd} on ${name}`).join(", ");

type Work = { task: string; model: string | null; agent: string | undefined; newChat: boolean };

/** Carries the choice out, and says who has the work, where and why. */
async function handOver({ backend, fleet }: Desk, project: string, choice: WorkChoice, { task, model, agent, newChat }: Work): Promise<string> {
  if (choice.kind === "several") return `Nothing was started: "${project}" fits several projects (${choice.projects.join(", ")}). Ask the owner which one.`;
  if (choice.kind === "none") return `Nothing was started: no chat and no folder is called "${project}". For a new project start a chat with spawn_session in the folder the projects live in (${homesWords(projectHomes(fleet()))}) and tell it to make the project folder first.`;
  if (choice.kind === "chat" && !newChat) {
    const { machine: name, session } = choice.chat;
    await backend.sendMessage(name, session.id, task);
    return `Sent to the open chat ${chatLink(name, session.id, titleOf(session))} on ${name}: ${choice.why}.`;
  }
  const { place, why } = choice.kind === "chat" ? { place: { machine: choice.chat.machine, cwd: choice.chat.session.cwd }, why: "a new chat was asked for" } : choice;
  const id = await backend.spawnSession(place.machine, { cwd: place.cwd, prompt: task, model, worktree: false, ...(agent === undefined ? {} : { agent }) });
  return `Started a new chat ${chatLink(place.machine, id, project)} on ${place.machine} in ${place.cwd}: ${why}.`;
}

const giveWork: DeskTool = (desk) =>
  tool(
    "give_work",
    "Give a piece of work to the chat that should do it. Fardesk chooses: an open chat of the project that is free, warm and small, else a new chat in the project's folder on the computer that has it (a busy, very large or long idle chat would cost more tokens). Answers with a link to the chat and the reason. Asks nothing and waits for nothing.",
    {
      task: z.string().min(1).describe("The owner's wish in full words, as a prompt for the chat that does it, with everything the owner said about it before"),
      project: z.string().min(1).describe("The name of the project or its folder, or the whole folder path"),
      machine: z.string().min(1).optional().describe("Only when the owner named a computer"),
      newChat: z.boolean().default(false).describe("true when the owner wants a new chat, or the topic has nothing to do with what the open chat does"),
      model: z.string().min(1).optional().describe("Only when the owner named a model"),
      agent: z.string().min(1).optional().describe("Only when the owner named a coding agent"),
    },
    async ({ task, project, machine: only, newChat, model, agent }) => answer(async () => handOver(desk, project, await choose(desk, project, only), { task, model: model ?? null, agent, newChat })),
  );

const loadWords = (load: Machine["load"]): string[] =>
  load === undefined ? [] : [`load ${load.perCore.toFixed(2)} per core${load.perCore >= 1 ? " (busy)" : ""}`, `${String(Math.round(load.diskFreeGB))} GB of disk free`];

async function computerLine(backend: CoordinatorBackend, home: FleetMachine): Promise<string> {
  const count = (status: string): number => home.sessions.filter((session) => session.status === status).length;
  if (!home.online) return `${describeMachine(home)}: not reachable`;
  const facts = await backend.machineFacts(home.name).catch(errorMessage);
  const words = typeof facts === "string" ? [`did not answer: ${facts}`] : [`Fardesk ${facts.version}`, ...loadWords(facts.load)];
  return `${describeMachine(home)}: online, ${[...words, `${String(count("working"))} chats working`, `${String(count("waiting"))} waiting`, `${String(count("idle"))} idle`].join(", ")}`;
}

const computerState: DeskTool = ({ backend, fleet }) =>
  tool("computer_state", "How the owner's computers are doing: reachable or not, load, free disk space, Fardesk version, how many chats work and wait there. All computers, or one.", { machine: machine.optional() }, async (args) =>
    answer(async () => (await Promise.all((args.machine === undefined ? fleet() : [machineIn(fleet(), args.machine)]).map(async (home) => computerLine(backend, home)))).join("\n")));

const tellWhenDone: DeskTool = ({ fleet, watches }) =>
  tool("tell_when_done", "Fardesk watches a chat and wakes you with a note once it is done, waits for the owner or stopped; then tell the owner in one or two sentences what came out (read_chat). Use it when the owner wants to hear about it, then stop: never wait or look again yourself.", { machine, sessionId }, async (args) =>
    answer(async () => {
      const chat = chatIn(fleet(), args.machine, args.sessionId);
      watches.add(chat);
      return Promise.resolve(`watching "${titleOf(chat.session)}"`);
    }));

const searchHistory: DeskTool = ({ diary }) =>
  tool("search_history", "Finds what the owner and you said earlier in this chat, also long ago: every message that holds all the words, newest ones when there are many.", { text: z.string().min(1) }, async (args) =>
    answer(async () => {
      const words = args.text.toLowerCase().split(/\s+/);
      const rows = diary.rows().map(({ activity }) => activity).filter((activity) => isSpoken(activity) && words.every((word) => activity.text.toLowerCase().includes(word)));
      return Promise.resolve(rows.length === 0 ? "nothing found" : spokenRows(rows, HISTORY).join("\n"));
    }));

const remember: DeskTool = ({ memory }) =>
  tool("remember", "Writes one short line into your memory at once. Only when the owner asks you to remember something: everything else Fardesk notes by itself.", { text: z.string().min(1) }, async (args) =>
    answer(async () => Promise.resolve(`remembered: ${memory.remember(args.text).text}`)));

const forgetNote: DeskTool = ({ memory }) =>
  tool("forget_note", "Deletes a line from your memory, when the owner asks for it or it is wrong.", { text: z.string().min(1).describe("The line, or words only this line has") }, async (args) =>
    answer(async () => {
      const wanted = args.text.toLowerCase();
      const found = memory.notes().filter(({ text }) => text.toLowerCase().includes(wanted));
      const [note] = found;
      if (note === undefined || found.length > 1) throw new FardeskError("invalid_request", found.length === 0 ? "no line of the memory has these words" : `these lines have the words, name one of them: ${found.map(({ text }) => text).join(" / ")}`);
      memory.forget(note.id);
      return Promise.resolve(`forgotten: ${note.text}`);
    }));

export const deskTools = (desk: Desk): ToolList => [giveWork, readChat, computerState, tellWhenDone, searchHistory, remember, forgetNote].map((make) => make(desk));
