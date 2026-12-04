import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { captureIo, runWithoutProcesses } from "../../test/support/cliConfig.js";
import { makeTempDir } from "../../test/support/env.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { runCli } from "./index.js";

const configPath = join(makeTempDir("fdu-cfg-"), "config.json");

/** An install folder whose `checkout` pointer names a folder with a real scripts/update.sh (a small real script). */
function install(script: string | null): { installDir: string; checkout: string } {
  const installDir = makeTempDir("fdu-install-");
  const checkout = makeTempDir("fdu-checkout-");
  if (script !== null) {
    mkdirSync(join(checkout, "scripts"));
    writeFileSync(join(checkout, "scripts", "update.sh"), script);
    chmodSync(join(checkout, "scripts", "update.sh"), 0o755);
  }
  writeFileSync(join(installDir, "checkout"), `${checkout}\n`);
  return { installDir, checkout };
}

async function run(argv: string[], installDir: string): Promise<{ code: number; out: string[]; err: string[] }> {
  const io = captureIo();
  const code = await runCli([...argv, "--config", configPath], io, { createOwned: createRealOwned, run: runWithoutProcesses, installDir });
  return { code, out: io.out, err: io.err };
}

describe("update", () => {
  it("runs the checkout's scripts/update.sh, passes the branch or tag, and relays its output lines", async () => {
    const { installDir, checkout } = install('echo "updating to ${1:-main}"\necho "a problem" >&2\nprintf "no newline" > "$(dirname "$0")/../seen"\n');
    const result = await run(["update", "v9.9.9"], installDir);
    expect(result.code).toBe(0);
    expect(result.out).toEqual(["updating to v9.9.9"]);
    expect(result.err).toEqual(["a problem"]);
    expect(readFileSync(join(checkout, "seen"), "utf8")).toBe("no newline");
  });

  it("names its own install folder to the script, so the script asks this daemon which keys it trusts", async () => {
    const { installDir } = install('echo "install=$FARDESK_INSTALL_DIR"\n');
    const result = await run(["update"], installDir);
    expect(result.code).toBe(0);
    expect(result.out).toEqual([`install=${installDir}`]);
  });

  it("passes no argument for the default branch and prints a last line without a newline", async () => {
    const { installDir } = install('printf "args=%s" "$#"');
    const result = await run(["update"], installDir);
    expect(result.code).toBe(0);
    expect(result.out).toEqual(["args=0"]);
  });

  it("exits 1 when the script fails", async () => {
    const { installDir } = install("echo failing >&2\nexit 3\n");
    const result = await run(["update"], installDir);
    expect(result.code).toBe(1);
    expect(result.err).toEqual(["failing"]);
  });

  it("exits 1 when the script is killed by a signal", async () => {
    const { installDir } = install("kill -9 $$\n");
    expect((await run(["update"], installDir)).code).toBe(1);
  });

  it("looks next to its own dist/ when no install folder is given: this source tree has no checkout pointer", async () => {
    const io = captureIo();
    expect(await runCli(["update", "--config", configPath], io, { createOwned: createRealOwned, run: runWithoutProcesses })).toBe(1);
    expect(io.err[0]).toContain("not made from a checkout");
  });

  it("says plainly when the install has no checkout pointer", async () => {
    const result = await run(["update"], makeTempDir("fdu-empty-"));
    expect(result.code).toBe(1);
    expect(result.err[0]).toContain("not made from a checkout");
  });

  it("says plainly when the checkout is gone", async () => {
    const { installDir } = install(null);
    const result = await run(["update"], installDir);
    expect(result.code).toBe(1);
    expect(result.err[0]).toContain("does not exist");
  });

  it("reports a script that cannot start", async () => {
    const { installDir } = install("exit 0\n");
    const io = captureIo({ PATH: "/nonexistent" });
    const code = await runCli(["update", "--config", configPath], io, { createOwned: createRealOwned, run: runWithoutProcesses, installDir });
    expect(code).toBe(1);
    expect(io.err[0]).toContain("could not run");
  });

  it("stops a script that runs past its deadline", async () => {
    const { installDir } = install("sleep 30\n");
    const io = captureIo();
    const code = await runCli(["update", "--config", configPath], io, { createOwned: createRealOwned, run: runWithoutProcesses, installDir, updateTimeoutMs: 200 });
    expect(code).toBe(1);
    expect(io.err[0]).toContain("did not finish within");
  });
});
