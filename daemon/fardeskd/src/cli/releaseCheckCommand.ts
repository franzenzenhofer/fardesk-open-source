// `fardeskd release-check [<release.tgz> <release-signature.json>]`: the daemon's own signature check for the install
// scripts (scripts/lib/signed-release.sh), so a script never checks a signature itself. The keys are this daemon's:
// PUBLISHER_KEYS of its source plus update.trustedKeys of its config (no config yet: the source list alone).
import { existsSync } from "node:fs";
import { loadConfig } from "../config/config.js";
import { FardeskError } from "../core/errors.js";
import { readDaemonVersion } from "../service/machine.js";
import { checkReleaseFiles } from "../update/releaseCheck.js";
import { trustedKeysOf } from "../update/publisherKey.js";
import { EXIT_FAILURE, EXIT_NO_KEY, EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CommandContext } from "./types.js";

/** The one line the scripts print when nothing can be checked (they then install as before). */
export const NO_TRUSTED_KEY_LINE = "no publisher key is trusted on this computer (the key list in the source and update.trustedKeys are both empty)";

const configuredKeys = (path: string): string[] => (existsSync(path) ? loadConfig(path).update.trustedKeys : []);

export async function runReleaseCheck(context: CommandContext): Promise<number> {
  const { io } = context;
  const trusted = trustedKeysOf(configuredKeys(context.configPath), context.deps.publisherKeys);
  if (trusted.length === 0) {
    io.stdout(NO_TRUSTED_KEY_LINE);
    return EXIT_NO_KEY;
  }
  const [packagePath, signaturePath, extra] = context.args;
  if (packagePath === undefined) {
    io.stdout(`trusted publisher keys: ${trusted.map((key) => key.id).join(", ")}`);
    return EXIT_OK;
  }
  if (signaturePath === undefined || extra !== undefined) {
    io.stderr("usage: fardeskd release-check [<release.tgz> <release-signature.json>] [--expect-version <version>] [--allow-older]");
    return EXIT_USAGE;
  }
  const expectation = { ownVersion: readDaemonVersion(), expectVersion: context.expectVersion, allowOlder: context.allowOlder };
  try {
    const checked = await checkReleaseFiles({ packagePath, signaturePath }, trusted, expectation);
    io.stdout(`verified: version ${checked.version}, signed with trusted key ${checked.keyId}`);
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof FardeskError)) throw error;
    io.stderr(`refused: ${error.message}`);
    return EXIT_FAILURE;
  }
}
