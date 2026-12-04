// The working folder of a new chat (#238): checked before any process starts, and a process that cannot start says
// whether its folder or its program is not there, never a bare "spawn codex ENOENT".
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { FardeskError } from "../core/errors.js";
import { spawnOwned } from "./bind.js";
import { programMissing, shortHome, startError, workFolder } from "./workFolder.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A home folder of its own with ~/code/app in it and a file ~/notes.txt. */
function fakeHome(): string {
  const home = makeTempDir("fd-home-");
  mkdirSync(join(home, "code", "app"), { recursive: true });
  writeFileSync(join(home, "notes.txt"), "not a folder");
  vi.stubEnv("HOME", home);
  return home;
}

/** What an error must be: a FardeskError with this code and exactly these words. */
const failure = (code: string, message: string): object => ({ name: "FardeskError", code, message });

const refusal = (cwd: string): FardeskError => {
  try {
    workFolder(cwd);
  } catch (error) {
    if (error instanceof FardeskError) return error;
  }
  throw new Error(`${cwd} was taken`);
};

describe("the working folder of a new chat", () => {
  it("is taken when it is a folder on this computer, with the home folder written out", () => {
    const home = fakeHome();
    expect(workFolder(join(home, "code", "app"))).toBe(join(home, "code", "app"));
    expect(workFolder("~/code/app")).toBe(join(home, "code", "app"));
    expect(workFolder("~")).toBe(home);
  });

  it("is refused as invalid_request when it does not exist, naming it the way the app shows it", () => {
    const home = fakeHome();
    const words = "The folder ~/gone/app does not exist on this computer. Pick a folder on this computer.";
    expect(refusal(join(home, "gone", "app"))).toMatchObject(failure("invalid_request", words));
    expect(refusal("~/gone/app").message).toBe(words);
    expect(refusal("/no/such/folder").message).toBe("The folder /no/such/folder does not exist on this computer. Pick a folder on this computer.");
  });

  it("is refused when it is a file, or not a full path", () => {
    fakeHome();
    expect(refusal("~/notes.txt")).toMatchObject(failure("invalid_request", "~/notes.txt is not a folder. Pick a folder on this computer."));
    expect(refusal("code/app").message).toBe('"code/app" is not a full path. Pick a folder on this computer.');
    expect(refusal("~other/app").message).toContain("is not a full path");
  });

  it("shortens only the home folder itself and what is inside it", () => {
    expect(shortHome("/Users/dev", "/Users/dev")).toBe("~");
    expect(shortHome("/Users/dev/code", "/Users/dev")).toBe("~/code");
    // A folder beside the home folder whose name only starts the same way is not inside it.
    expect(shortHome("/srv/work-else/code", "/srv/work")).toBe("/srv/work-else/code");
  });
});

describe("a process that cannot start", () => {
  const ended = async (command: string, cwd: string): Promise<number | null | Error> =>
    spawnOwned({ command, args: [], env: process.env, cwd, onLine: () => undefined }).exited;

  it("names the folder when the folder is the missing one, although the system says the program", async () => {
    const home = fakeHome();
    expect(await ended(process.execPath, join(home, "gone"))).toMatchObject(failure("invalid_request", "The folder ~/gone does not exist on this computer. Pick a folder on this computer."));
  });

  it("names the program when the folder is there", async () => {
    const home = fakeHome();
    const exit = await ended("fardesk-no-such-agent", join(home, "code", "app"));
    expect(exit).toMatchObject(failure("unsupported", programMissing("fardesk-no-such-agent")));
    expect(programMissing(join(home, "bin", "codex"))).toBe('The program "~/bin/codex" was not found on this computer. Install it, or put it on the PATH of the Fardesk service.');
  });

  it("keeps any other start error as it is", () => {
    const denied = Object.assign(new Error("spawn codex EACCES"), { code: "EACCES" });
    expect(startError(denied, { command: "codex", cwd: "/no/such/folder" })).toBe(denied);
  });
});
