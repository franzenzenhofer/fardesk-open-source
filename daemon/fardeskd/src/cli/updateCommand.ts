// `fardeskd update [branch-or-tag]`: updates this machine from the GitHub repository it was installed from.
// scripts/setup.sh writes the checkout's path next to dist/ ("checkout"); the command runs that checkout's
// scripts/update.sh (fetch, move to the newest commit or the tag, rebuild, reinstall the service). No package registry.
// While this daemon trusts a publisher key, the script installs only the signed package of that version instead of a
// build of the checkout (public/docs/RELEASE-SIGNING.md, "Install from the repository").
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runStreamed } from "../config/bind.js";
import { INSTALL_DIR } from "../update/paths.js";
import { EXIT_FAILURE, EXIT_OK } from "./types.js";
import type { CliIo, CommandContext } from "./types.js";

export const CHECKOUT_POINTER_FILE = "checkout";
export const INSTALL_DIR_ENV = "FARDESK_INSTALL_DIR";
const UPDATE_SCRIPT = "scripts/update.sh";
/** Fetch, `npm ci`, build and service swap: minutes on a slow machine, never forever. */
export const UPDATE_TIMEOUT_MS = 15 * 60 * 1000;

function pipeLines(stream: NodeJS.ReadableStream, write: (line: string) => void): void {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const text = rest + chunk;
    const cut = text.lastIndexOf("\n") + 1;
    for (const line of text.slice(0, cut).split("\n").slice(0, -1)) write(line);
    rest = text.slice(cut);
  });
  stream.on("end", () => {
    if (rest !== "") write(rest);
  });
}

type ScriptRun = { script: string; args: string[]; env: Record<string, string> };

async function runScript({ script, args, env: extra }: ScriptRun, io: CliIo, timeoutMs: number): Promise<number> {
  const attach = (stdout: NodeJS.ReadableStream, stderr: NodeJS.ReadableStream): void => {
    pipeLines(stdout, (line) => { io.stdout(line); });
    pipeLines(stderr, (line) => { io.stderr(line); });
  };
  const env = { ...process.env, ...io.env, ...extra };
  const result = await runStreamed({ command: "bash", args: [script, ...args], env, timeoutMs, attach });
  if (result instanceof Error) {
    io.stderr(`could not run ${script}: ${result.message}`);
    return EXIT_FAILURE;
  }
  return result ?? EXIT_FAILURE;
}

/** The checkout this install was made from, or null when the install has no pointer to one. */
function checkoutOf(installDir: string): string | null {
  const pointer = join(installDir, CHECKOUT_POINTER_FILE);
  return existsSync(pointer) ? readFileSync(pointer, "utf8").trim() : null;
}

export async function runUpdate(context: CommandContext): Promise<number> {
  const { io } = context;
  const installDir = context.deps.installDir ?? INSTALL_DIR;
  const checkout = checkoutOf(installDir);
  if (checkout === null) {
    io.stderr("this install was not made from a checkout of the repository: clone it and run `bash scripts/setup.sh` there once, then `fardeskd update` works");
    return EXIT_FAILURE;
  }
  const script = join(checkout, UPDATE_SCRIPT);
  if (!existsSync(script)) {
    io.stderr(`${script} does not exist: the checkout was moved or deleted; clone the repository again and run \`bash scripts/setup.sh\``);
    return EXIT_FAILURE;
  }
  const timeoutMs = context.deps.updateTimeoutMs ?? UPDATE_TIMEOUT_MS;
  // FARDESK_INSTALL_DIR: the script asks exactly this install's daemon which publisher keys it trusts (`release-check`).
  const run = { script, args: context.target === null ? [] : [context.target], env: { [INSTALL_DIR_ENV]: installDir } };
  const code = await runScript(run, io, timeoutMs);
  return code === 0 ? EXIT_OK : EXIT_FAILURE;
}
