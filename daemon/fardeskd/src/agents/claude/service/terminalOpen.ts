// A chat in a visible terminal window on this Mac (owner, 2026-11-24, feature "open-terminal"): an existing chat moves
// there (a chat this daemon runs is ended first, then resumed in the window), or a new chat starts there. In the window
// it is an ordinary terminal chat: the hooks still bring it to the phone.
import type { Config } from "../../../config/config.js";
import type { NewSessionRequest, PermissionMode } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import type { Logger } from "../../../core/log.js";
import type { Ghostty } from "../foreign/ghostty.js";
import { canOpenTerminal, terminalCommand } from "../foreign/openTerminal.js";
import type { TerminalChat } from "../foreign/openTerminal.js";
import { trustFolder } from "../foreign/trustFolder.js";
import { requireKnownModel } from "./modelSwitch.js";
import { firstMessage, newChatId, waitUntilListed } from "./newChat.js";
import type { ListedWait } from "./newChat.js";
import { startHome } from "../owned/homes.js";
import { resumeMode, startMode } from "../owned/mode.js";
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

/** The chat's record once nothing holds it: a chat this daemon runs is ended first (the list shows that at once, as
 * after every owned action); one that runs in a terminal already is `conflict`. */
async function releaseForTerminal(core: TerminalOpenParts["core"], sessionId: string): Promise<SessionRecord> {
  const record = core.store.get(sessionId);
  const owned = core.owned.isOwned(sessionId);
  if (!owned && record.summary.status !== "ended") throw new FardeskError("conflict", "this chat already runs in a terminal on the computer");
  if (owned) {
    await core.owned.stop(sessionId);
    core.store.refresh();
  }
  return record;
}

/** A new terminal chat needs a terminal app here and a model this machine lists (SEC-06, F17). */
function assertStartable(available: () => boolean, models: readonly string[], request: NewSessionRequest): void {
  if (!available()) throw new FardeskError("unsupported", UNAVAILABLE);
  requireKnownModel(models, request.model);
}

export function createTerminalOpen(parts: TerminalOpenParts): TerminalOpen {
  const { config, core, ghostty, log } = parts;
  const available = parts.available ?? ((): boolean => canOpenTerminal());
  const modeDeps = { permissionMode: config.owned.permissionMode, allowBypass: config.owned.allowBypass, log };
  const launch = async (cwd: string, claudeHome: string, permissionMode: PermissionMode, chat: TerminalChat): Promise<void> => {
    const { command, env } = await terminalCommand({ claudeHome, claudeBinary: config.claudeBinary, permissionMode, chat });
    const terminalId = await ghostty.open(cwd, command, env);
    log.info("terminal_opened", { sessionId: chat.sessionId, kind: chat.kind, terminalId });
  };
  return {
    async openSession(sessionId): Promise<{ sessionId: string }> {
      if (!available()) throw new FardeskError("unsupported", UNAVAILABLE);
      const record = await releaseForTerminal(core, sessionId);
      const home = record.home ?? config.claudeHomes[0]?.path;
      if (home === undefined) throw new FardeskError("internal", "no Claude home is configured on this machine");
      await launch(record.summary.cwd, home, resumeMode(modeDeps, knownPermissionMode(record.permissionMode)), { kind: "resume", sessionId });
      return { sessionId };
    },
    async startSession(request): Promise<{ sessionId: string }> {
      assertStartable(available, config.models, request);
      const sessionId = newChatId(core.store, request);
      const home = startHome(config.claudeHomes, request.home).path;
      const trust = trustFolder(home, request.cwd);
      log.info("terminal_folder_trust", { sessionId, trust });
      await launch(request.cwd, home, startMode(modeDeps, request.permissionMode), { kind: "new", sessionId, prompt: firstMessage(request), model: request.model, ...(request.worktree ? { worktree: true as const } : {}) });
      await waitUntilListed(sessionId, { sessions: core.store, ...parts.listedWait }, NOT_LISTED);
      return { sessionId };
    },
  };
}
