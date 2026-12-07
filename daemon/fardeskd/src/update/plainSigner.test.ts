// N-2 of the security review of 2026-12-01: the release package is signed while the publisher's private key is on the
// signer's stdin. The signer ran under tsx and imported zod and the daemon's sources, so a compromised development
// dependency would have seen the key. The signer is now one file that plain `node` runs and that imports only Node's own
// modules; its signature is the daemon's, byte for byte.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { makePublisherKeyPair, parsePublicKeyLine } from "./publisherKey.js";
import { signRelease, verifyRelease } from "./signature.js";

const DAEMON = join(import.meta.dirname, "..", "..");
const SIGNER = join(DAEMON, "scripts", "sign-release.mjs");
const BUILD_RELEASE = join(DAEMON, "..", "..", "deploy", "build-release.sh");

function aPackage(): string {
  const path = join(makeTempDir("fdsign-"), "release.tgz");
  writeFileSync(path, Buffer.from("a release package, any bytes \u0000ÿ"));
  return path;
}

describe("the plain-node release signer (N-2)", () => {
  it("signs exactly as the daemon does, and the daemon's check takes the signature", () => {
    const { privatePem, publicLine } = makePublisherKeyPair();
    const path = aPackage();
    const output = execFileSync(process.execPath, [SIGNER, path, "4.33.0"], { input: privatePem, cwd: makeTempDir("fdsign-cwd-") }).toString("utf8");
    expect(output).toBe(`${JSON.stringify(signRelease(readFileSync(path), "4.33.0", privatePem))}\n`);
    expect(verifyRelease(readFileSync(path), output, [parsePublicKeyLine(publicLine)])).toMatchObject({ version: "4.33.0" });
  });

  it("imports nothing but Node's own modules and the plain release rules (plainModules.test.ts holds those to the same)", () => {
    const source = readFileSync(SIGNER, "utf8");
    const imported = [...source.matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/gu)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
    expect(imported.length).toBeGreaterThan(0);
    expect(imported.filter((name) => !name.startsWith("node:") && name !== "../src/update/releaseRules.mjs")).toEqual([]);
  });

  it("says how to call it, refuses a version that could be read two ways, and never prints the key", () => {
    const { privatePem } = makePublisherKeyPair();
    const path = aPackage();
    const usage = spawnSync(process.execPath, [SIGNER, path], { input: privatePem });
    expect(usage.status).toBe(2);
    expect(usage.stderr.toString("utf8")).toContain("usage:");
    const twoWays = spawnSync(process.execPath, [SIGNER, path, "4.33.0\nsha256 0"], { input: privatePem });
    expect(twoWays.status).toBe(1);
    const broken = spawnSync(process.execPath, [SIGNER, path, "4.33.0"], { input: "-----BEGIN PRIVATE KEY-----\nnot a key\n-----END PRIVATE KEY-----\n" });
    expect(broken.status).toBe(1);
    for (const run of [usage, twoWays, broken]) expect(`${run.stdout.toString("utf8")}${run.stderr.toString("utf8")}`).not.toContain("PRIVATE KEY");
  });

  it("is what the release build runs, under plain node, never tsx", () => {
    const script = readFileSync(BUILD_RELEASE, "utf8");
    expect(script).toContain("node scripts/sign-release.mjs");
    expect(script).not.toContain("release-key.ts sign");
  });
});
