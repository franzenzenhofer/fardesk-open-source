// #325: the app sends a Coordinator prompt again when the answer to the first try was lost. The prompt carries the
// outbox id (`clientMessageId`); the same id twice runs the prompt once and answers with the first result.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { actionResultSchema } from "../contract/schema.js";
import type { ActionResult } from "../service/types.js";

const FAKE_CLAUDE = fileURLToPath(new URL("../../test/support/fakeDialogClaude.mjs", import.meta.url));
const PROMPT = "Which chats wait for me?";
const CLIENT_ID = "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70";

let daemon: TestDaemon;
let logPath = "";

beforeEach(async () => {
  logPath = join(makeTempDir("fd-coordinator-"), "cli.jsonl");
  process.env["FAKE_DIALOG_LOG"] = logPath;
  daemon = await startTestDaemon({ claudeBinary: FAKE_CLAUDE, coordinator: { enabled: true, model: null } });
});

afterEach(async () => {
  await daemon.close();
  delete process.env["FAKE_DIALOG_LOG"];
});

async function ask(body: Record<string, string>): Promise<ActionResult> {
  const response = await daemon.call("POST", "/v1/coordinator", body);
  expect(response.status).toBe(200);
  return actionResultSchema.parse(response.json);
}

/** How many user messages the Coordinator's Claude received that hold `text` (every stdin line of the fake CLI). */
function received(text: string): number {
  // The fake CLI writes the file with its first line: no file yet means nothing arrived yet.
  if (!existsSync(logPath)) return 0;
  return readFileSync(logPath, "utf8").split("\n").filter((line) => line.includes('"type":"user"') && line.includes(text)).length;
}

/** A last prompt with its own text: once it arrived, every prompt sent before it arrived too (one stdin, in order). */
async function settle(): Promise<void> {
  await ask({ prompt: "marker" });
  await waitUntil(() => received("marker") === 1);
}

describe("POST /v1/coordinator with a client message id", () => {
  it("runs a prompt sent twice under the same id once and answers both with the first result", async () => {
    const first = await ask({ prompt: PROMPT, clientMessageId: CLIENT_ID });
    await waitUntil(() => received(PROMPT) === 1);
    const again = await ask({ prompt: PROMPT, clientMessageId: CLIENT_ID });
    await settle();
    expect(again).toEqual(first);
    expect(received(PROMPT)).toBe(1);
  });

  it("runs every prompt without an id, as before", async () => {
    await ask({ prompt: PROMPT });
    await waitUntil(() => received(PROMPT) === 1);
    await ask({ prompt: PROMPT });
    await settle();
    expect(received(PROMPT)).toBe(2);
  });

  it("runs the same prompt again under a new id", async () => {
    await ask({ prompt: PROMPT, clientMessageId: CLIENT_ID });
    await ask({ prompt: PROMPT, clientMessageId: "9e2d4c1b-3a5f-4e87-b6d0-1f7c8a9e2b34" });
    await settle();
    expect(received(PROMPT)).toBe(2);
  });
});
