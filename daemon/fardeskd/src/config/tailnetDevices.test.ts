import { describe, expect, it } from "vitest";
import { createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { runCommand } from "./bind.js";
import { listTailnetDevices } from "./tailnetDevices.js";

const STATUS = {
  BackendState: "Running",
  Self: { HostName: "Laptop", DNSName: "laptop.example.ts.net.", OS: "macOS", TailscaleIPs: ["100.64.0.1", "fd7a::1"], Online: true },
  Peer: {
    "nodekey:a": { HostName: "studio", DNSName: "studio.example.ts.net.", OS: "macOS", TailscaleIPs: ["100.64.0.2"], Online: true },
    "nodekey:b": { HostName: "localhost", DNSName: "test-phone.example.ts.net.", OS: "iOS", TailscaleIPs: ["100.64.0.3"], Online: false },
    "nodekey:c": { HostName: "tv", OS: "tvOS", TailscaleIPs: ["100.64.0.4"] },
    "nodekey:d": { HostName: "exit", DNSName: "exit.mullvad.ts.net.", OS: "", TailscaleIPs: ["100.64.0.5"], Online: true, Tags: ["tag:mullvad-exit-node"] },
    "nodekey:e": { HostName: "no-address", OS: "linux" },
  },
};

function fakeWith(status: unknown): string {
  const fake = createFakeTailscale("100.64.0.1");
  fake.setStatus(typeof status === "string" ? status : JSON.stringify(status));
  return fake.binary;
}

describe("listTailnetDevices", () => {
  it("lists this computer first, then the others with a name people know, their system and whether they are online", async () => {
    const devices = await listTailnetDevices(fakeWith(STATUS), runCommand);
    expect(devices).toEqual([
      { name: "laptop", address: "100.64.0.1", os: "macOS", online: true, self: true, kind: "computer" },
      { name: "studio", address: "100.64.0.2", os: "macOS", online: true, self: false, kind: "computer" },
      { name: "test-phone", address: "100.64.0.3", os: "iOS", online: false, self: false, kind: "phone or tablet" },
      { name: "tv", address: "100.64.0.4", os: "tvOS", online: false, self: false, kind: "other" },
    ]);
  });

  it("answers an empty list when Tailscale has no other device, and throws when the answer is not its JSON", async () => {
    expect(await listTailnetDevices(fakeWith({ BackendState: "Running", Peer: null }), runCommand)).toEqual([]);
    await expect(listTailnetDevices(fakeWith("no json"), runCommand)).rejects.toThrow();
  });
});
