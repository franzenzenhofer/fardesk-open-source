// #238 on the wire: POST /v1/sessions/new starts a chat only in a folder on this computer. A folder that is not there, or
// a file, is refused for every agent before any agent process starts, in words that name the folder; a folder written
// with "~" starts where the home folder is.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectApiError } from "../../test/support/apiAssert.js";
import { createCodexHome } from "../../test/support/codexHome.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { createFakeCodex } from "../../test/support/fakeCodex.js";
import type { FakeCodex } from "../../test/support/fakeCodex.js";
import { createPiHome } from "../../test/support/piHome.js";
import { actionResultSchema } from "../contract/schema.js";

const GONE = "The folder ~/gone/app does not exist on this computer. Pick a folder on this computer.";
const NOT_A_FOLDER = "~/notes.txt is not a folder. Pick a folder on this computer.";

type Rig = { daemon: TestDaemon; fake: FakeCodex; home: string; lines: string[] };
let rig: Rig;

beforeEach(async () => {
  const home = makeTempDir("fd-home-");
  mkdirSync(join(home, "code", "app"), { recursive: true });
  writeFileSync(join(home, "notes.txt"), "not a folder");
  const fake = createFakeCodex();
  vi.stubEnv("FAKE_CODEX_LOG", fake.logPath);
  vi.stubEnv("FAKE_CODEX_TURN_MS", "30");
  const pi = createPiHome();
  const lines: string[] = [];
  const log = { info: (): void => undefined, warn: (msg: string, fields?: object): void => { lines.push(`${msg} ${JSON.stringify(fields)}`); }, error: (): void => undefined };
  const daemon = await startTestDaemon({ codex: { binary: fake.binary }, codexHomes: [createCodexHome().dir], agents: { pi: { enabled: true, homes: [pi.dir], binary: pi.fakePi() } } }, { log });
  // the home folder of this computer, from here on: the daemon reads it at every start
  vi.stubEnv("HOME", home);
  rig = { daemon, fake, home, lines };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rig.daemon.close();
});

const request = (cwd: string, agent?: string): Record<string, unknown> => ({ cwd, prompt: "hello", worktree: false, model: null, ...(agent === undefined ? {} : { agent }) });

describe("a new chat in a folder this computer does not have", () => {
  it.each([["claude"], ["codex"], ["pi"]])("is refused for %s before its process starts, with the folder in the app's words", async (agent) => {
    expect(await expectApiError(rig.daemon, "POST", "/v1/sessions/new", 400, "invalid_request", request(join(rig.home, "gone", "app"), agent))).toBe(GONE);
    expect(await expectApiError(rig.daemon, "POST", "/v1/sessions/new", 400, "invalid_request", request("~/gone/app", agent))).toBe(GONE);
    expect(await expectApiError(rig.daemon, "POST", "/v1/sessions/new", 400, "invalid_request", request("~/notes.txt", agent))).toBe(NOT_A_FOLDER);
    expect(rig.fake.runs()).toEqual([]);
    const failed = rig.lines.filter((line) => line.startsWith("session_start_failed"));
    expect(failed).toHaveLength(3);
    expect(failed[0]).toContain(`"agent":"${agent}"`);
    expect(failed[0]).toContain('"code":"invalid_request"');
  });

  it("is refused also for the default agent, when the request names none", async () => {
    expect(await expectApiError(rig.daemon, "POST", "/v1/sessions/new", 400, "invalid_request", request("~/gone/app"))).toBe(GONE);
  });
});

describe("a new chat in a folder written with ~", () => {
  it("starts Codex in that folder of the home folder", async () => {
    const response = await rig.daemon.call("POST", "/v1/sessions/new", request("~/code/app", "codex"));
    expect(response.status).toBe(200);
    expect(actionResultSchema.parse(response.json).sessionId).not.toBe("");
    expect(rig.fake.runs().map((run) => run.cwd)).toEqual([join(rig.home, "code", "app")]);
  });

  it("starts pi in that folder of the home folder", async () => {
    const response = await rig.daemon.call("POST", "/v1/sessions/new", request("~/code/app", "pi"));
    expect(response.status).toBe(200);
    const { sessionId } = actionResultSchema.parse(response.json);
    expect(rig.daemon.services.sessions().find((session) => session.id === sessionId)?.cwd).toBe(join(rig.home, "code", "app"));
  });
});
