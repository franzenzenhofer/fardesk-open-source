// The rpc line protocol against a small real process that refuses (almost) every command.
import { describe, expect, it } from "vitest";
import { waitUntil } from "../../../test/support/env.js";
import { spawnOwned } from "../../config/bind.js";
import type { Rec } from "./json.js";
import { startRpcClient } from "./rpcClient.js";

const REFUSER = [
  "const rl = require('readline').createInterface({ input: process.stdin });",
  "rl.on('line', (line) => {",
  "  const command = JSON.parse(line);",
  "  if (command.type === 'ok') { process.stdout.write(JSON.stringify({ type: 'response', id: command.id, success: true }) + '\\n'); return; }",
  "  process.stdout.write('{\"type\":\"hello\"}\\nnot json\\n{\"type\":\"response\",\"id\":\"nobody\"}\\n{\"type\":\"response\"}\\n');",
  "  const response = { type: 'response', id: command.id, success: false };",
  "  if (command.type !== 'anon') response.command = command.type;",
  "  if (command.type === 'boom') response.error = 'it is bad';",
  "  process.stdout.write(JSON.stringify(response) + '\\n');",
  "});",
].join("\n");

const clientFor = (script: string, events: Rec[] = []): ReturnType<typeof startRpcClient> =>
  startRpcClient(spawnOwned, { command: process.execPath, args: ["-e", script], env: process.env, cwd: process.cwd(), timeoutMs: 5000, onEvent: (event) => events.push(event) });

describe("the pi rpc client", () => {
  it("rejects a refused command with pi's own error, or a generic one, and resolves one without data", async () => {
    const events: Rec[] = [];
    const client = clientFor(REFUSER, events);
    await expect(client.request({ type: "boom" })).rejects.toThrow("it is bad");
    await expect(client.request({ type: "prompt" })).rejects.toThrow("pi refused prompt");
    await expect(client.request({ type: "anon" })).rejects.toThrow("pi refused the command");
    await expect(client.request({ type: "ok" })).resolves.toEqual({});
    expect(events.map((event) => event["type"])).toEqual(Array.from({ length: 3 }, () => ["hello", "response", "response"]).flat());
    expect(client.pid).toBeGreaterThan(0);
    client.closeInput();
    expect(await client.exited).toBe(0);
    await expect(client.request({ type: "late" })).rejects.toThrow("Pi ended before it answered");
  });

  it("fails the commands still waiting when the process ends, and ends a process that does not leave", async () => {
    const waiting = clientFor("process.stdin.once('data', () => process.exit(7))");
    await expect(waiting.request({ type: "never" })).rejects.toThrow("Pi ended before it answered");
    expect(await waiting.exited).toBe(7);
    const ready: Rec[] = [];
    const stuck = clientFor("process.on('SIGTERM', () => undefined); process.stdout.write('{\"type\":\"ready\"}\\n'); setInterval(() => undefined, 1000)", ready);
    await waitUntil(() => ready.length > 0);
    stuck.terminate(100);
    expect(await stuck.exited).toBeNull();
  });

  it("says what a pi that ends wrote as plain text on stdout when it wrote nothing on stderr", async () => {
    const plain = clientFor("process.stdout.write('{\"type\":\"ready\"}\\nerror: unknown option --mode\\n'); process.stdin.once('data', () => process.exit(1))");
    await expect(plain.request({ type: "get_state" })).rejects.toMatchObject({ output: "error: unknown option --mode\n", message: "Pi ended before it answered: error: unknown option --mode" });
    const both = clientFor("process.stdout.write('plain words\\n'); process.stderr.write('real reason\\n', () => process.exit(2))");
    expect(await both.exited).toBe(2);
    await expect(both.request({ type: "late" })).rejects.toMatchObject({ output: "real reason\n" });
  });
});
