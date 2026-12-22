// What fardeskd does with the hook events Claude Code posts to its Unix socket.
import type { HookEvent } from "../hooks/payload.js";
import type { HookReply } from "../hooks/receiver.js";
import type { OwnedRunner } from "../owned/types.js";
import type { Broker } from "../../../permissions/broker.js";
import { LEGACY_HOOK_WAIT_SECONDS } from "../hooks/command.js";
import { toHookOutput } from "../hooks/hookReply.js";
import { EXIT_PLAN_MODE } from "../../../permissions/describe.js";
import type { Notifier } from "../../../push/notifier.js";
import type { SessionStore } from "../../../sessions/store.js";
import type { Logger } from "../../../core/log.js";
import type { TypableTrigger } from "./typable.js";

const NO_REPLY: HookReply = { output: null };
const MS_PER_SECOND = 1000;

export type HookHandlerDeps = {
  broker: Broker;
  owned: Pick<OwnedRunner, "isOwned">;
  store: Pick<SessionStore, "refresh" | "poll">;
  typable: Pick<TypableTrigger, "refresh">;
  notifier: Pick<Notifier, "done" | "handOff">;
  /** Whether this session was started with bypass allowed; asked only for a plan. */
  mayBypass(sessionId: string): Promise<boolean>;
  log: Logger;
};

async function askBroker(deps: HookHandlerDeps, event: HookEvent, closed: AbortSignal): Promise<HookReply> {
  const { toolName, toolInput, cwd, sessionId } = event;
  if (toolName === undefined || cwd === undefined) {
    deps.log.warn("hook_permission_request_incomplete", { sessionId });
    return NO_REPLY;
  }
  // Never wait longer than the hook itself: when its curl gives up first, the request would end without a hand-off.
  const maxWaitMs = (event.waitSeconds ?? LEGACY_HOOK_WAIT_SECONDS) * MS_PER_SECOND;
  const bypass = toolName === EXIT_PLAN_MODE ? { mayBypass: await deps.mayBypass(sessionId) } : {};
  const handle = deps.broker.ask({ sessionId, toolName, toolInput, cwd, maxWaitMs, ...bypass });
  const cancel = (): void => { deps.broker.cancelRequest(sessionId, handle.requestId); };
  // The hook connection may already be closed (dialog answered in the terminal): then no listener would ever fire.
  if (closed.aborted) cancel();
  else closed.addEventListener("abort", cancel, { once: true });
  const answer = await handle.answer;
  // The broker gave up waiting: Claude Code now shows its own dialog in the terminal. Say so once.
  if (answer.state === "expired" && answer.timedOut === true) deps.notifier.handOff(sessionId, handle.activity);
  return { output: toHookOutput(answer, { toolName, toolInput, suggestions: event.permissionSuggestions }) };
}

/** The session closed: whatever the phone was asked cannot be answered any more. */
function dropRequests(deps: HookHandlerDeps, sessionId: string): void {
  if (!deps.owned.isOwned(sessionId)) deps.broker.cancelSession(sessionId);
}

/** A new session should show its composer now, not at the next typable poll. Fire and forget: the poll is the safety net. */
function refreshTypable(deps: HookHandlerDeps): void {
  deps.typable.refresh().catch((error: unknown) => {
    deps.log.warn("typable_refresh_failed", { error: (error as Error).message });
  });
}

export function createHookHandler(deps: HookHandlerDeps): (event: HookEvent, closed: AbortSignal) => Promise<HookReply> {
  return async (event, closed): Promise<HookReply> => {
    switch (event.hookEventName) {
      case "PermissionRequest":
        return deps.owned.isOwned(event.sessionId) ? NO_REPLY : askBroker(deps, event, closed);
      case "Stop":
        deps.notifier.done({ sessionId: event.sessionId, lastAssistantMessage: event.lastAssistantMessage ?? null });
        deps.store.poll();
        return NO_REPLY;
      case "SessionEnd":
        dropRequests(deps, event.sessionId);
        deps.store.refresh();
        return NO_REPLY;
      case "SessionStart":
        deps.store.refresh();
        refreshTypable(deps);
        return NO_REPLY;
      default:
        return NO_REPLY;
    }
  };
}
