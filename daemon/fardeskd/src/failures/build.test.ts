// What goes into a failure record (feature "failure-records", #218): which failures get one, the allowlisted choices,
// and no secret in any field.
import { describe, expect, it } from "vitest";
import { FardeskError } from "../core/errors.js";
import { LINE_CHARS, TEXT_CHARS, choicesOf, draftOf, recordsFailure } from "./build.js";
import type { FailedRequest } from "./build.js";
import { REDACTED, redact } from "./redact.js";
import { HEX_TOKEN, KEY_TOKEN } from "../../test/support/plantedSecrets.js";

const BEARER = "k".repeat(48);
const UUID = "4f9c2a7e-1b3d-4e5f-8a9b-0c1d2e3f4a5b";

const versions = { daemon: "4.23.0", node: "v24.0.0", platform: "darwin arm64", agents: { claude: "2.1.0" } };

function failed(overrides: Partial<FailedRequest> = {}): FailedRequest {
  return { method: "POST", path: "/v1/sessions/new", status: 409, code: "conflict", message: "Pi ended while starting", error: new FardeskError("conflict", "Pi ended while starting"), body: {}, secrets: [BEARER], authenticated: true, ...overrides };
}

describe("which failures get a record", () => {
  it("records an internal error always, and a refused change from a known caller", () => {
    expect(recordsFailure({ method: "GET", code: "internal", authenticated: false })).toBe(true);
    expect(recordsFailure({ method: "POST", code: "conflict", authenticated: true })).toBe(true);
    expect(recordsFailure({ method: "delete", code: "not_found", authenticated: true })).toBe(true);
  });

  it("does not record reads, refused callers, or anything from a caller that did not pass the token check", () => {
    expect(recordsFailure({ method: "GET", code: "not_found", authenticated: true })).toBe(false);
    expect(recordsFailure({ method: "HEAD", code: "conflict", authenticated: true })).toBe(false);
    for (const code of ["unauthorized", "token_revoked", "device_moved", "master_token_wrong_node", "forbidden", "rate_limited", "tailscale_unavailable"] as const) {
      expect(recordsFailure({ method: "POST", code, authenticated: true })).toBe(false);
    }
    expect(recordsFailure({ method: "POST", code: "invalid_request", authenticated: false })).toBe(false);
  });
});

describe("the choices of a record", () => {
  it("keeps only allowlisted fields, cuts text to 200 characters and counts lists", () => {
    const body = { cwd: "/Users/dev/code/app", agent: "pi", model: null, worktree: false, prompt: "p".repeat(500), attachments: ["a", "b"], code: "pairing-code-value", apnsToken: "ab".repeat(40), nested: { cwd: "/x" } };
    expect(choicesOf(body, [])).toEqual({ cwd: "/Users/dev/code/app", agent: "pi", model: null, worktree: false, prompt: `${"p".repeat(TEXT_CHARS)}...`, attachments: "2 item(s)" });
  });

  it("takes nothing from a body that is no object", () => {
    expect(choicesOf(undefined, [])).toEqual({});
    expect(choicesOf(["prompt"], [])).toEqual({});
    expect(choicesOf("prompt", [])).toEqual({});
  });
});

describe("redaction", () => {
  it("removes the bearer token, bearer values, secret fields, long hex and long mixed runs", () => {
    expect(redact(`prompt with ${BEARER} inside`, [BEARER])).toBe(`prompt with ${REDACTED} inside`);
    expect(redact("Authorization: Bearer abc.def", [])).toBe(`Authorization: ${REDACTED}`);
    expect(redact("sent Bearer abc.def to the peer", [])).toBe(`sent Bearer ${REDACTED} to the peer`);
    expect(redact('{"token":"short1","password":"pw"}', [])).toBe(`{"token":"${REDACTED}","password":"${REDACTED}"}`);
    expect(redact(`key ${HEX_TOKEN} end`, [])).toBe(`key ${REDACTED} end`);
    expect(redact(`key ${KEY_TOKEN} end`, [])).toBe(`key ${REDACTED} end`);
  });

  it("keeps a chat id, ordinary words, error codes and paths", () => {
    const line = `{"msg":"session_start_failed","session":"${UUID}","code":"token_revoked","cwd":"/Users/dev/code/fardesk-open-source"}`;
    expect(redact(line, [])).toBe(line);
    expect(redact("Missing or invalid token", [])).toBe("Missing or invalid token");
  });

  it("removes a standard base64 secret with slashes in it, and a long secret made of letters only (N-3)", () => {
    const slashed = "q8Vz/3kLmN+0pR7sT2uWxY9a/BcDeFgHiJ4kLmNoPqR=";
    expect(slashed.split("/").every((part) => part.length < 32)).toBe(true);
    expect(redact(`key ${slashed} end`, [])).toBe(`key ${REDACTED} end`);
    expect(redact(`"secretish":"${slashed}"`, [])).toBe(`"secretish":"${REDACTED}"`);
    const letters = "QwErTyUiOpAsDfGhJkLzXcVbNmQwErTyUiOpAsDf";
    expect(redact(`key ${letters} end`, [])).toBe(`key ${REDACTED} end`);
  });

  it("still keeps paths, routes with a chat id, and long identifiers after the N-3 rules", () => {
    const kept = [
      "/Users/dev/code/project2/src/v1/sessions/handler2.ts",
      `POST /m/laptop/v1/sessions/${UUID}/messages`,
      "packages/FardeskKit/Sources/FardeskModels/Results.swift",
      "src/v1/sessions/abc12345/messages/answer",
      "thisIsAVeryLongCamelCaseIdentifierName failed",
      "SOME_VERY_LONG_CONSTANT_NAME_OF_THE_DAEMON",
    ];
    for (const text of kept) expect(redact(text, [])).toBe(text);
  });
});

describe("a draft", () => {
  it("holds route, answer, error, process lines, choices, versions and log, and no planted secret anywhere", () => {
    const error = new FardeskError("conflict", `Pi ended while starting: ${KEY_TOKEN}`, { exit: "exit code 3", lines: [`token=${HEX_TOKEN}`, "second line"] });
    const body = { prompt: `use ${HEX_TOKEN} and ${BEARER} please`, cwd: "/Users/dev/code/app", agent: "pi", secret: KEY_TOKEN, authorization: `Bearer ${BEARER}` };
    const log = [`{"msg":"pi_rpc_exited","output":"${KEY_TOKEN}"}`, `{"msg":"request","auth":"Bearer ${BEARER}"}`];
    const draft = draftOf(failed({ error, body, message: error.message }), { versions, log });
    expect(draft).toMatchObject({ route: "POST /v1/sessions/new", status: 409, code: "conflict", process: { exit: "exit code 3", lines: [`token=${REDACTED}`, "second line"] }, choices: { cwd: "/Users/dev/code/app", agent: "pi" }, versions });
    expect(draft.error).toEqual({ name: "FardeskError", message: `Pi ended while starting: ${REDACTED}`, code: "conflict", cause: null });
    expect(draft.log).toHaveLength(2);
    const text = JSON.stringify(draft);
    for (const secret of [HEX_TOKEN, KEY_TOKEN, BEARER]) expect(text).not.toContain(secret);
    expect(Object.keys(draft.choices)).not.toContain("secret");
    expect(Object.keys(draft.choices)).not.toContain("authorization");
  });

  it("names the real error behind an internal one and cuts long lines", () => {
    const cause = Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" });
    const draft = draftOf(failed({ code: "internal", status: 500, message: "internal error", error: new Error("x".repeat(LINE_CHARS + 50), { cause }) }), { versions, log: [] });
    expect(draft.error.message).toBe(`${"x".repeat(LINE_CHARS)}...`);
    expect(draft.error.cause).toBe("Error: ECONNREFUSED: connect refused");
    expect(draft.process).toBeUndefined();
  });

  it("describes a thrown value that is no error", () => {
    expect(draftOf(failed({ error: "plain text" }), { versions, log: [] }).error).toEqual({ name: "string", message: "plain text", code: null, cause: null });
  });
});
