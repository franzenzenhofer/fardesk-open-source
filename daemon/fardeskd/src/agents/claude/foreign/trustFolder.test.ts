import { lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { claudeConfigFile, trustFolder } from "./trustFolder.js";

const read = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

/** A folder that exists, as the phone's folder pick always is. */
function folder(name: string): string {
  const path = join(makeTempDir("fd-folder-"), name);
  mkdirSync(path);
  return path;
}

describe("claudeConfigFile", () => {
  it("is ~/.claude.json for the default home and <home>/.claude.json for any other", () => {
    expect(claudeConfigFile("/u/me/.claude", "/u/me")).toBe("/u/me/.claude.json");
    expect(claudeConfigFile("/u/me/.claude-team", "/u/me")).toBe("/u/me/.claude-team/.claude.json");
  });
});

describe("trustFolder", () => {
  it("marks the folder trusted and keeps every other setting and project entry", () => {
    const home = makeTempDir("fd-claude-home-");
    const work = folder("work");
    const file = join(home, ".claude.json");
    writeFileSync(file, JSON.stringify({ theme: "light", projects: { "/other": { hasTrustDialogAccepted: true }, [work]: { allowedTools: ["Bash"] } } }));
    expect(trustFolder(home, work, "/elsewhere")).toBe("added");
    expect(read(file)).toEqual({
      theme: "light",
      projects: { "/other": { hasTrustDialogAccepted: true }, [work]: { allowedTools: ["Bash"], hasTrustDialogAccepted: true } },
    });
    expect(trustFolder(home, `${work}/`, "/elsewhere")).toBe("already");
  });

  it("creates the config file when the home has none", () => {
    const home = makeTempDir("fd-claude-home-");
    const fresh = folder("new");
    expect(trustFolder(home, fresh, "/elsewhere")).toBe("added");
    expect(read(join(home, ".claude.json"))).toEqual({ projects: { [fresh]: { hasTrustDialogAccepted: true } } });
  });

  it("refuses a config file that is not a JSON object instead of overwriting it", () => {
    const home = makeTempDir("fd-claude-home-");
    writeFileSync(join(home, ".claude.json"), "[1]");
    expect(() => trustFolder(home, folder("x"), "/elsewhere")).toThrow("not a JSON object");
    expect(readFileSync(join(home, ".claude.json"), "utf8")).toBe("[1]");
    expect(readdirSync(home)).toEqual([".claude.json"]);
  });

  it("refuses a folder that does not exist or is a file, and writes nothing", () => {
    const home = makeTempDir("fd-claude-home-");
    const missing = join(makeTempDir("fd-folder-"), "gone");
    expect(() => trustFolder(home, missing, "/elsewhere")).toThrow(expect.objectContaining({ code: "invalid_request" }) as Error);
    const aFile = join(makeTempDir("fd-folder-"), "file.txt");
    writeFileSync(aFile, "x");
    expect(() => trustFolder(home, aFile, "/elsewhere")).toThrow(expect.objectContaining({ code: "invalid_request" }) as Error);
    expect(readdirSync(home)).toEqual([]);
  });

  it("writes through a symlinked config file: the link stays a link and its target gets the change", () => {
    const home = makeTempDir("fd-claude-home-");
    const store = makeTempDir("fd-dotfiles-");
    const target = join(store, "claude.json");
    writeFileSync(target, JSON.stringify({ theme: "dark" }));
    symlinkSync(target, join(home, ".claude.json"));
    const work = folder("linked");
    expect(trustFolder(home, work, "/elsewhere")).toBe("added");
    expect(lstatSync(join(home, ".claude.json")).isSymbolicLink()).toBe(true);
    expect(read(target)).toEqual({ theme: "dark", projects: { [work]: { hasTrustDialogAccepted: true } } });
  });
});
