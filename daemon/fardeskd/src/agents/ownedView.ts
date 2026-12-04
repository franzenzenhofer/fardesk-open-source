// What the sources of the agents Fardesk can run itself (Codex, pi) share: what it knows about the chats it runs, and
// what the runner of those chats offers the adapter.
import type { NewSessionRequest } from "../contract/schema.js";
import type { AgentActions } from "./types.js";

/** What Fardesk itself knows of a chat it runs: exact, no guessing. */
export type OwnedState = "working" | "idle";

export type OwnedView = {
  /** "working": a turn of Fardesk's own is running; "idle": Fardesk drives the chat and none runs now; null: not a chat of Fardesk's. */
  state(sessionId: string): OwnedState | null;
  pid(sessionId: string): number | null;
};

/** Fardesk runs no chat here (not installed, or switched off): every chat is read only or was started in a terminal. */
export const NO_OWNED_CHATS: OwnedView = { state: () => null, pid: () => null };

/** What a runner of own chats offers: what the source shows of them, the pids it started, the actions, and its end. */
export type ChatRunner = {
  view: OwnedView;
  pids(): ReadonlySet<number>;
  /** The agent starts only chats it runs itself, so its start always answers with the plain session id. */
  actions: Required<Pick<AgentActions, "message" | "interrupt" | "end" | "resume">> & { start(request: NewSessionRequest): Promise<string> };
  close(): Promise<void>;
};
