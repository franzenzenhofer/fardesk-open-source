// The PATH of the user's login shell: read between markers from noisy output, asked once and kept for some minutes, and
// a shell that hangs, fails or prints nonsense never fails anything. The shells here are small stand-in scripts, never
// the login shell of the person running the tests.
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { LOGIN_PATH_SCRIPT, askShell, createLoginPath, parseLoginPath } from "./loginPath.js";
import type { ShellAsk } from "./loginPath.js";

const START = "__FARDESK_LOGIN_PATH_START__";
const END = "__FARDESK_LOGIN_PATH_END__";
const framed = (path: string): string => `\n${START}${path}${END}\n`;
/** Room for a shell to start on a loaded machine, where the answer (not the speed) is what a test checks. */
const SLOW_START_MS = 15_000;

/** A stand-in shell: a script that ignores its arguments, or runs the script it is handed with /bin/sh. */
function shell(body: string): string {
  const path = join(makeTempDir("fd-login-shell-"), "shell");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("reading the PATH out of what the shell printed", () => {
  it("takes the PATH between the markers, whatever the profile printed around it", () => {
    const noisy = [
      "Last login: Tue Dec  2 09:00:00 on ttys001",
      "\u001b[1;32mWelcome back!\u001b[0m fortune: the marker is not here",
      "zsh: command not found: thefuck",
      framed("/Users/dev/.local/bin:/opt/homebrew/bin:/usr/bin:/bin"),
      "logout",
    ].join("\n");
    expect(parseLoginPath(noisy)).toBe("/Users/dev/.local/bin:/opt/homebrew/bin:/usr/bin:/bin");
  });

  it("keeps only absolute folders, and takes the last complete pair", () => {
    expect(parseLoginPath(framed(".:bin:/usr/bin::/bin"))).toBe("/usr/bin:/bin");
    expect(parseLoginPath(`${framed("/old")}${framed("/new")}`)).toBe("/new");
  });

  it("has no PATH without both markers, with a line break inside, or with nothing absolute", () => {
    for (const output of ["", "no markers at all", `${START}/usr/bin`, `/usr/bin${END}`, framed("/usr/bin\n/bin"), framed("relative:bin"), framed(""), `${END}/x${START}`]) {
      expect(parseLoginPath(output)).toBeNull();
    }
  });
});

describe("asking a shell", () => {
  it("runs the script through the shell with -l -i -c and reads its PATH", async () => {
    const sh = shell('shift 3\nexec /bin/sh -c "$1"');
    const output = await askShell(sh, ["-l", "-i", "-c", LOGIN_PATH_SCRIPT], 5000);
    expect(parseLoginPath(output)).toBe(parseLoginPath(framed(process.env["PATH"] ?? "")));
  });

  it("answers nothing, within the deadline, for a shell that hangs, and kills it", async () => {
    const started = Date.now();
    expect(await askShell(shell("echo started; sleep 30"), [], 300)).toBe("");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  // What is checked here is the answer, not the speed (the test above checks the deadline): the deadline only has to be
  // long enough for a shell to start on a loaded machine (a full gate run starved it past 2 s, 2026-12-08).
  it("answers nothing for a shell that cannot start, and whatever it printed for one that fails", async () => {
    expect(await askShell(join(makeTempDir(), "no-shell"), [], SLOW_START_MS)).toBe("");
    expect(parseLoginPath(await askShell(shell(`printf '${framed("/x/bin")}'; exit 3`), [], SLOW_START_MS))).toBe("/x/bin");
  });
});

describe("the kept answer", () => {
  function counting(answers: string[]): { ask: ShellAsk; asked: () => number } {
    let asked = 0;
    return { ask: (): Promise<string> => { asked += 1; return Promise.resolve(answers.shift() ?? ""); }, asked: () => asked };
  }

  it("asks once, shares one ask between callers, and keeps the answer until it is old", async () => {
    const clock = { now: 0 };
    const shellCalls = counting([framed("/first"), framed("/second")]);
    const login = createLoginPath({ shell: () => "/bin/sh", ask: shellCalls.ask, now: () => clock.now, ttlMs: 1000 });
    expect(await Promise.all([login.fresh(), login.fresh()])).toEqual(["/first", "/first"]);
    expect(shellCalls.asked()).toBe(1);
    clock.now = 999;
    expect(await login.fresh()).toBe("/first");
    expect(login.cached()).toBe("/first");
    clock.now = 1000;
    expect(await login.fresh()).toBe("/second");
    expect(shellCalls.asked()).toBe(2);
  });

  it("never waits in cached(): before the first answer it is null and the shell is asked in the background", async () => {
    const shellCalls = counting([framed("/bin-of-the-profile")]);
    const login = createLoginPath({ ask: shellCalls.ask, shell: () => "/bin/sh" });
    expect(login.cached()).toBeNull();
    expect(await login.fresh()).toBe("/bin-of-the-profile");
    expect(shellCalls.asked()).toBe(1);
    expect(login.cached()).toBe("/bin-of-the-profile");
  });

  it("keeps a missing answer for a shorter time, and a shell that throws is a missing answer", async () => {
    const clock = { now: 0 };
    let asked = 0;
    const ask: ShellAsk = () => { asked += 1; return asked === 1 ? Promise.reject(new Error("boom")) : Promise.resolve(framed("/later")); };
    const login = createLoginPath({ shell: () => "/bin/sh", ask, now: () => clock.now, ttlMs: 10_000, failedTtlMs: 100 });
    expect(await login.fresh()).toBeNull();
    clock.now = 50;
    expect(await login.fresh()).toBeNull();
    expect(asked).toBe(1);
    clock.now = 100;
    expect(await login.fresh()).toBe("/later");
  });

  it("asks the shell it is given with the marker script and a short deadline", async () => {
    const calls: { shell: string; args: readonly string[]; timeoutMs: number }[] = [];
    const ask: ShellAsk = (sh, args, timeoutMs) => { calls.push({ shell: sh, args, timeoutMs }); return Promise.resolve(""); };
    await createLoginPath({ shell: () => "/usr/local/bin/fish", ask }).fresh();
    expect(calls).toEqual([{ shell: "/usr/local/bin/fish", args: ["-l", "-i", "-c", LOGIN_PATH_SCRIPT], timeoutMs: 3000 }]);
  });
});
