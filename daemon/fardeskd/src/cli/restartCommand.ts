// The command that starts or restarts the daemon of this computer, for `status` and `chats`.
import { homedir } from "node:os";
import type { CommandContext } from "./types.js";
import { findServices } from "./uninstallService.js";

/** The service manager does it, so it also completes when the caller ends with the daemon. */
export function restartCommand(context: CommandContext): string {
  const service = findServices(context.io.env["HOME"] ?? homedir(), context.deps.platform ?? process.platform)[0];
  if (service === undefined) return "fardeskd serve";
  return service.manager === "launchd" ? `launchctl kickstart -k gui/$(id -u)/${service.name}` : `systemctl --user restart ${service.name}`;
}
