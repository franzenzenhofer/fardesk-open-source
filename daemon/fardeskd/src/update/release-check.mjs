// @ts-check
// `release-check [<release.tgz> <release-signature.json>] [--expect-version <v>] [--allow-older] [--config <file>]`: the
// signature check for the install scripts (scripts/lib/signed-release.sh), so a script never checks a signature itself.
// `fardeskd release-check` runs this same function. Run by plain `node` it needs no `npm ci`: it imports only node:
// modules. The keys are PUBLISHER_KEYS of this source plus update.trustedKeys of the config (no config yet: the source
// list alone). Exit codes: 0 verified (or keys listed), 1 refused, 2 usage, 3 no key is trusted (nothing is checked).
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkReleaseFiles } from "./releaseFiles.mjs";
import { PUBLISHER_KEYS, ReleaseRuleError, trustedKeysOf } from "./releaseKeys.mjs";

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;
/** This computer trusts no publisher key, so nothing was checked (the scripts then install as before). */
export const EXIT_NO_KEY = 3;

/** The one line the scripts print when nothing can be checked (they then install as before). */
export const NO_TRUSTED_KEY_LINE = "no publisher key is trusted on this computer (the key list in the source and update.trustedKeys are both empty)";
export const USAGE_LINE = "usage: fardeskd release-check [<release.tgz> <release-signature.json>] [--expect-version <version>] [--allow-older]";

const DEFAULT_CONFIG_RELATIVE = ".config/fardesk/config.json";
const OWN_PACKAGE = new URL("../../package.json", import.meta.url);

/**
 * @typedef {object} ReleaseCheckRequest
 * @property {readonly string[]} files The positional arguments: none (list the keys) or the package and its signature document.
 * @property {string} configPath
 * @property {string | null} expectVersion
 * @property {boolean} allowOlder
 * @property {readonly string[]} [publisherKeys] The publisher key lines of the source (default: PUBLISHER_KEYS); tests pass their own.
 * @property {() => string} [ownVersion] The version of the daemon that checks (default: its package.json).
 */

/** @typedef {{ stdout: (line: string) => void; stderr: (line: string) => void }} ReleaseCheckIo */

/** @returns {string} */
const ownPackageVersion = () => String(JSON.parse(readFileSync(OWN_PACKAGE, "utf8")).version);

/**
 * @param {string} path
 * @returns {string[]}
 */
function configuredKeys(path) {
  if (!existsSync(path)) return [];
  const keys = JSON.parse(readFileSync(path, "utf8"))?.update?.trustedKeys ?? [];
  if (!Array.isArray(keys) || keys.some((line) => typeof line !== "string")) throw new ReleaseRuleError("invalid_request", `update.trustedKeys in ${path} is not a list of key lines`);
  return keys;
}

/**
 * @param {ReleaseCheckRequest} request
 * @param {ReleaseCheckIo} io
 * @returns {Promise<number>}
 */
export async function runReleaseCheck(request, io) {
  let trusted;
  try {
    trusted = trustedKeysOf(configuredKeys(request.configPath), request.publisherKeys ?? PUBLISHER_KEYS);
  } catch (error) {
    if (!(error instanceof ReleaseRuleError)) throw error;
    io.stderr(`refused: ${error.message}`);
    return EXIT_FAILURE;
  }
  if (trusted.length === 0) {
    io.stdout(NO_TRUSTED_KEY_LINE);
    return EXIT_NO_KEY;
  }
  const [packagePath, signaturePath, extra] = request.files;
  if (packagePath === undefined) {
    io.stdout(`trusted publisher keys: ${trusted.map((key) => key.id).join(", ")}`);
    return EXIT_OK;
  }
  if (signaturePath === undefined || extra !== undefined) {
    io.stderr(USAGE_LINE);
    return EXIT_USAGE;
  }
  try {
    const expectation = { ownVersion: (request.ownVersion ?? ownPackageVersion)(), expectVersion: request.expectVersion, allowOlder: request.allowOlder };
    const checked = await checkReleaseFiles({ packagePath, signaturePath }, trusted, expectation);
    io.stdout(`verified: version ${checked.version}, signed with trusted key ${checked.keyId}`);
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof ReleaseRuleError)) throw error;
    io.stderr(`refused: ${error.message}`);
    return EXIT_FAILURE;
  }
}

/**
 * The command line of `node release-check.mjs`: the same words as `fardeskd release-check`.
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number>}
 */
async function main(argv, env) {
  const options = { config: { type: /** @type {const} */ ("string") }, "expect-version": { type: /** @type {const} */ ("string") }, "allow-older": { type: /** @type {const} */ ("boolean") } };
  const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  const configPath = values.config ?? env["FARDESK_CONFIG"] ?? join(homedir(), DEFAULT_CONFIG_RELATIVE);
  const io = { stdout: (/** @type {string} */ line) => process.stdout.write(`${line}\n`), stderr: (/** @type {string} */ line) => process.stderr.write(`${line}\n`) };
  return runReleaseCheck({ files: positionals, configPath, expectVersion: values["expect-version"] ?? null, allowOlder: values["allow-older"] === true }, io);
}

if (process.argv[1] !== undefined && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2), process.env).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`release-check: ${error instanceof Error ? error.message : "failed"}\n`);
      process.exitCode = EXIT_FAILURE;
    },
  );
}
