// #204: a plan that waits at the computer is answered from the phone by keys typed into Claude Code's plan dialog.
// Real daemon, real broker (1 s window), real hook command, real private tmux server; the pane runs a stand-in that
// draws the dialog as Claude Code 2.1.333 drew it (test/support/fakePlanDialog.mjs) and records every key.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePath, sleep, waitUntil } from "../../test/support/env.js";
import { HOOK_SESSION_ID, hookFixtureText, seedHookTranscript } from "../../test/support/hookSession.js";
import { hookSocket, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { runHook } from "../../test/support/hookRun.js";
import { createTmuxSandbox } from "../../test/support/terminals.js";
import type { TmuxSandbox } from "../../test/support/terminals.js";
import type { Activity } from "../contract/schema.js";
import { machineSchema } from "../contract/schema.js";
import { buildHookCommand } from "../agents/claude/hooks/command.js";

const STAND_IN = fileURLToPath(new URL("../../test/support/fakePlanDialog.mjs", import.meta.url));
/** The plan the captured screens show (made up). */
const PLAN = "1. Create `tea.txt` in the project folder with the Write tool.\n2. Set its content to `green` and check that the file holds it.\n";

let daemon: TestDaemon;
let sandbox: TmuxSandbox;
let typed = "";
let panePid = 0;

beforeEach(async () => {
  sandbox = createTmuxSandbox();
  daemon = await startTestDaemon({ permissionTimeoutSeconds: 1, tmuxBinary: sandbox.binary, intervals: { registryPollMs: 100, transcriptPollMs: 50, pingMs: 60_000, typablePollMs: 150 } });
  typed = join(daemon.config.stateDir, "keys.txt");
  panePid = sandbox.start(`${process.execPath} ${STAND_IN} ${fixturePath("screens")} ${typed}`, { width: 120, height: 50 }).panePid;
  await seedHookTranscript(daemon, () => { setRegistry("waiting"); });
});

afterEach(async () => {
  await daemon.close();
  sandbox.dispose();
});

/** The pane's process is the session's; its registry file says `status`. */
function setRegistry(status: string): void {
  const overrides = { status };
  daemon.home.addRegistry({ fixture: "busy", pid: panePid, sessionId: HOOK_SESSION_ID, overrides });
}

type Permission = Extract<Activity, { kind: "permission" }>;
const atComputer = (): Permission | undefined =>
  daemon.services.activity(HOOK_SESSION_ID, {}).items.find((item): item is Permission => item.kind === "permission" && item.state === "terminal");
const keys = (): string[] => readFileSync(typed, { encoding: "utf8", flag: "a+" }).split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as string);
const decide = async (requestId: string, body: Record<string, unknown>): ReturnType<TestDaemon["call"]> =>
  daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${requestId}`, body);

/** Fires the real hook for ExitPlanMode; the broker hands it off after 1 s and the daemon reads the dialog on the pane. */
async function planAtComputer(plan: string = PLAN): Promise<Permission> {
  const payload = { ...(JSON.parse(hookFixtureText("PermissionRequest-exitplanmode.json")) as Record<string, unknown>), tool_input: { plan } };
  const run = await runHook(buildHookCommand(hookSocket(daemon), 20), JSON.stringify(payload));
  expect(run).toMatchObject({ code: 0, stdout: "" });
  await waitUntil(() => atComputer()?.typable !== undefined);
  return atComputer() as Permission;
}

describe("a plan that waits at the computer", () => {
  it("offers the choices its dialog shows, named as the dialog names them, and lists the feature", async () => {
    const plan = await planAtComputer();
    expect(plan).toMatchObject({ title: "Ready to code?", plan: PLAN, typable: true, planChoices: ["approve_auto", "approve_manual", "revise"] });
    expect(machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).features).toContain("plan-at-terminal");
  });

  it("approves and keeps asking for edits with the key 2 alone, read on the screen first", async () => {
    const plan = await planAtComputer();
    const answer = decide(plan.requestId, { decision: "approve_manual" });
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(keys()).toEqual(["2"]);
    await waitUntil(() => atComputer() === undefined);
  });

  it("types a change: 3, the words, Enter", async () => {
    const plan = await planAtComputer();
    const answer = decide(plan.requestId, { decision: "revise", message: "use black tea instead" });
    await waitUntil(() => keys().includes("\r"));
    setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(keys().join("")).toBe("3use black tea instead\r");
  });

  it("takes Allow of an older app as approve and keep asking for edits, and refuses Deny without a key", async () => {
    const plan = await planAtComputer();
    const deny = await decide(plan.requestId, { decision: "deny" });
    expect(deny.status).toBe(409);
    expect(JSON.stringify(deny.json)).toContain("Deny cannot be typed into the plan dialog");
    const allow = decide(plan.requestId, { decision: "allow" });
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    expect((await allow).status).toBe(200);
    expect(keys()).toEqual(["2"]);
  });

  it("is not typable when the screen shows the dialog of another plan, and types nothing", async () => {
    const plan = await planAtComputer("# Paint the fence\n\n1. Buy paint.");
    expect(plan).toMatchObject({ typable: false, planChoices: ["approve_auto", "approve_manual", "revise"] });
    const response = await decide(plan.requestId, { decision: "approve_manual" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("Fix it");
    await sleep(200);
    expect(keys()).toEqual([]);
  });

  it("refuses a choice the dialog does not show", async () => {
    const plan = await planAtComputer();
    expect((await decide(plan.requestId, { decision: "approve_bypass" })).status).toBe(400);
    await sleep(200);
    expect(keys()).toEqual([]);
  });
});
