import { describe, expect, it } from "vitest";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { sessionSummarySchema } from "../contract/schema.js";
import type { SessionSummary } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { createLogger } from "../core/log.js";
import { BATCH_LIMIT, FAILED_RETRY_MS, NAMER_SYSTEM_PROMPT, NAME_MAX_CHARS, NAME_ONE_SYSTEM_PROMPT, chatsToName, createChatNamer, familyFacts, namingPrompt, parseNames, withFamilyRule } from "./chatNames.js";
import type { ChatNamerDeps } from "./chatNames.js";

const base = sessionSummarySchema.parse(sessionSummaryFixtures.working);
const DAY_MS = 86_400_000;
const chat = (id: string, title: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  ...base,
  id,
  title,
  cwd: `/work/${title}`,
  label: { name: null, color: null, pinned: false, image: null },
  updatedAt: `2026-11-20T10:0${id.length % 10}:00.000Z`,
  ...overrides,
});
const named = (name: string): SessionSummary["label"] => ({ name, color: null, pinned: false, image: null });

describe("which chats get a name", () => {
  it("are the unnamed chats: those that share their shown title (case and spaces aside) first, marked as shared", () => {
    const sessions = [chat("ccc", "website"), chat("a", "fardesk"), chat("bb", "Fardesk "), chat("dddd", "notes", { label: named("fardesk") })];
    const found = chatsToName(sessions);
    expect(found.filter((entry) => entry.shared).map((entry) => entry.session.id).sort()).toEqual(["a", "bb"]);
    expect(found.map((entry) => entry.session.id).at(-1)).toBe("ccc");
    expect(found.at(-1)?.shared).toBe(false);
  });

  it("never include a chat that has a name, the user's or an automatic one", () => {
    const sessions = [chat("a", "fardesk", { label: named("Export bug") }), chat("bb", "fardesk", { label: { ...named("Export bug"), nameSource: "auto" } })];
    expect(chatsToName(sessions)).toEqual([]);
  });

  it("judges a chat with a title of its own too, without the must-rename mark", () => {
    expect(chatsToName([chat("a", "one"), chat("bb", "two")]).map((entry) => entry.shared)).toEqual([false, false]);
  });
});

describe("the prompt and the answer", () => {
  it("numbers the chats on one short line each", () => {
    const prompt = namingPrompt([
      { title: "fardesk", shared: true, folder: "fardesk", firstMessage: "fix the\n export   bug", latest: "Ran the tests" },
      { title: "zsh", shared: false, folder: "fardesk", firstMessage: "x".repeat(500), latest: "" },
    ]);
    const lines = prompt.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("1. title: fardesk (must rename) | folder: fardesk | first message: fix the export bug | latest: Ran the tests");
    expect(lines[1]).toContain("2. title: zsh | folder: fardesk");
    expect(lines[1]?.length).toBeLessThan(280);
  });

  it("marks the chats of one family alike and lists the names their family already has (#242)", () => {
    const family = "5e1f0c9a3b7d2e48";
    const sessions = [
      chat("a", "zsh", { family }),
      chat("bb", "fardesk", { family }),
      chat("ccc", "site", { family: "0123456789abcdef" }),
      chat("dddd", "old", { family, label: named("Project: mobile") }),
      chat("eeeee", "x", { label: named("Other: thing") }),
    ];
    const kin = familyFacts(sessions.slice(0, 3), sessions);
    expect(kin.map((facts) => facts.family)).toEqual(["A", "A", "B"]);
    expect(kin[0]?.familyNames).toEqual(["Project: mobile"]);
    expect(kin[2]?.familyNames).toEqual([]);
    expect(familyFacts([chat("f", "no family")], sessions)).toEqual([{}]);
    const line = namingPrompt([{ title: "zsh", shared: false, folder: "app", firstMessage: "hi", latest: "", ...kin[0] }]);
    expect(line).toBe('1. title: zsh | folder: app | family: A (names: "Project: mobile") | first message: hi | latest: ');
    // The rule is in the prompt only when a listed chat has a family: always there, it made the model rename titles that fit.
    const inFamily = [{ title: "zsh", shared: false, folder: "app", firstMessage: "hi", latest: "", ...kin[0] }];
    const alone = [{ title: "zsh", shared: false, folder: "app", firstMessage: "hi", latest: "" }];
    expect(withFamilyRule(NAMER_SYSTEM_PROMPT, inFamily)).toContain("chats with the same family mark belong to one project");
    expect(withFamilyRule(NAME_ONE_SYSTEM_PROMPT, inFamily)).toContain("a kept title stays null");
    expect(withFamilyRule(NAMER_SYSTEM_PROMPT, alone)).toBe(NAMER_SYSTEM_PROMPT);
    expect(NAMER_SYSTEM_PROMPT).not.toContain("family");
  });

  it("takes null as the verdict that a title fits and stays", () => {
    expect(parseNames('[null, "Push relay", null]', 3)).toEqual([null, "Push relay", null]);
    expect(parseNames("[null, null]", 2)).toEqual([null, null]);
    expect(parseNames('["Same", null, "same"]', 3)).toBeNull();
  });

  it("takes exactly one different, usable name per chat, also from an answer with words around the array", () => {
    expect(parseNames('Here you go: ["Export bug", "Push relay"]', 2)).toEqual(["Export bug", "Push relay"]);
    expect(parseNames(`["${"n".repeat(90)}", "b"]`, 2)?.[0]).toHaveLength(NAME_MAX_CHARS);
    for (const bad of ["no array", '["only one"]', '["same", "Same"]', '["ok", ""]', '["ok", 3]', "[broken", '{"a":1}']) {
      expect(parseNames(bad, 2)).toBeNull();
    }
  });
});

/** `failure`: the next ask rejects with it (the model could not be reached), once. */
type Rig = { deps: ChatNamerDeps; asked: string[]; names: Map<string, string>; clock: { now: number }; answer: { text: string; failure?: Error } };

function rig(sessions: () => SessionSummary[], refused: ReadonlySet<string> = new Set()): Rig {
  const asked: string[] = [];
  const names = new Map<string, string>();
  const clock = { now: Date.parse("2026-11-23T10:00:00.000Z") };
  const answer: Rig["answer"] = { text: "" };
  const deps: ChatNamerDeps = {
    sessions,
    firstMessage: (id) => `first words of ${id}`,
    rename(id, name): void {
      if (refused.has(id)) throw new FardeskError("conflict", "this chat has a name the user chose");
      names.set(id, name);
    },
    ask: async (system, prompt) => {
      expect(system.startsWith(NAMER_SYSTEM_PROMPT)).toBe(true);
      asked.push(prompt);
      const { failure } = answer;
      delete answer.failure;
      return failure === undefined ? Promise.resolve(answer.text) : Promise.reject(failure);
    },
    now: () => clock.now,
    log: createLogger(() => undefined, () => new Date(clock.now)),
  };
  return { deps, asked, names, clock, answer };
}

describe("the chat namer", () => {
  const twins = (): SessionSummary[] => [chat("a", "fardesk"), chat("bb", "fardesk")];

  it("names a group with one call and asks nothing when no chat needs a name", async () => {
    const { deps, asked, names, answer } = rig(twins);
    answer.text = '["Export bug", "Push relay"]';
    expect(await createChatNamer(deps).run()).toBe(2);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("first words of a");
    expect([...names.values()].sort()).toEqual(["Export bug", "Push relay"]);
    const quiet = rig(() => [chat("a", "one", { label: named("Mine") }), chat("bb", "two", { label: { ...named("Auto"), nameSource: "auto" } })]);
    expect(await createChatNamer(quiet.deps).run()).toBe(0);
    expect(quiet.asked).toEqual([]);
  });

  it("renames a chat whose own title is off and keeps a title that fits", async () => {
    const { deps, asked, names, answer } = rig(() => [chat("a", "zsh"), chat("bb", "Export bug in the report")]);
    answer.text = '[null, "Push relay setup"]';
    expect(await createChatNamer(deps).run()).toBe(1);
    expect(asked[0]).toContain("title: zsh");
    expect([...names.entries()]).toEqual([["a", "Push relay setup"]]);
  });

  it("tries a chat once a day at most, also after an answer it could not use", async () => {
    const { deps, asked, clock, answer } = rig(twins);
    answer.text = "sorry, no";
    const namer = createChatNamer(deps);
    expect(await namer.run()).toBe(0);
    expect(await namer.run()).toBe(0);
    expect(asked).toHaveLength(1);
    clock.now += DAY_MS;
    answer.text = '["One", "Two"]';
    expect(await namer.run()).toBe(2);
    expect(asked).toHaveLength(2);
  });

  it("tries the chats of a failed call again after the short retry time, not a day later (#317)", async () => {
    const { deps, asked, clock, answer } = rig(twins);
    const namer = createChatNamer(deps);
    answer.failure = new Error("the model could not be reached");
    await expect(namer.run()).rejects.toThrow("could not be reached");
    expect(await namer.run()).toBe(0);
    expect(asked).toHaveLength(1);
    clock.now += FAILED_RETRY_MS;
    answer.text = '["One", "Two"]';
    expect(await namer.run()).toBe(2);
    expect(asked).toHaveLength(2);
  });

  it("names at most one batch per call and leaves a chat the user named meanwhile alone", async () => {
    const many = Array.from({ length: BATCH_LIMIT + 3 }, (_, index) => chat(`s${index}`, "fardesk"));
    const { deps, asked, names, answer } = rig(() => many, new Set(["s0"]));
    answer.text = JSON.stringify(Array.from({ length: BATCH_LIMIT }, (_, index) => `Name ${index}`));
    expect(await createChatNamer(deps).run()).toBeLessThanOrEqual(BATCH_LIMIT);
    expect(asked[0]?.split("\n")).toHaveLength(BATCH_LIMIT);
    expect(names.has("s0")).toBe(false);
  });

  it("gives the model the family's names and never renames the family's chat the user named (#242)", async () => {
    const family = "5e1f0c9a3b7d2e48";
    const mine = chat("dddd", "fardesk", { family, label: named("Project: mobile") });
    const { deps, asked, names, answer } = rig(() => [chat("a", "zsh", { family }), mine]);
    answer.text = '["Project: flow test"]';
    expect(await createChatNamer(deps).run()).toBe(1);
    expect(asked[0]).toContain('family: A (names: "Project: mobile")');
    expect([...names.entries()]).toEqual([["a", "Project: flow test"]]);
    expect(mine.label.name).toBe("Project: mobile");
  });

  it("runs one call at a time", async () => {
    const { deps, asked, answer } = rig(twins);
    answer.text = '["One", "Two"]';
    const namer = createChatNamer(deps);
    await Promise.all([namer.run(), namer.run()]);
    expect(asked).toHaveLength(1);
  });
});
