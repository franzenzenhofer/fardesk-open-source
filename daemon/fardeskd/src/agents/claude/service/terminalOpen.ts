// A chat in a visible terminal window on this Mac (owner, 2026-11-24, feature "open-terminal"): an existing chat moves
// there (a chat this daemon runs is ended first, then resumed in the window), or a new chat starts there. In the window
// it is an ordinary terminal chat: the hooks still bring it to the phone.
import type { Config } from "../../../config/config.js";
import type { NewSessionRequest, PermissionMode } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { oncePerKey } from "../../../core/inFlight.js";
import type { Logger } from "../../../core/log.js";
import type { Ghostty } from "../foreign/ghostty.js";
import { canOpenTerminal, terminalCommand } from "../foreign/openTerminal.js";
import type { TerminalChat, TerminalCommand } from "../foreign/openTerminal.js";
import { trustFolder } from "../foreign/trustFolder.js";
import { requireKnownModel } from "./modelSwitch.js";
import { firstMessage, newChatId, waitUntilListed } from "./newChat.js";
import type { ListedWait } from "./newChat.js";
import { startHome } from "../owned/homes.js";
import { resumeMode, startMode } from "../owned/mode.js";
import type { ModeDeps } from "../owned/mode.js";
import { knownPermissionMode } from "../sessions/permissionMode.js";
import type { SessionRecord } from "../../../sessions/store.js";
import type { AgentSessions } from "../../types.js";
import type { OwnedRunner } from "../owned/types.js";

export const OPEN_TERMINAL_FEATURE = "open-terminal";

export type TerminalOpenParts = {
  config: Config;
  core: { store: AgentSessions; owned: OwnedRunner };
  /** Opens the tab (Ghostty's AppleScript); a test daemon uses a fake osascript. */
  ghostty: Pick<Ghostty, "open">;
  log: Logger;
  /** Whether this machine can open a terminal tab; a test hands in its own answer. */
  available?: (() => boolean) | undefined;
  /** How long and how often a new chat is looked for in the list; a test shortens it. */
  listedWait?: Pick<ListedWait, "waitMs" | "pollMs"> | undefined;
};

export type TerminalOpen = {
  /** Moves the chat into a new terminal window. `conflict` while it already runs in another terminal. */
  openSession: (sessionId: string) => Promise<{ sessionId: string }>;
  /**
   * Starts a new chat in a new terminal window; resolves with the id it was started with. The model goes on claude's
   * command line as the value of --model, so only a model this machine lists is taken (SEC-06, F17), before a tab opens.
   */
  startSession: (request: NewSessionRequest) => Promise<{ sessionId: string }>;
};

const UNAVAILABLE = "this computer needs macOS with Ghostty to open a terminal window";
const NOT_LISTED = "Claude did not start in the terminal window on the computer: look at that window there";

/** The chat's record and whether this daemon runs it; one that runs in a terminal already is `conflict`. */
function movable(core: TerminalOpenParts["core"], sessionId: string): { record: SessionRecord; owned: boolean } {
  const record = core.store.get(sessionId);
  const owned = core.owned.isOwned(sessionId);
  if (!owned && record.summary.status !== "ended") throw new FardeskError("conflict", "this chat already runs in a terminal on the computer");
  return { record, owned };
}

/**
 * The tab did not open after the chat this daemon ran was ended for it: the chat runs here again, so the move costs
 * nothing (#315). When even that fails, the answer says both.
 */
async function bringBack(core: TerminalOpenParts["core"], sessionId: string, failure: unknown): Promise<void> {
  const why = failure instanceof Error ? failure.message : String(failure);
  try {
    await core.owned.resume(sessionId);
  } catch (resumeError) {
    throw new FardeskError("internal", `the terminal window did not open (${why}), and the chat could not be resumed here either: ${(resumeError as Error).message}`);
  } finally {
    core.store.refresh();
  }
}

/** A tab to open: its folder, the chat and the command it runs. */
type Launch = { cwd: string; chat: TerminalChat; command: TerminalCommand };

/**
 * Moves the chat into a tab. What can fail before the tab (the home, claude's path) is done first, then a chat this
 * daemon runs is ended (the list shows that at once, as after every owned action); a tab that then fails to open
 * resumes it here (#315).
 */
async function moveToTab(core: TerminalOpenParts["core"], sessionId: string, prepare: (record: SessionRecord) => Promise<Launch>, openTab: (launch: Launch) => Promise<void>): Promise<void> {
  const { record, owned } = movable(core, sessionId);
  const launch = await prepare(record);
  if (owned) {
    await core.owned.stop(sessionId);
    core.store.refresh();
  }
  try {
    await openTab(launch);
  } catch (error) {
    if (owned) await bringBack(core, sessionId, error);
    throw error;
  }
}

/** A new terminal chat needs a terminal app here and a model this machine lists (SEC-06, F17). */
function assertStartable(available: () => boolean, models: readonly string[], request: NewSessionRequest): void {
  if (!available()) throw new FardeskError("unsupported", UNAVAILABLE);
  requireKnownModel(models, request.model);
}

/** Builds the command of a tab and opens it; `modeDeps` decide the permission mode claude starts in. */
type Launcher = {
  modeDeps: ModeDeps;
  prepare: (cwd: string, claudeHome: string, permissionMode: PermissionMode, chat: TerminalChat) => Promise<Launch>;
  openTab: (launch: Launch) => Promise<void>;
};

function launcherOf({ config, ghostty, log }: TerminalOpenParts): Launcher {
  return {
    modeDeps: { permissionMode: config.owned.permissionMode, allowBypass: config.owned.allowBypass, log },
    prepare: async (cwd, claudeHome, permissionMode, chat) => ({ cwd, chat, command: await terminalCommand({ claudeHome, claudeBinary: config.claudeBinary, permissionMode, chat }) }),
    async openTab({ cwd, chat, command }): Promise<void> {
      const terminalId = await ghostty.open(cwd, command.command, command.env);
      log.info("terminal_opened", { sessionId: chat.sessionId, kind: chat.kind, terminalId });
    },
  };
}

/** The tab that resumes an existing chat: in its folder, under its Claude home, in its last permission mode. */
const resumeLaunch = (parts: TerminalOpenParts, launcher: Launcher, sessionId: string) => async (record: SessionRecord): Promise<Launch> => {
  const home = record.home ?? parts.config.claudeHomes[0]?.path;
  if (home === undefined) throw new FardeskError("internal", "no Claude home is configured on this machine");
  return launcher.prepare(record.summary.cwd, home, resumeMode(launcher.modeDeps, knownPermissionMode(record.permissionMode)), { kind: "resume", sessionId });
};

async function startInTab(parts: TerminalOpenParts, launcher: Launcher, request: NewSessionRequest, sessionId: string): Promise<{ sessionId: string }> {
  const home = startHome(parts.config.claudeHomes, request.home).path;
  const trust = trustFolder(home, request.cwd);
  parts.log.info("terminal_folder_trust", { sessionId, trust });
  const chat: TerminalChat = { kind: "new", sessionId, prompt: firstMessage(request), model: request.model, ...(request.worktree ? { worktree: true as const } : {}) };
  await launcher.openTab(await launcher.prepare(request.cwd, home, startMode(launcher.modeDeps, request.permissionMode), chat));
  await waitUntilListed(sessionId, { sessions: parts.core.store, ...parts.listedWait }, NOT_LISTED);
  return { sessionId };
}

export function createTerminalOpen(parts: TerminalOpenParts): TerminalOpen {
  const { config, core } = parts;
  const available = parts.available ?? ((): boolean => canOpenTerminal());
  const launcher = launcherOf(parts);
  // One open or start per chat at a time (#315): a retried request or a double tap gets the first call's answer
  // instead of a second tab, where a second claude would write the same transcript.
  const once = oncePerKey<{ sessionId: string }>();
  return {
    async openSession(sessionId): Promise<{ sessionId: string }> {
      if (!available()) throw new FardeskError("unsupported", UNAVAILABLE);
      return once(sessionId, async () => {
        await moveToTab(core, sessionId, resumeLaunch(parts, launcher, sessionId), launcher.openTab);
        return { sessionId };
      });
    },
    async startSession(request): Promise<{ sessionId: string }> {
      assertStartable(available, config.models, request);
      const sessionId = newChatId(core.store, request);
      return once(sessionId, async () => startInTab(parts, launcher, request, sessionId));
    },
  };
}
