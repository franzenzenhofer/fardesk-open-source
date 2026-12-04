// What keeps a machine from reaching the phone is reported by GET /v1/machine, and the missing hooks are repaired by one call.
import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { machineHealthSchema, machineSchema } from "../contract/schema.js";
import type { MachineHealth } from "../contract/schema.js";
import { hookStateOf, settingsPathOf } from "../agents/claude/hooks/state.js";

const SESSION = "16161616-1616-4161-8161-161616161616";
let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startTestDaemon();
});

afterEach(async () => {
  await daemon.close();
});

const health = async (): Promise<MachineHealth | undefined> => machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).health;
const homeName = (): string => daemon.config.claudeHomes[0]?.name ?? "";
const settings = (): string => settingsPathOf(daemon.home.dir);

describe("machine health", () => {
  it("names the Claude home without hooks, and the repair installs them", async () => {
    expect(await health()).toEqual({ homesWithoutHooks: [homeName()], unreadableSessions: 0 });
    const repaired = machineHealthSchema.parse((await daemon.call("POST", "/v1/machine/hooks/repair")).json);
    expect(repaired).toEqual({ homesWithoutHooks: [], unreadableSessions: 0 });
    expect(hookStateOf(settings(), daemon.config)).toBe("installed");
    expect(await health()).toEqual(repaired);
  });

  it("keeps the other settings of the home when it repairs", async () => {
    writeFileSync(settings(), JSON.stringify({ model: "sonnet", hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] } }));
    await daemon.call("POST", "/v1/machine/hooks/repair");
    const after = JSON.parse(readFileSync(settings(), "utf8")) as { model: string; hooks: { Stop: unknown[] } };
    expect(after.model).toBe("sonnet");
    expect(JSON.stringify(after.hooks.Stop)).toContain("echo done");
    expect(hookStateOf(settings(), daemon.config)).toBe("installed");
  });

  it("counts a live session whose registry file cannot be read", async () => {
    const { path } = daemon.home.addRegistry({ fixture: "busy", sessionId: SESSION });
    writeFileSync(path, '{"pid":');
    daemon.services.reloadHomes();
    expect((await health())?.unreadableSessions).toBe(1);
  });
});
