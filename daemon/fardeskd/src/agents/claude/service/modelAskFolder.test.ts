// N-7 of the security review of 2026-12-01: the working folder of the one-shot model call had one fixed name in the
// system temp folder, and an existing folder of that name was taken as it was. On a computer where the temp folder is
// shared (Linux /tmp), another user could make it first. Now it is a fresh private folder with a name nobody can guess,
// still in the temp folder, so the session store keeps treating the helper as automation.
import { realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_ROOTS_ENV, isAutomationCwd } from "../sessions/automation.js";
import { helperDir } from "./modelAsk.js";

const OLD_FIXED_NAME = "fardesk-model-ask";
const OWNER_ONLY = 0o700;

describe("the working folder of the one-shot model call (N-7)", () => {
  it("is a private folder of this user in the temp folder, with a name nobody can make first, and the same for every call", () => {
    const folder = helperDir();
    expect(realpathSync(dirname(folder))).toBe(realpathSync(tmpdir()));
    expect(basename(folder)).not.toBe(OLD_FIXED_NAME);
    expect(basename(folder)).toMatch(/^fardesk-model-ask-[A-Za-z0-9]{6,}$/u);
    const facts = statSync(folder);
    expect(facts.isDirectory()).toBe(true);
    expect(facts.mode & 0o777).toBe(OWNER_ONLY);
    expect(facts.uid).toBe(process.getuid?.());
    expect(helperDir()).toBe(folder);
    // With the real temp roots (the tests set another one), the helper stays automation: never listed, streamed or pushed.
    const saved = process.env[AUTOMATION_ROOTS_ENV];
    Reflect.deleteProperty(process.env, AUTOMATION_ROOTS_ENV);
    try {
      expect(isAutomationCwd(folder)).toBe(true);
    } finally {
      if (saved !== undefined) process.env[AUTOMATION_ROOTS_ENV] = saved;
    }
  });

  it("makes a new private folder when the temp folder was cleaned under it", () => {
    const first = helperDir();
    rmSync(first, { recursive: true });
    const second = helperDir();
    expect(second).not.toBe(first);
    expect(statSync(second).mode & 0o777).toBe(OWNER_ONLY);
  });
});
