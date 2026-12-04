// Measures what naming a batch of chats costs: one real call with invented chats, through the Claude home that
// CLAUDE_CONFIG_DIR names (else ~/.claude). Run: npx tsx scripts/measure-chat-names.ts
import { homedir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../src/core/log.js";
import { NAMER_SYSTEM_PROMPT, namingPrompt, parseNames } from "../src/service/chatNames.js";
import type { ChatFacts } from "../src/service/chatNames.js";
import { createModelAsk } from "../src/agents/claude/service/modelAsk.js";

const CHATS: ChatFacts[] = [
  { title: "shop", shared: true, folder: "shop", firstMessage: "the checkout total is wrong when a voucher and free shipping meet", latest: "Wrote a failing test" },
  { title: "shop", shared: true, folder: "shop", firstMessage: "move the product images to the new storage bucket", latest: "Copied 1,200 files" },
  { title: "shop", shared: true, folder: "shop", firstMessage: "draft the newsletter for the winter sale", latest: "Drafted three subject lines" },
  { title: "zsh", shared: false, folder: "shop", firstMessage: "why does the search page take four seconds", latest: "Profiled the query" },
];

const lines: string[] = [];
const log = createLogger((line) => lines.push(line), () => new Date());
const claudeHome = process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude");
const ask = createModelAsk({ claudeBinary: "claude", claudeHome, model: "haiku", log });
const started = Date.now();
const answer = await ask(NAMER_SYSTEM_PROMPT, namingPrompt(CHATS));
console.log(JSON.stringify({ chats: CHATS.length, names: parseNames(answer, CHATS.length), seconds: (Date.now() - started) / 1000 }));
for (const line of lines) console.log(line);
