// The bug report builder (feature "bug-reports", #219, round 15 row 4.1): a report takes only allowlisted fields of a
// failure record (route, status, code, message, the cleaned error, the versions) plus the Coordinator's own words; folders
// become "a project folder", computers "a computer"; what is left is scrubbed, and a hit refuses the report.
import { describe, expect, it } from "vitest";
import { HEX_TOKEN, KEY_TOKEN } from "../../test/support/plantedSecrets.js";
import { COMPUTER, DEVICE, FOLDER, HOME, KNOWN, OUTSIDE_FOLDER, PEER, PRIVATE_VALUES, TAILNET_ADDRESS, USER } from "../../test/support/fakeComputer.js";
import { buildReport, reportText } from "./build.js";
import type { ReportInput } from "./build.js";
import { scrub } from "./scrub.js";

const UUID = "4f9c2a7e-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const VERSIONS = { daemon: "4.30.0", node: "v24.11.0", platform: "darwin arm64", agents: { claude: "2.1.30", codex: null } };
const PLANTED_FIELD = "planted-value-that-must-stay-out";

/** A record as a machine answers it, with a secret or a private value in every field that is not on the allowlist. */
function plantedRecord(): Record<string, unknown> & { id: string } {
  return {
    id: "f-0123456789abcdef",
    at: "2026-12-01T10:00:00.000Z",
    route: `POST /v1/sessions/${UUID}/message`,
    status: 500,
    code: "internal",
    message: `internal error on ${COMPUTER} with token=${HEX_TOKEN}`,
    error: { name: "Error", message: `spawn claude ENOENT in ${FOLDER} for ${USER}`, code: "ENOENT", cause: `cause ${KEY_TOKEN}` },
    process: { exit: "code 1", lines: [`key ${KEY_TOKEN}`, `cwd ${FOLDER}`] },
    choices: { cwd: FOLDER, prompt: `planted prompt for ${PEER} and ${DEVICE}` },
    versions: { daemon: "4.29.0", node: "v24.10.0", platform: "darwin arm64", agents: { claude: "2.1.29" } },
    log: [`{"msg":"start","cwd":"${OUTSIDE_FOLDER}","peer":"${TAILNET_ADDRESS}"}`, `Bearer ${HEX_TOKEN}`],
    repeats: 2,
    lastAt: "2026-12-01T10:00:30.000Z",
    foundOn: `${COMPUTER}, not ${PEER}`,
    planted: PLANTED_FIELD,
  };
}

const input = (overrides: Partial<ReportInput> = {}): ReportInput => ({
  title: "A message to a chat fails with internal error",
  description: "Sending a message to a chat that Fardesk runs failed with internal error. Expected: the message arrives.",
  versions: VERSIONS,
  ...overrides,
});

describe("a report from a failure record", () => {
  it("takes the route, status, code, message, the error and the versions, and nothing else", () => {
    const built = buildReport(input({ failure: plantedRecord() }), KNOWN);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const { body } = built.report;
    expect(body).toContain("POST /v1/sessions/:id/message");
    expect(body).toContain("500 internal");
    expect(body).toContain("internal error on a computer with token=[redacted]");
    expect(body).toContain("Error (ENOENT): spawn claude ENOENT in a project folder for the user");
    expect(body).toContain("Fardesk 4.29.0");
    expect(body).toContain("claude 2.1.29");
    expect(body).toContain(input().description);
    for (const absent of [PLANTED_FIELD, "repeats", "code 1", "cause", "f-0123456789abcdef", "2026-12-01", "planted prompt", "msg"]) expect(body).not.toContain(absent);
  });

  it("holds no secret and no value of the computer, and the scrubber passes it", () => {
    const built = buildReport(input({ failure: plantedRecord() }), KNOWN);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const text = reportText(built.report);
    for (const value of [...PRIVATE_VALUES, HEX_TOKEN, KEY_TOKEN, UUID]) expect(text.toLowerCase()).not.toContain(value.toLowerCase());
    expect(scrub(text, KNOWN)).toEqual({ clean: true });
  });

  it("reads a record of a newer or older machine tolerantly: missing fields are left out, unknown ones ignored", () => {
    const built = buildReport(input({ failure: { id: "f-0123456789abcdef", route: "POST /v1/pairing", future: { cwd: FOLDER } } }), KNOWN);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.report.body).toContain("POST /v1/pairing");
    expect(built.report.body).toContain("Fardesk 4.30.0");
    expect(built.report.body).not.toContain(HOME);
  });
});

describe("a report from a description", () => {
  it("takes the title and the description as written, with this computer's versions", () => {
    const built = buildReport(input(), KNOWN);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.report.title).toBe(input().title);
    expect(built.report.body).toContain(input().description);
    expect(built.report.body).toContain("Fardesk 4.30.0");
    expect(built.report.body).toContain("Node v24.11.0");
    expect(built.report.body).not.toContain("codex");
  });

  it("puts the title on one line", () => {
    const built = buildReport(input({ title: "two\nlines  here" }), KNOWN);
    expect(built.ok && built.report.title).toBe("two lines here");
  });

  it("refuses a description with a private value, naming the line of the text and never the value", () => {
    const built = buildReport(input({ description: `First line.\nIt broke on ${COMPUTER} in ${FOLDER}.` }), KNOWN);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    const lines = built.text.split("\n");
    for (const hit of built.hits) expect(lines[hit.line - 1]).toContain("It broke on");
    expect(built.refusal).toMatch(/line \d+: this computer's name/u);
    for (const value of PRIVATE_VALUES) expect(built.refusal.toLowerCase()).not.toContain(value.toLowerCase());
  });

  it("refuses a title with a token", () => {
    const built = buildReport(input({ title: `bad key ${KEY_TOKEN}` }), KNOWN);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.hits.map((hit) => hit.line)).toEqual([1]);
    expect(built.refusal).not.toContain(KEY_TOKEN);
  });
});

describe("the text the owner sees", () => {
  it("is the title line, an empty line and the body", () => {
    expect(reportText({ title: "T", body: "B\nC" })).toBe("Title: T\n\nB\nC");
  });
});
