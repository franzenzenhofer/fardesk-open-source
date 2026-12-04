// The address behind the relay's name (SEC-10, F10). The relay URL's host name is checked when a phone hands it over
// (contract/relayUrl.ts); here every address the name resolves to is checked before each connection, and the connection
// goes to exactly those checked addresses (the lookup `net.connect` uses), so a second answer of a name server cannot
// aim the daemon at loopback, link-local, a private network or the tailnet.
import { BlockList, isIP } from "node:net";
import type { LookupAddress, LookupOptions } from "node:dns";
import { lookup as systemLookup } from "node:dns/promises";

export type ResolvedAddress = { address: string; family: number };
/** Every address a host name resolves to. */
export type Resolve = (hostname: string) => Promise<ResolvedAddress[]>;

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
/** The shape of the `lookup` option of `net.connect`, `http.request` and `https.request`. */
export type Lookup = (hostname: string, options: LookupOptions, callback: LookupCallback) => void;

export const systemResolve: Resolve = async (hostname) => systemLookup(hostname, { all: true, order: "verbatim" });

/** Addresses no relay may sit behind: this computer, its links, private networks, the tailnet, and what is not unicast. */
const NOT_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["100::", 64], ["2001:db8::", 32],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, "ipv6");
}

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");

const HEX_GROUP = 16;
const BYTE = 8;
const BYTE_MASK = 0xff;

/** The IPv4 address an IPv6 address carries in its last 32 bits. */
function lastIpv4(groups: number[]): string {
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return [high >> BYTE, high & BYTE_MASK, low >> BYTE, low & BYTE_MASK].join(".");
}

/** An IPv4 tail ("10.0.0.1") as the two 16-bit groups it fills ("a00:1"). */
function ipv4AsGroups(ipv4: string): string {
  const [a = 0, b = 0, c = 0, d = 0] = ipv4.split(".").map(Number);
  return [(a << BYTE) | b, (c << BYTE) | d].map((group) => group.toString(HEX_GROUP)).join(":");
}

/** The eight 16-bit groups of an IPv6 address (with an IPv4 tail, as in `::ffff:10.0.0.1`). */
function groupsOf(address: string): number[] {
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1];
  const text = tail === undefined ? address : address.replace(tail, ipv4AsGroups(tail));
  const [head = "", rest] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = rest === undefined || rest === "" ? [] : rest.split(":");
  const middle = Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...(rest === undefined ? [] : middle), ...right].map((group) => Number.parseInt(group, HEX_GROUP));
}

/**
 * The IPv4 address that an IPv6 address stands for, when it is one of the forms that reach IPv4: mapped (`::ffff:0:0/96`),
 * NAT64 (`64:ff9b::/96`) or 6to4 (`2002::/16`, the address in its second and third groups). Null for any other.
 */
function embeddedIpv4(address: string): string | null {
  const groups = groupsOf(address);
  const zeros = (count: number): boolean => groups.slice(0, count).every((group) => group === 0);
  if (zeros(5) && groups[5] === 0xffff) return lastIpv4(groups);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) return lastIpv4(groups);
  if (groups[0] === 0x2002) return lastIpv4([0, 0, 0, 0, 0, 0, groups[1] ?? 0, groups[2] ?? 0]);
  return null;
}

/** Why the relay may not sit at `address`, or null when it is a public unicast address. */
export function addressProblem(address: string): string | null {
  const family = isIP(address);
  if (family === 0) return "not an IP address";
  if (family === 6) {
    const inner = embeddedIpv4(address);
    if (inner !== null) return addressProblem(inner);
  }
  return NOT_PUBLIC.check(address, family === 4 ? "ipv4" : "ipv6") ? "not a public address" : null;
}

const isLoopback = (address: string): boolean => {
  const family = isIP(address);
  return family !== 0 && LOOPBACK.check(address, family === 4 ? "ipv4" : "ipv6");
};

function refusal(message: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(message);
  error.code = "ERELAYADDRESS";
  return error;
}

/**
 * The checked addresses of `hostname`, or why there are none: every one must be public (`allowLoopback`: a loopback one
 * too, the test sandbox's seam). One lookup, whatever it answers.
 */
export async function checkedAddresses(hostname: string, resolve: Resolve, allowLoopback: boolean): Promise<ResolvedAddress[]> {
  const addresses = isIP(hostname) === 0 ? await resolve(hostname) : [{ address: hostname, family: isIP(hostname) }];
  if (addresses.length === 0) throw refusal(`the relay host ${hostname} resolves to no address`);
  const bad = addresses.find(({ address }) => addressProblem(address) !== null && !(allowLoopback && isLoopback(address)));
  if (bad !== undefined) throw refusal(`the relay host ${hostname} resolves to ${bad.address}, which is not a public address`);
  return addresses;
}

/** A `lookup` for `net.connect`: the connection goes only to an address this check passed. */
export function checkedLookup(resolve: Resolve, allowLoopback: boolean): Lookup {
  return (hostname, options, callback) => {
    checkedAddresses(hostname, resolve, allowLoopback).then(
      (addresses) => {
        const wanted = options.family === 4 || options.family === 6 ? addresses.filter(({ family }) => family === options.family) : addresses;
        if (wanted.length === 0) {
          callback(refusal(`the relay host ${hostname} has no IPv${String(options.family)} address`), []);
          return;
        }
        if (options.all === true) callback(null, wanted);
        else callback(null, wanted[0]?.address ?? "", wanted[0]?.family);
      },
      (error: unknown) => { callback(error instanceof Error ? error : refusal(String(error)), []); },
    );
  };
}
