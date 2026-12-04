// The family of every chat (#242): one key per project, stable across a restart, joined by the chats made from a chat.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { makeTempDir } from "../../test/support/env.js";
import { quietStoreDeps } from "../../test/support/storeDeps.js";
import { FAMILY_KEY_PATTERN } from "../contract/family.js";
import type { SessionSummary } from "../contract/schema.js";
import { createFamilyStore } from "./familyStore.js";
import { createSessionStore } from "./store.js";

/** Projects by folder: `/p/app/...` is the project `/p/app`, `/p/site` is `/p/site`, `/home` is a catch-all folder. */
const rootOf = (cwd: string): string | null => (cwd.startsWith("/p/app") ? "/p/app" : cwd.startsWith("/p/site") ? "/p/site" : null);
const statePath = (): string => join(makeTempDir(), "state", "families.json");

const CHATS = [
  { id: "app-1", cwd: "/p/app" },
  { id: "app-2", cwd: "/p/app/daemon" },
  { id: "site-1", cwd: "/p/site" },
  { id: "home-1", cwd: "/home" },
];
const ids = CHATS.map((chat) => chat.id);

function familiesAfterStart(path: string, chats = CHATS): Record<string, string | null> {
  const store = createFamilyStore(path, rootOf);
  store.assign(chats, chats.map((chat) => chat.id));
  return Object.fromEntries(chats.map((chat) => [chat.id, store.familyOf(chat.id)]));
}

describe("the family of a chat", () => {
  it("is one opaque key per project, none in a catch-all folder", () => {
    const families = familiesAfterStart(statePath());
    expect(families["app-1"]).toMatch(FAMILY_KEY_PATTERN);
    expect(families["app-2"]).toBe(families["app-1"]);
    expect(families["site-1"]).toMatch(FAMILY_KEY_PATTERN);
    expect(families["site-1"]).not.toBe(families["app-1"]);
    expect(families["home-1"]).toBeNull();
    expect(JSON.stringify(families)).not.toContain("/p/");
  });

  it("stays the same after a restart, and differs on another machine (another seed)", () => {
    const path = statePath();
    const first = familiesAfterStart(path);
    expect(familiesAfterStart(path)).toEqual(first);
    expect(familiesAfterStart(statePath())["app-1"]).not.toBe(first["app-1"]);
  });

  it("is written owner-only", () => {
    const path = statePath();
    familiesAfterStart(path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("of a fork is the family of the chat it came from, also when its folder says otherwise, and after a restart", () => {
    const path = statePath();
    const store = createFamilyStore(path, rootOf);
    store.assign(CHATS, ids);
    store.derived("fork1", "app-1");
    expect(store.familyOf("fork1")).toBe(store.familyOf("app-1"));
    // The fork is listed a moment later, in another folder; it keeps the family of its parent.
    const withFork = [...CHATS, { id: "fork1", cwd: "/p/site" }];
    store.assign(withFork, withFork.map((chat) => chat.id));
    expect(store.familyOf("fork1")).toBe(store.familyOf("app-1"));
    const restarted = familiesAfterStart(path, withFork);
    expect(restarted["fork1"]).toBe(restarted["app-1"]);
  });

  it("of a chat made from a chat without a family is none", () => {
    const store = createFamilyStore(statePath(), rootOf);
    store.assign(CHATS, ids);
    store.derived("fork2", "home-1");
    store.assign([...CHATS, { id: "fork2", cwd: "/home" }], [...ids, "fork2"]);
    expect(store.familyOf("fork2")).toBeNull();
  });

  it("of a chat that is gone is forgotten", () => {
    const store = createFamilyStore(statePath(), rootOf);
    store.assign(CHATS, ids);
    store.assign(CHATS.slice(1), ids.slice(1));
    expect(store.familyOf("app-1")).toBeNull();
    expect(store.familyOf("app-2")).toMatch(FAMILY_KEY_PATTERN);
  });

  it("reaches the summaries of a real session store; a chat without a family has no family field", () => {
    const home = createClaudeHome();
    try {
      for (const id of ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]) home.addTranscript({ fixture: "01-simple-session", sessionId: id });
      const listed = (rootOfFolder: (cwd: string) => string | null): SessionSummary[] => {
        const store = createSessionStore(quietStoreDeps(home.dir, { families: createFamilyStore(statePath(), rootOfFolder) }));
        try {
          return store.list();
        } finally {
          store.close();
        }
      };
      const [first, second] = listed((cwd) => cwd);
      expect(first?.family).toMatch(FAMILY_KEY_PATTERN);
      expect(second?.family).toBe(first?.family);
      expect(listed(() => null).every((session) => !("family" in session))).toBe(true);
    } finally {
      home.dispose();
    }
  });

  it("fails loudly on a corrupt file", () => {
    const path = statePath();
    familiesAfterStart(path);
    const saved = JSON.parse(readFileSync(path, "utf8")) as { seed: string };
    writeFileSync(path, JSON.stringify({ seed: saved.seed, members: { x: "/p/app" } }));
    expect(() => createFamilyStore(path, rootOf)).toThrow(/family store/);
  });
});
