// SEC-10, F10: the relay's host name was checked, not the address it resolves to. Every address a name resolves to must
// be public before the daemon connects, and the connection goes to the address that was checked.
import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import { addressProblem, checkedLookup } from "./relayAddress.js";
import type { ResolvedAddress } from "./relayAddress.js";

describe("addressProblem", () => {
  it.each([
    "127.0.0.1", "127.8.9.10", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "100.127.255.254", "224.0.0.1", "255.255.255.255", "240.0.0.1",
    "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "fc00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:100.64.0.9",
    "64:ff9b::a00:1", "2002:a00:1::1",
  ])("refuses %s", (address) => {
    expect(addressProblem(address)).not.toBeNull();
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "192.169.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("accepts %s", (address) => {
    expect(addressProblem(address)).toBeNull();
  });

  it("refuses what is not an address at all", () => {
    expect(addressProblem("relay.example.com")).not.toBeNull();
  });
});

type LookupAnswer = { error: Error | null; addresses: LookupAddress[] };

/** Calls the lookup the way `net.connect` does with `all: true` (Node's default since happy eyeballs). */
async function lookUp(lookup: ReturnType<typeof checkedLookup>, host: string): Promise<LookupAnswer> {
  return new Promise((resolve) => {
    lookup(host, { all: true }, (error: Error | null, addresses: string | LookupAddress[]) => {
      resolve({ error, addresses: Array.isArray(addresses) ? addresses : [] });
    });
  });
}

describe("checkedLookup", () => {
  const resolver = (answers: ResolvedAddress[][]): { resolve: (host: string) => Promise<ResolvedAddress[]>; asked: string[] } => {
    const asked: string[] = [];
    return { asked, resolve: async (host): Promise<ResolvedAddress[]> => { asked.push(host); return Promise.resolve(answers[asked.length - 1] ?? []); } };
  };

  it("hands the connection exactly the addresses it checked, after one lookup", async () => {
    const dns = resolver([[{ address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }], [{ address: "10.0.0.5", family: 4 }]]);
    const answer = await lookUp(checkedLookup(dns.resolve, false), "relay.example.com");
    expect(answer).toEqual({ error: null, addresses: [{ address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }] });
    expect(dns.asked).toEqual(["relay.example.com"]);
  });

  it("answers a single address when the caller asks for one", async () => {
    const dns = resolver([[{ address: "8.8.8.8", family: 4 }]]);
    const single = await new Promise<[Error | null, unknown, unknown]>((resolve) => {
      checkedLookup(dns.resolve, false)("relay.example.com", {}, (error: Error | null, address: unknown, family: unknown) => { resolve([error, address, family]); });
    });
    expect(single).toEqual([null, "8.8.8.8", 4]);
  });

  it("refuses the name when any one of its addresses is loopback, link-local, private or in the tailnet", async () => {
    for (const bad of ["127.0.0.1", "169.254.169.254", "192.168.1.9", "100.64.0.77", "fd7a:115c:a1e0::5", "::1"]) {
      const dns = resolver([[{ address: "8.8.8.8", family: 4 }, { address: bad, family: bad.includes(":") ? 6 : 4 }]]);
      const answer = await lookUp(checkedLookup(dns.resolve, false), "relay.example.com");
      expect(answer.error?.message, bad).toBe(`the relay host relay.example.com resolves to ${bad}, which is not a public address`);
      expect(answer.addresses).toEqual([]);
    }
  });

  it("refuses a name that resolves to nothing", async () => {
    const answer = await lookUp(checkedLookup(resolver([[]]).resolve, false), "relay.example.com");
    expect(answer.error?.message).toBe("the relay host relay.example.com resolves to no address");
  });

  it("lets a loopback address through only where loopback is allowed (the test sandbox), and nothing else private", async () => {
    const loopback = [{ address: "127.0.0.1", family: 4 }];
    expect((await lookUp(checkedLookup(resolver([loopback]).resolve, true), "relay.example.com")).addresses).toEqual(loopback);
    expect((await lookUp(checkedLookup(resolver([[{ address: "10.0.0.5", family: 4 }]]).resolve, true), "relay.example.com")).error).not.toBeNull();
  });
});
