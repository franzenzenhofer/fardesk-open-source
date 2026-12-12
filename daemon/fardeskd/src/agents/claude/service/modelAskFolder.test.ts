// N-7 of the security review of 2026-12-01: the working folder of the one-shot model call had one fixed name in the
// system temp folder, and an existing folder of that name was taken as it was. On a computer where the temp folder is
// shared (Linux /tmp), another user could make it first. Now it is a fresh private folder with a name nobody can guess,
// still in the temp folder, so the session store keeps treating the helper as automation. Since #317 every call makes its
// own and removes it when it ends (modelAskDeadline.test.ts).
import { realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_ROOTS_ENV, isAutomationCwd } from "../sessions/automation.js";
import { makeHelperDir } from "./modelAsk.js";

const OLD_FIXED_NAME = "fardesk-model-ask";
const OWNER_ONLY = 0o700;

describe("the working folder of the one-shot model call (N-7)", () => {
  it("is a private folder of this user in the temp folder, with a name nobody can make first, and a new one for every call", () => {
    const folder = makeHelperDir();
    const next = makeHelperDir();
    try {
      expect(realpathSync(dirname(folder))).toBe(realpathSync(tmpdir()));
      expect(basename(folder)).not.toBe(OLD_FIXED_NAME);
      expect(basename(folder)).toMatch(/^fardesk-model-ask-[A-Za-z0-9]{6,}$/u);
      const facts = statSync(folder);
      expect(facts.isDirectory()).toBe(true);
      expect(facts.mode & 0o777).toBe(OWNER_ONLY);
      expect(facts.uid).toBe(process.getuid?.());
      expect(next).not.toBe(folder);
      expect(statSync(next).mode & 0o777).toBe(OWNER_ONLY);
      // With the real temp roots (the tests set another one), the helper stays automation: never listed, streamed or pushed.
      const saved = process.env[AUTOMATION_ROOTS_ENV];
      Reflect.deleteProperty(process.env, AUTOMATION_ROOTS_ENV);
      try {
        expect(isAutomationCwd(folder)).toBe(true);
      } finally {
        if (saved !== undefined) process.env[AUTOMATION_ROOTS_ENV] = saved;
      }
    } finally {
      rmSync(folder, { recursive: true });
      rmSync(next, { recursive: true });
    }
  });
});
