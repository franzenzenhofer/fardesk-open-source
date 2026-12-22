// Whether a terminal session may switch to "bypass permissions": Claude Code only allows it in a session that was started
// with one of its bypass options, and shows the choice in its plan dialog only there (read on 2.1.354).
import type { RunCommand } from "../../../config/bind.js";
import type { Logger } from "../../../core/log.js";

const BYPASS_OPTION = /(?:^|\s)(?:--(?:allow-)?dangerously-skip-permissions|--permission-mode[= ]bypassPermissions)(?=\s|$)/;

export type MayBypassDeps = { pidOf(sessionId: string): number | null; run: RunCommand; log: Logger };

/** False also when the process is unknown or cannot be read: the plan then offers auto mode, never more than the terminal does. */
export async function mayBypass(deps: MayBypassDeps, sessionId: string): Promise<boolean> {
  const pid = deps.pidOf(sessionId);
  if (pid === null) return false;
  try {
    return BYPASS_OPTION.test(await deps.run("ps", ["-ww", "-o", "command=", "-p", String(pid)]));
  } catch (error) {
    deps.log.warn("may_bypass_unknown", { sessionId, error: (error as Error).message });
    return false;
  }
}
