// What the scrubber of a bug report knows of this computer (feature "bug-reports", #219): gathered at run time from the
// daemon's config, its chats, its paired devices, its peers and the system.
import { hostname, homedir, userInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { COMPUTER, DEVICE, FOLDER, HOME, LOCAL_ADDRESS, PEER, TAILNET_ADDRESS, USER } from "../../test/support/fakeComputer.js";
import { hostFacts, knownValuesOf } from "./known.js";
import type { KnownSources } from "./known.js";
import { scrub } from "./scrub.js";

const STATE_DIR = `${HOME}/.local/state/fardesk`;

const sources = (overrides: Partial<KnownSources> = {}): KnownSources => ({
  name: COMPUTER.toLowerCase(),
  displayName: COMPUTER,
  peers: [{ name: PEER, url: `http://${TAILNET_ADDRESS}:4780`, displayName: "Studio" }, { name: "far", url: "http://far-box.example.ts.net:4780" }],
  hubAddress: TAILNET_ADDRESS,
  claudeHomes: [{ path: `${HOME}/.claude`, name: ".claude" }],
  devices: [`${DEVICE} Phone`],
  folders: [FOLDER, `${STATE_DIR}/coordinator`, FOLDER],
  stateDir: STATE_DIR,
  host: { hostName: `${COMPUTER}.local`, userName: USER, home: HOME, addresses: [LOCAL_ADDRESS, "127.0.0.1", "::1"] },
  ...overrides,
});

describe("what the scrubber knows", () => {
  it("takes the computer's names, its addresses, the user, the home, the devices, the peers, the homes and the chat folders", () => {
    const known = knownValuesOf(sources());
    expect(known.computerNames).toEqual(expect.arrayContaining([COMPUTER.toLowerCase(), COMPUTER]));
    expect(known.addresses).toEqual(expect.arrayContaining([LOCAL_ADDRESS, TAILNET_ADDRESS, "far-box.example.ts.net", `${COMPUTER}.local`]));
    expect(known.addresses).not.toContain("127.0.0.1");
    expect(known.userNames).toEqual([USER]);
    expect(known.homePaths).toEqual([HOME]);
    expect(known.deviceNames).toEqual([`${DEVICE} Phone`]);
    expect(known.peerNames).toEqual(expect.arrayContaining([PEER, "Studio", "far", "far-box"]));
    expect(known.claudeHomes).toEqual([`${HOME}/.claude`, ".claude"]);
    expect(known.folders).toEqual([FOLDER]);
  });

  it("lets every one of them refuse a text, and the daemon's own state folder words pass", () => {
    const known = knownValuesOf(sources());
    for (const value of [COMPUTER, USER, DEVICE, PEER, FOLDER, LOCAL_ADDRESS, "far-box"]) expect(scrub(`it was ${value} again`, known).clean).toBe(false);
    expect(scrub("the state of the chat is local", known)).toEqual({ clean: true });
    expect(scrub("the home .claude has no hooks", known)).toEqual({ clean: true });
  });

  it("reads the system's own facts", () => {
    const facts = hostFacts();
    expect(facts.hostName).toBe(hostname());
    expect(facts.home).toBe(homedir());
    expect(facts.userName).toBe(userInfo().username);
    expect(facts.addresses.every((address) => address !== "127.0.0.1" && address !== "::1")).toBe(true);
  });
});
