// `fardeskd release-check [<release.tgz> <release-signature.json>]`: the daemon's own signature check for the install
// scripts (scripts/lib/signed-release.sh), so a script never checks a signature itself. The check is the plain Node
// module update/release-check.mjs, which a first install runs directly (no `npm ci`); this command is the same function
// with this daemon's own keys, config and version.
import { runReleaseCheck as run } from "../update/release-check.mjs";
import { NO_TRUSTED_KEY_LINE } from "../update/release-check.mjs";
import { readDaemonVersion } from "../service/machine.js";
import type { CommandContext } from "./types.js";

export { NO_TRUSTED_KEY_LINE };

export function runReleaseCheck(context: CommandContext): Promise<number> {
  const request = {
    files: context.args,
    configPath: context.configPath,
    expectVersion: context.expectVersion,
    allowOlder: context.allowOlder,
    ...(context.deps.publisherKeys === undefined ? {} : { publisherKeys: context.deps.publisherKeys }),
    ownVersion: readDaemonVersion,
  };
  return run(request, { stdout: (line) => { context.io.stdout(line); }, stderr: (line) => { context.io.stderr(line); } });
}
