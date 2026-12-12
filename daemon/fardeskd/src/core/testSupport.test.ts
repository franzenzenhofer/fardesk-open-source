// The test support itself: the error helpers cannot pass without the error, a test daemon and a test home leave no
// temp folder behind, and a suite that needs a network address says so when it is skipped.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import { rejected, thrown } from "../../test/support/errors.js";
import { skipWithoutNetwork } from "../../test/support/networkNode.js";
import { FardeskError } from "./errors.js";

const refuse = (): never => {
  throw new FardeskError("forbidden", "no");
};

describe("thrown", () => {
  it("returns the FardeskError the action throws", () => {
    expect(thrown(refuse)).toMatchObject({ code: "forbidden", message: "no" });
  });

  it("fails when nothing is thrown, another error comes or the action is async", () => {
    expect(() => thrown(() => 1)).toThrow("expected a FardeskError, nothing was thrown");
    expect(() => thrown(() => { throw new Error("plain"); })).toThrow("expected a FardeskError, got: plain");
    expect(() => thrown(async () => Promise.reject(new FardeskError("conflict", "late")))).toThrow("use rejected()");
  });
});

describe("rejected", () => {
  it("returns the FardeskError of a promise or of a function that rejects or throws at once", async () => {
    expect((await rejected(Promise.reject(new FardeskError("conflict", "a")))).code).toBe("conflict");
    expect((await rejected(async () => Promise.reject(new FardeskError("not_found", "b")))).code).toBe("not_found");
    expect((await rejected(() => refuse())).code).toBe("forbidden");
  });

  it("fails when the call succeeds or rejects with another error", async () => {
    await expect(rejected(Promise.resolve(1))).rejects.toThrow("expected a FardeskError, the call succeeded");
    await expect(rejected(Promise.reject(new Error("plain")))).rejects.toThrow("expected a FardeskError, got: plain");
  });
});

describe("temp folders of the test support", () => {
  it("are gone after a test daemon closes: Claude home, state, tmux wrapper and fake osascript", async () => {
    const daemon = await startTestDaemon();
    const folders = [daemon.home.dir, daemon.config.stateDir, dirname(daemon.config.tmuxBinary), dirname(daemon.config.osascriptBinary)];
    expect(folders.every((folder) => existsSync(folder))).toBe(true);
    await daemon.close();
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  });

  it("is gone after a test home is disposed", () => {
    const home = createClaudeHome();
    home.addTranscript({ fixture: "01b-minimal-session" });
    home.dispose();
    expect(existsSync(home.dir)).toBe(false);
  });
});

describe("a suite that needs this computer's network address", () => {
  it("runs where there is one and says so loudly where it is skipped", () => {
    const lines: string[] = [];
    expect(skipWithoutNetwork("node binding", (line) => lines.push(line), "100.64.0.9")).toBe(false);
    expect(lines).toEqual([]);
    expect(skipWithoutNetwork("node binding", (line) => lines.push(line), null)).toBe(true);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('SKIPPED: "node binding"');
    expect(lines[0]).toContain("Tailscale security checks did not run");
  });
});
