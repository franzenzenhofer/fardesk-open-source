// #217 on the wire: a pi that ends before its first answer is not "internal error". POST /v1/sessions/new answers with
// a code the app shows as a reason and the words pi wrote, and the daemon's log says how pi ended.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectApiError } from "../../test/support/apiAssert.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { createPiHome } from "../../test/support/piHome.js";

let daemon: TestDaemon;
const lines: string[] = [];

beforeEach(async () => {
  const pi = createPiHome();
  lines.length = 0;
  const log = { info: (): void => undefined, warn: (msg: string, fields?: object): void => { lines.push(`${msg} ${JSON.stringify(fields)}`); }, error: (msg: string): void => { lines.push(msg); } };
  daemon = await startTestDaemon({ agents: { pi: { enabled: true, homes: [pi.dir], binary: pi.fakePi() } } }, { log });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await daemon.close();
});

const start = { cwd: "", prompt: "hello", worktree: false, model: null, agent: "pi" };

describe("a new pi chat whose pi ends while starting", () => {
  it("answers 409 with the first line pi wrote, never internal, and logs the exit", async () => {
    vi.stubEnv("FAKE_PI_EXIT", "3");
    vi.stubEnv("FAKE_PI_STDERR", "fake pi: no provider is set up\n");
    const message = await expectApiError(daemon, "POST", "/v1/sessions/new", 409, "conflict", { ...start, cwd: makeTempDir("fd-pi-cwd-") });
    expect(message).toBe("Pi ended while starting: fake pi: no provider is set up");
    expect(lines.some((line) => line.startsWith("pi_rpc_exited") && line.includes('"result":"3"') && line.includes("no provider is set up"))).toBe(true);
    expect(lines.some((line) => line.startsWith("session_start_failed") && line.includes('"code":"conflict"'))).toBe(true);
    expect(lines).not.toContain("request_failed");
  });

  it("names the exit code when pi said nothing", async () => {
    vi.stubEnv("FAKE_PI_EXIT", "3");
    const message = await expectApiError(daemon, "POST", "/v1/sessions/new", 409, "conflict", { ...start, cwd: makeTempDir("fd-pi-cwd-") });
    expect(message).toBe("Pi ended while starting (exit code 3) and said nothing");
  });
});
