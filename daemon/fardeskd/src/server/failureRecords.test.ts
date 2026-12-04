// Feature "failure-records" (#218) on the wire: a failed request the owner sees writes a record on this computer, the
// error answer names it with `failureId`, and GET /v1/failures/:id reads it back. No token goes into a record.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { createPiHome } from "../../test/support/piHome.js";
import { FEATURES } from "../contract/features.js";
import { errorResponseSchema } from "../contract/schema.js";
import { FAILURES_FILE, failureRecordSchema } from "../failures/record.js";
import { TEXT_CHARS } from "../failures/build.js";
import { HEX_TOKEN, KEY_TOKEN } from "../../test/support/plantedSecrets.js";

const PLANTED = [HEX_TOKEN, KEY_TOKEN, TEST_TOKEN];
const OWNER_ONLY = 0o600;
const PERMISSION_BITS = 0o777;

let daemon: TestDaemon;

beforeEach(async () => {
  const pi = createPiHome();
  daemon = await startTestDaemon({ agents: { pi: { enabled: true, homes: [pi.dir], binary: pi.fakePi() } } });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await daemon.close();
});

/** A start whose pi ends at once, writing a token-like value; the request carries tokens in its text and in fields no record may keep. */
async function failingStart(): Promise<{ status: number; failureId: string | undefined; message: string }> {
  vi.stubEnv("FAKE_PI_EXIT", "3");
  vi.stubEnv("FAKE_PI_STDERR", `fake pi: no provider is set up (key ${KEY_TOKEN})\nsecond line token=${HEX_TOKEN}\n`);
  const prompt = `please use ${HEX_TOKEN} and ${TEST_TOKEN} ${"x".repeat(400)}`;
  const body = { cwd: makeTempDir("fd-pi-cwd-"), prompt, worktree: false, model: null, agent: "pi", apiKey: KEY_TOKEN, token: TEST_TOKEN };
  const response = await daemon.call("POST", "/v1/sessions/new", body);
  const { error } = errorResponseSchema.parse(response.json);
  return { status: response.status, failureId: error.failureId, message: error.message };
}

describe("failure records on the wire", () => {
  it("lists the feature", async () => {
    expect(FEATURES).toContain("failure-records");
    expect((await daemon.call("GET", "/v1/machine")).json).toMatchObject({ features: expect.arrayContaining(["failure-records"]) as unknown });
  });

  it("a failing start writes a record, the answer carries its id, and the record reads back without any token", async () => {
    const answer = await failingStart();
    expect(answer.status).toBe(409);
    expect(answer.failureId).toMatch(/^f-[0-9a-f]{16}$/);
    const response = await daemon.call("GET", `/v1/failures/${answer.failureId ?? ""}`);
    expect(response.status).toBe(200);
    const record = failureRecordSchema.parse(response.json);
    expect(record).toMatchObject({ id: answer.failureId, route: "POST /v1/sessions/new", status: 409, code: "conflict", process: { exit: "exit code 3" }, choices: { agent: "pi", worktree: false, model: null } });
    expect(record.process?.lines[0]).toBe("fake pi: no provider is set up (key [redacted])");
    expect(record.process?.lines[1]).toBe("second line token=[redacted]");
    expect(record.choices["prompt"]).toHaveLength(TEXT_CHARS + "...".length);
    expect(Object.keys(record.choices).sort()).toEqual(["agent", "cwd", "model", "prompt", "worktree"]);
    expect(record.versions.daemon).toBe(daemon.services.machine().version);
    expect(record.log.some((line) => line.includes("pi_rpc_exited"))).toBe(true);
    const file = join(daemon.config.stateDir, FAILURES_FILE);
    expect(statSync(file).mode & PERMISSION_BITS).toBe(OWNER_ONLY);
    for (const text of [JSON.stringify(response.json), readFileSync(file, "utf8")]) {
      for (const secret of PLANTED) expect(text).not.toContain(secret);
      expect(text.toLowerCase()).not.toContain("bearer k");
    }
  });

  it("an internal error gets a record that names the real error, and the answer stays internal error", async () => {
    vi.spyOn(daemon.services, "recentFolders").mockImplementation(() => { throw new Error(`disk went away ${HEX_TOKEN}`); });
    const response = await daemon.call("GET", "/v1/folders/recent");
    expect(response.status).toBe(500);
    const { error } = errorResponseSchema.parse(response.json);
    expect(error).toMatchObject({ code: "internal", message: "internal error" });
    const record = failureRecordSchema.parse((await daemon.call("GET", `/v1/failures/${error.failureId ?? ""}`)).json);
    expect(record.error).toMatchObject({ name: "Error", message: "disk went away [redacted]" });
    expect(record.route).toBe("GET /v1/folders/recent");
  });

  it("a refused token and a failed read get no record and no id", async () => {
    const refused = await daemon.call("POST", "/v1/sessions/new", {}, "wrong-token-value");
    expect(refused.status).toBe(401);
    expect(errorResponseSchema.parse(refused.json).error.failureId).toBeUndefined();
    const read = await daemon.call("GET", "/v1/sessions/no-such-chat/activity");
    expect(read.status).toBe(404);
    expect(errorResponseSchema.parse(read.json).error.failureId).toBeUndefined();
  });

  it("refuses an id the computer does not keep", async () => {
    const response = await daemon.call("GET", "/v1/failures/f-0123456789abcdef");
    expect(response.status).toBe(404);
    expect(errorResponseSchema.parse(response.json).error).toMatchObject({ code: "not_found", message: "no failure record f-0123456789abcdef on this computer: it keeps the newest 50" });
  });
});

describe("the issue a record was reported in", () => {
  const ISSUE = "https://github.com/example-owner/example-repo/issues/7";

  it("is noted with POST /v1/failures/:id/issue and read back with the record", async () => {
    const { failureId } = await failingStart();
    const noted = await daemon.call("POST", `/v1/failures/${failureId ?? ""}/issue`, { issue: ISSUE });
    expect(noted).toMatchObject({ status: 200, json: { ok: true } });
    expect(failureRecordSchema.parse((await daemon.call("GET", `/v1/failures/${failureId ?? ""}`)).json).issue).toBe(ISSUE);
  });

  it("takes only a GitHub issue address, and refuses an id the computer does not keep", async () => {
    const { failureId } = await failingStart();
    for (const issue of ["https://example.com/a/b/issues/7", "not an address", `${ISSUE}#issuecomment-1`]) {
      expect((await daemon.call("POST", `/v1/failures/${failureId ?? ""}/issue`, { issue })).status).toBe(400);
    }
    expect((await daemon.call("POST", "/v1/failures/f-0123456789abcdef/issue", { issue: ISSUE })).status).toBe(404);
    expect(failureRecordSchema.parse((await daemon.call("GET", `/v1/failures/${failureId ?? ""}`)).json).issue).toBeUndefined();
  });
});

describe("failureId across versions", () => {
  it("is an addition only: an error body without it still reads, and a reader of the older shape ignores it", async () => {
    const answer = await failingStart();
    const withId = { error: { code: "conflict", message: answer.message, failureId: answer.failureId } };
    expect(errorResponseSchema.parse({ error: { code: "conflict", message: "older daemon" } }).error.failureId).toBeUndefined();
    const olderShape = errorResponseSchema.extend({ error: errorResponseSchema.shape.error.omit({ failureId: true }) });
    expect(olderShape.parse(withId)).toEqual({ error: { code: "conflict", message: answer.message } });
  });
});
