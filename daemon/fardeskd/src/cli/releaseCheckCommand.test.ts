// `fardeskd release-check`: the check the install scripts call. Real packages, real keys made at test time, the real CLI.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCaptured, writeCliConfig } from "../../test/support/cliConfig.js";
import { makeTempDir } from "../../test/support/env.js";
import { makeRelease, makeTestPublisher } from "../../test/support/release.js";
import type { Release } from "../../test/support/release.js";
import { keyIdOf } from "../update/publisherKey.js";
import { NO_TRUSTED_KEY_LINE } from "./releaseCheckCommand.js";

const publisher = makeTestPublisher();
const keyId = keyIdOf(Buffer.from(publisher.publicLine.slice("ed25519:".length), "base64"));

/** A config whose update.trustedKeys holds `keys`. */
const configTrusting = (keys: string[]): string => writeCliConfig({ claudeHome: makeTempDir("fdrc-home-"), port: 1, overrides: { update: { trustedKeys: keys } } }).path;

/** The package and (unless null) its signature document in a folder, as a release source holds them. */
function files(release: Release, signature: string | null): { tgz: string; sig: string } {
  const dir = makeTempDir("fdrc-");
  const tgz = join(dir, "release.tgz");
  const sig = join(dir, "release-signature.json");
  writeFileSync(tgz, release.bytes);
  if (signature !== null) writeFileSync(sig, signature);
  return { tgz, sig };
}

async function check(config: string, args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  return runCaptured(["release-check", ...args, "--config", config]);
}

describe("release-check with no trusted key", () => {
  it("says so in one line and exits 3, also without a config file: nothing is checked", async () => {
    const release = makeRelease("999.0.0");
    const { tgz, sig } = files(release, publisher.sign(release));
    for (const config of [configTrusting([]), join(makeTempDir("fdrc-none-"), "config.json")]) {
      expect(await check(config, [])).toEqual({ code: 3, out: [NO_TRUSTED_KEY_LINE], err: [] });
      expect(await check(config, [tgz, sig])).toEqual({ code: 3, out: [NO_TRUSTED_KEY_LINE], err: [] });
    }
  });
});

describe("release-check with a trusted key", () => {
  const config = configTrusting([publisher.publicLine]);

  it("lists the key ids it trusts", async () => {
    expect(await check(config, [])).toEqual({ code: 0, out: [`trusted publisher keys: ${keyId}`], err: [] });
  });

  it("trusts the source's publisher keys first, then the config's (a stand-in list for the source's)", async () => {
    const source = makeTestPublisher().publicLine;
    const sourceId = keyIdOf(Buffer.from(source.slice("ed25519:".length), "base64"));
    const result = await runCaptured(["release-check", "--config", config], { publisherKeys: [source] });
    expect(result).toEqual({ code: 0, out: [`trusted publisher keys: ${sourceId}, ${keyId}`], err: [] });
  });

  it("verifies a package signed with it, also when the version is the one the repository asks for", async () => {
    const release = makeRelease("999.0.0");
    const { tgz, sig } = files(release, publisher.sign(release));
    const result = await check(config, [tgz, sig, "--expect-version", "999.0.0"]);
    expect(result).toEqual({ code: 0, out: [`verified: version 999.0.0, signed with trusted key ${keyId}`], err: [] });
  });

  it("refuses a missing signature, another key, changed bytes and a signature for another version, each with its reason", async () => {
    const release = makeRelease("999.0.0");
    const other = makeTestPublisher();
    const cases: [string | null, Release, string][] = [
      [null, release, "came without a signature"],
      [other.sign(release), release, "which this machine does not trust"],
      [publisher.sign(makeRelease("999.0.0", "#!/bin/sh\necho changed\n")), release, "the signature belongs to another package"],
      [publisher.sign(release, "999.0.1"), release, "the package is version 999.0.0, but its signature is for version 999.0.1"],
    ];
    for (const [signature, sent, reason] of cases) {
      const { tgz, sig } = files(sent, signature);
      const result = await check(config, [tgz, sig]);
      expect(result.code).toBe(1);
      expect(result.out).toEqual([]);
      expect(result.err).toHaveLength(1);
      expect(result.err[0]).toMatch(/^refused: /);
      expect(result.err[0]).toContain(reason);
    }
  });

  it("refuses a package of another version than the repository asks for", async () => {
    const release = makeRelease("999.0.0");
    const { tgz, sig } = files(release, publisher.sign(release));
    const result = await check(config, [tgz, sig, "--expect-version", "999.1.0"]);
    expect(result.code).toBe(1);
    expect(result.err).toEqual(["refused: the repository asks for version 999.1.0, but the package is version 999.0.0"]);
  });

  it("refuses an older version unless it was named on purpose", async () => {
    const release = makeRelease("0.0.1");
    const { tgz, sig } = files(release, publisher.sign(release));
    const refused = await check(config, [tgz, sig]);
    expect(refused.code).toBe(1);
    expect(refused.err[0]).toContain("refused: the package is version 0.0.1, older than the installed version");
    expect((await check(config, [tgz, sig, "--allow-older"])).code).toBe(0);
  });

  it("refuses a file that is no release package after its signature verified", async () => {
    const notARelease: Release = { ...makeRelease("999.0.0"), bytes: Buffer.from("not a tarball") };
    const { tgz, sig } = files(notARelease, publisher.sign(notARelease));
    const result = await check(config, [tgz, sig]);
    expect(result.code).toBe(1);
    expect(result.err[0]).toContain("refused: the body is not a release package");
  });

  it("says plainly when the package is missing, and wants both files or none", async () => {
    const missing = await check(config, [join(makeTempDir("fdrc-empty-"), "release.tgz"), "x.json"]);
    expect(missing.code).toBe(1);
    expect(missing.err[0]).toContain("refused: there is no release package at");
    expect((await check(config, ["only-one.tgz"])).code).toBe(2);
  });
});

it("a malformed key line in the config stops the check instead of turning it off", async () => {
  const result = await check(configTrusting(["ed25519:not-a-key"]), []);
  expect(result.code).toBe(1);
  expect(result.err[0]).toContain("update.trustedKeys entry 1 is not a key line");
});
