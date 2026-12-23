// The one-shot model call against real claude (haiku), with the real naming prompt: it answers names the parser
// takes, logs what it cost, and leaves no session behind in the Claude home.
import { readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEST_MODEL } from "../../../../test/support/owned.js";
import { CLAUDE_HOME } from "../../../../test/support/projectFolders.js";
import { createLogger } from "../../../core/log.js";
import { NAMER_SYSTEM_PROMPT, namingPrompt, parseNames, withFamilyRule } from "../../../service/chatNames.js";
import type { ChatFacts } from "../../../service/chatNames.js";
import { encodeProjectDir } from "../sessions/automation.js";
import { HELPER_PREFIX, createModelAsk } from "./modelAsk.js";

const TEST_TIMEOUT_MS = 120_000;
const CHATS: ChatFacts[] = [
  { title: "paint-app", shared: true, folder: "paint-app", firstMessage: "the export to PNG loses the alpha channel, find out why", latest: "Ran the export tests" },
  { title: "paint-app", shared: true, folder: "paint-app", firstMessage: "add a smear brush with pressure support", latest: "Edited BrushEngine.swift" },
  { title: "zsh", shared: false, folder: "paint-app", firstMessage: "write the release notes for 2.3 from the git log", latest: "Drafted the notes" },
  { title: "Slow opening of large files", shared: false, folder: "paint-app", firstMessage: "why is the app slow when opening large files", latest: "Profiled the open path" },
];
const [FIRST_SHARED, SECOND_SHARED, OFF_TITLE, FITTING_TITLE] = [0, 1, 2, 3];
/** The same chats as one family (#242): the family rule is in the prompt, and a title that fits must still be kept. */
const FAMILY_CHATS: ChatFacts[] = CHATS.map((chat) => ({ ...chat, family: "A", familyNames: [] }));

/** True when Claude Code keeps a project folder (transcripts) for a helper working folder (each call makes its own, #317). */
const hasHelperTranscripts = (): boolean => {
  const helpers = encodeProjectDir(join(realpathSync(tmpdir()), HELPER_PREFIX));
  return readdirSync(join(CLAUDE_HOME, "projects")).some((name) => name.startsWith(helpers));
};

describe("the one-shot model call (real claude, haiku)", () => {
  it("names chats that share a title or have a title that is off, keeps a fitting title, logs the cost and writes no transcript", async () => {
    const logs: string[] = [];
    const ask = createModelAsk({ claudeBinary: "claude", claudeHome: CLAUDE_HOME, model: TEST_MODEL, log: createLogger((line) => logs.push(line), () => new Date()) });
    const names = parseNames(await ask(withFamilyRule(NAMER_SYSTEM_PROMPT, FAMILY_CHATS), namingPrompt(FAMILY_CHATS)), CHATS.length);
    expect(names).toHaveLength(CHATS.length);
    expect(typeof names?.[FIRST_SHARED]).toBe("string");
    expect(typeof names?.[SECOND_SHARED]).toBe("string");
    expect(typeof names?.[OFF_TITLE], "a terminal tab title that says nothing is replaced").toBe("string");
    expect(names?.[FITTING_TITLE], "a title that says what the chat is about is kept").toBeNull();
    expect(logs.some((line) => line.includes("model_ask_done") && line.includes("outputTokens"))).toBe(true);
    expect(hasHelperTranscripts()).toBe(false);
  }, TEST_TIMEOUT_MS);
});
