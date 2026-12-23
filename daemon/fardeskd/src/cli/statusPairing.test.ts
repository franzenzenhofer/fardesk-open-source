// #584: `fardeskd status` says when no device can pair with this computer, before a phone has to be replaced.
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../test/support/claudeHome.js";
import { captureIo, writeCliConfig } from "../../test/support/cliConfig.js";
import { SELF_ADDRESS, createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { runCli } from "./index.js";

const NOBODY = "so no new device can pair with it";
const homes: ClaudeHome[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) home.dispose();
});

/** The lines of `status` on a computer whose Tailscale node has these tags (none = the owner's own login). */
async function statusOf(tags: string[] | undefined, overrides: Record<string, unknown> = {}): Promise<string[]> {
  const home = createClaudeHome();
  homes.push(home);
  const tailscale = createFakeTailscale(SELF_ADDRESS);
  tailscale.setDevice(SELF_ADDRESS, { name: "studio.example.ts.net.", login: "owner@example.com", ...(tags === undefined ? {} : { tags }) });
  const { path } = writeCliConfig({ claudeHome: home.dir, port: 1, overrides: { bind: { address: "tailscale", port: 1 }, ...overrides } });
  const io = captureIo();
  await runCli(["status", "--config", path], io, { createOwned: createRealOwned, tailscaleCommands: [tailscale.binary], stdoutIsTty: true, publisherKeys: [] });
  return io.out;
}

describe("status: who can pair", () => {
  it("names a tagged computer nobody can pair with, and the setting under To fix", async () => {
    const lines = await statusOf(["tag:server"]);
    expect(lines.filter((line) => line.startsWith("pairing: ") && line.includes(NOBODY))).toHaveLength(1);
    expect(lines.slice(lines.indexOf("To fix:")).join("\n")).toContain("pairing.allowedUsers");
  });

  it.each([
    ["a login of its own", undefined, {}],
    ["an allowed login", ["tag:server"], { pairing: { allowedUsers: ["owner@example.com"] } }],
    ["an allowed tag", ["tag:server"], { pairing: { allowedTags: ["tag:ci"] } }],
    ["a hub, where new devices pair", ["tag:server"], { hubAddress: "100.64.0.9" }],
  ])("says nothing on a computer with %s", async (_name, tags, overrides) => {
    expect((await statusOf(tags, overrides)).join("\n")).not.toContain(NOBODY);
  });
});
