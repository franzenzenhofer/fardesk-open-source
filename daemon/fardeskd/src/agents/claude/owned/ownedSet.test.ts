import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixturePath, makeTempDir } from "../../../../test/support/env.js";
import { neverStartingDeps } from "../../../../test/support/ownedDeps.js";
import { createOpener } from "./opener.js";
import { createOwnedSet } from "./ownedSet.js";
import type { OwnedSet } from "./ownedSet.js";
import type { RunningSession } from "./session.js";
import { createStateFile } from "./stateFile.js";

const FAKE_CLAUDE = fixturePath("..", "support", "fakeClaude.sh");
const open: RunningSession[] = [];

afterEach(async () => {
  for (const session of open.splice(0)) await session.close();
  delete process.env.FAKE_CLAUDE_LOG;
});

type Env = { dir: string; set: OwnedSet; read: () => { sessionId: string }[]; session: (id: string) => Promise<RunningSession> };

function env(): Env {
  const dir = makeTempDir("fd-ownedset-");
  process.env.FAKE_CLAUDE_LOG = join(dir, "started.log");
  const stateFile = createStateFile(join(dir, "owned.json"));
  const set = createOwnedSet(stateFile);
  const opener = createOpener(neverStartingDeps(dir, { claudeBinary: FAKE_CLAUDE }), set);
  const session = async (id: string): Promise<RunningSession> => {
    const started = await opener({ cwd: dir, home: dir, model: null, permissionMode: "default", extra: { resume: id }, knownId: id });
    open.push(started);
    return started;
  };
  return { dir, set, read: () => stateFile.read(), session };
}

const entryOf = (sessionId: string, dir: string): { sessionId: string; cwd: string; model: null } => ({ sessionId, cwd: dir, model: null });

describe("the owned set during a restore (M11)", () => {
  it("keeps the chats that are not back yet in every write, and lets a settled one go", async () => {
    const { dir, set, read, session } = env();
    set.beginRestore([entryOf("a", dir), entryOf("b", dir)]);
    set.add("a", { session: await session("a"), cwd: dir, model: null, home: dir });
    expect(read().map((entry) => entry.sessionId)).toEqual(["a", "b"]);
    set.add("c", { session: await session("c"), cwd: dir, model: null, home: dir });
    expect(read().map((entry) => entry.sessionId)).toEqual(["a", "c", "b"]);
    set.settleRestore("b");
    set.persist();
    expect(read().map((entry) => entry.sessionId)).toEqual(["a", "c"]);
  });

  it("does not write a frozen set, so a stop during the restore leaves the file as it was", async () => {
    const { dir, set, read, session } = env();
    set.add("a", { session: await session("a"), cwd: dir, model: null, home: dir });
    set.freeze();
    set.add("b", { session: await session("b"), cwd: dir, model: null, home: dir });
    expect(read().map((entry) => entry.sessionId)).toEqual(["a"]);
  });
});

describe("the owned set after /clear (#246)", () => {
  it("leads an old id to the chat it continues as, also over two clears; an id never cleared leads to itself", async () => {
    const { dir, set, session } = env();
    set.add("a", { session: await session("a"), cwd: dir, model: null, home: dir });
    set.rekey("a", "b");
    set.rekey("b", "c");
    expect([set.follow("a"), set.follow("b"), set.follow("c"), set.follow("other")]).toEqual(["c", "c", "c", "other"]);
    expect(set.has("c") && !set.has("a")).toBe(true);
  });
});

describe("the owned set and a second session under the same id (M10)", () => {
  it("refuses to overwrite a live entry, and the refused session ending does not remove the live one", async () => {
    const { dir, set, session } = env();
    const first = await session("a");
    const second = await session("a");
    set.add("a", { session: first, cwd: dir, model: null, home: dir });
    expect(() => { set.add("a", { session: second, cwd: dir, model: null, home: dir }); }).toThrow(expect.objectContaining({ code: "conflict" }) as Error);
    set.remove("a", second);
    expect(set.require("a").session).toBe(first);
    set.remove("a", first);
    expect(set.has("a")).toBe(false);
  });
});
