// There is always one Coordinator (owner, 2026-12-02): on the hub, or on the computer itself when it has no hub. A member
// never runs its own, and an explicit `coordinator.enabled: false` turns it off on purpose.
import { describe, expect, it } from "vitest";
import { configSchema } from "../config/config.js";
import { collectMachineFacts } from "../service/machine.js";
import { coordinatorPlace, coordinatorRefusal, coordinatorRunsHere, namesChats } from "./placement.js";

const base = { name: "m", token: "k".repeat(48) };
const HUB_ADDRESS = "100.64.0.10";

const alone = configSchema.parse(base);
const hub = configSchema.parse({ ...base, hub: { enabled: true } });
const member = configSchema.parse({ ...base, hubAddress: HUB_ADDRESS });

describe("where the Coordinator runs", () => {
  it("runs on a computer that has no hub, with nothing switched on", () => {
    expect(coordinatorPlace(alone)).toBe("here");
    expect(coordinatorRunsHere(alone)).toBe(true);
  });

  it("runs on the hub", () => {
    expect(coordinatorPlace(hub)).toBe("here");
    expect(coordinatorRunsHere(hub)).toBe(true);
  });

  it("never runs on a member that has a hub, also when its config says enabled: true", () => {
    expect(coordinatorPlace(member)).toBe("hub");
    expect(coordinatorRunsHere(member)).toBe(false);
    const asked = configSchema.parse({ ...base, hubAddress: HUB_ADDRESS, coordinator: { enabled: true } });
    expect(coordinatorRunsHere(asked)).toBe(false);
  });

  it("a hub that also names a hub address is a hub: it runs there", () => {
    const both = configSchema.parse({ ...base, hub: { enabled: true }, hubAddress: HUB_ADDRESS });
    expect(coordinatorRunsHere(both)).toBe(true);
  });

  it("keeps an explicit enabled: false, on the hub and on a computer alone", () => {
    for (const config of [{ ...base, coordinator: { enabled: false } }, { ...base, hub: { enabled: true }, coordinator: { enabled: false } }]) {
      const parsed = configSchema.parse(config);
      expect(coordinatorPlace(parsed)).toBe("off");
      expect(coordinatorRunsHere(parsed)).toBe(false);
    }
  });

  it("an explicit enabled: true on the hub or alone runs it, as before", () => {
    expect(coordinatorRunsHere(configSchema.parse({ ...base, coordinator: { enabled: true } }))).toBe(true);
    expect(coordinatorRunsHere(configSchema.parse({ ...base, hub: { enabled: true }, coordinator: { enabled: true } }))).toBe(true);
  });
});

describe("the defaults stay safe: present, not wider", () => {
  it("leaves enabled out of a fresh config, so the placement decides; tools and approvals are on by default, the mode stays default", () => {
    expect(alone.coordinator.enabled).toBeUndefined();
    expect(alone.coordinator).toMatchObject({ permissionMode: "default", fullTools: true, mayApprove: true });
  });

  it("names chats in the background only where the Coordinator was turned on on purpose", () => {
    expect(namesChats(alone)).toBe(false);
    expect(namesChats(hub)).toBe(false);
    expect(namesChats(configSchema.parse({ ...base, coordinator: { enabled: true } }))).toBe(true);
    expect(namesChats(configSchema.parse({ ...base, coordinator: { enabled: true, nameChats: false } }))).toBe(false);
    expect(namesChats(configSchema.parse({ ...base, hubAddress: HUB_ADDRESS, coordinator: { enabled: true } }))).toBe(false);
  });
});

describe("what the machine reports and says", () => {
  it("reports coordinatorEnabled where it runs, and not on a member or where it is turned off", () => {
    expect(collectMachineFacts(alone).coordinatorEnabled).toBe(true);
    expect(collectMachineFacts(hub).coordinatorEnabled).toBe(true);
    expect(collectMachineFacts(member).coordinatorEnabled).toBe(false);
    expect(collectMachineFacts(configSchema.parse({ ...base, coordinator: { enabled: false } })).coordinatorEnabled).toBe(false);
  });

  it("a refusal says why: turned off names the key, a member names its hub", () => {
    expect(coordinatorRefusal("off")).toContain("coordinator.enabled");
    expect(coordinatorRefusal("hub")).toContain("hub");
    expect(coordinatorRefusal("hub")).not.toContain("set coordinator.enabled to true");
  });
});
