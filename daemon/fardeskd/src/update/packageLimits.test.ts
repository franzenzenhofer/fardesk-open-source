// F12: what an update package may hold. It is judged before tar runs (kinds of entries, names, count, unpacked size)
// and again on what tar unpacked, so a package that breaks a rule leaves nothing behind.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { makeRelease } from "../../test/support/release.js";
import { paxRecord, releaseEntries, tarArchive, tarGz } from "../../test/support/tarBuilder.js";
import type { TarEntry } from "../../test/support/tarBuilder.js";
import { FardeskError } from "../core/errors.js";
import { unpackRelease } from "./installer.js";
import { RELEASE_PACKAGE_LIMITS, checkUnpacked } from "./packageCheck.js";
import type { PackageLimits } from "./packageCheck.js";
import { updatePaths } from "./paths.js";
import type { UpdatePaths } from "./paths.js";

function staged(bytes: Buffer): UpdatePaths {
  const paths = updatePaths(makeTempDir("fdpkg-"));
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.stagedPackage, bytes);
  return paths;
}

/** The refusal of `bytes`, and what was left in the unpacked folder. */
async function refusal(bytes: Buffer, limits: PackageLimits = RELEASE_PACKAGE_LIMITS): Promise<{ message: string; left: string[] }> {
  const paths = staged(bytes);
  const error = await unpackRelease(paths, limits).then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(FardeskError);
  expect((error as FardeskError).code).toBe("invalid_request");
  return { message: (error as FardeskError).message, left: existsSync(paths.unpackedDir) ? readdirSync(paths.unpackedDir) : [] };
}

const withExtra = (...extra: TarEntry[]): Buffer => tarGz([...releaseEntries(), ...extra]);

describe("an update package (F12)", () => {
  it("unpacks a release made of files and folders, by hand and by the system's tar, and returns its version", async () => {
    expect(await unpackRelease(staged(tarGz(releaseEntries("4.40.0"))))).toBe("4.40.0");
    expect(await unpackRelease(staged(makeRelease("4.40.1").bytes))).toBe("4.40.1");
  });

  it("refuses a symbolic link before tar writes a byte, also one the system's tar packed", async () => {
    const dir = makeTempDir("fdlink-");
    mkdirSync(join(dir, "src", "dist"), { recursive: true });
    writeFileSync(join(dir, "src", "package.json"), JSON.stringify({ name: "fardeskd", version: "9.9.9" }));
    writeFileSync(join(dir, "src", "install-local.sh"), "#!/bin/sh\n");
    symlinkSync(makeTempDir("fdoutside-"), join(dir, "src", "dist", "elsewhere"));
    execFileSync("tar", ["-czf", join(dir, "release.tgz"), "-C", join(dir, "src"), "."]);
    for (const bytes of [readFileSync(join(dir, "release.tgz")), withExtra({ name: "./dist/elsewhere", type: "2", linkName: "/etc" })]) {
      const { message, left } = await refusal(bytes);
      expect(message).toContain("a symbolic link (./dist/elsewhere)");
      expect(message).toContain("only files and folders");
      expect(left).toEqual([]);
    }
  });

  it("refuses hard links, devices, named pipes, sparse files and every kind it does not know", async () => {
    const kinds: Record<string, string> = { "1": "a hard link", "3": "a character device", "4": "a block device", "6": "a named pipe", "7": "a contiguous file", S: "a sparse file", g: "a global pax header", K: "a long link name", V: "an entry of kind V" };
    for (const [type, words] of Object.entries(kinds)) {
      const { message, left } = await refusal(withExtra({ name: "./dist/odd", type, linkName: "./dist/main.js" }));
      expect(message).toContain(`${words} (./dist/odd)`);
      expect(left).toEqual([]);
    }
  });

  it("refuses a name that is absolute or climbs out with .., also when a pax or GNU long-name header carries it", async () => {
    const packages: [string, Buffer][] = [
      ["../evil", withExtra({ name: "../evil", body: "x" })],
      ["/tmp/evil", withExtra({ name: "/tmp/evil", body: "x" })],
      ["./dist/../../evil", withExtra({ name: "./dist/../../evil", type: "5" })],
      ["../../evil", withExtra({ name: "./PaxHeader", type: "x", body: paxRecord("path", "../../evil") }, { name: "./dist/harmless", body: "x" })],
      ["../evil", withExtra({ name: "././@LongLink", type: "L", body: "../evil\0", magic: "gnu" }, { name: "./dist/harmless", body: "x", magic: "gnu" })],
    ];
    for (const [name, bytes] of packages) {
      const { message, left } = await refusal(bytes);
      expect(message).toContain(`a name outside its folder (${name})`);
      expect(left).toEqual([]);
    }
  });

  it("counts the unpacked size from the headers before tar runs, also the size a pax header gives", async () => {
    const small = { maxBytes: 1000, maxEntries: 100 };
    expect((await refusal(withExtra({ name: "./dist/big.js", body: "x".repeat(1001) }), small)).message).toContain("unpacks to more than 1000 bytes");
    const paxSized = withExtra({ name: "./PaxHeader", type: "x", body: paxRecord("size", "2000") }, { name: "./dist/big.js", body: "x".repeat(2000), size: 0 });
    expect((await refusal(paxSized, small)).message).toContain("unpacks to more than 1000 bytes");
    const stated = await refusal(tarGz([...releaseEntries(), { name: "./dist/bomb", size: RELEASE_PACKAGE_LIMITS.maxBytes + 1 }], false));
    expect(stated.message).toContain(`unpacks to more than ${RELEASE_PACKAGE_LIMITS.maxBytes} bytes`);
    expect(stated.left).toEqual([]);
  });

  it("refuses more files and folders than the limit", async () => {
    const { message, left } = await refusal(withExtra({ name: "./dist/a.js" }, { name: "./dist/b.js" }), { maxBytes: 1_000_000, maxEntries: 6 });
    expect(message).toContain("more than 6 files and folders");
    expect(left).toEqual([]);
  });

  it("refuses a body that is not gzip, also a plain tar that some tar programs would read anyway", async () => {
    for (const bytes of [tarArchive(releaseEntries()), Buffer.from("this is not a tarball")]) {
      const { message, left } = await refusal(bytes);
      expect(message).toContain("not a release package");
      expect(left).toEqual([]);
    }
  });

  it("refuses an archive whose header checksum is wrong, before tar reads it", async () => {
    const archive = tarArchive(releaseEntries());
    archive[600] = (archive[600] ?? 0) ^ 0xff;
    const { message, left } = await refusal(execFileSync("gzip", ["-c"], { input: archive }));
    expect(message).toContain("not a release package");
    expect(left).toEqual([]);
  });

  it("refuses a folder its owner cannot open, and still leaves nothing behind", async () => {
    for (const mode of [0o000, 0o644]) {
      const { message, left } = await refusal(tarGz([...releaseEntries(), { name: "./dist/closed/", type: "5", mode }, { name: "./dist/closed/inside.js", body: "x" }]));
      expect(message).toContain("a folder its owner cannot open (dist/closed)");
      expect(left).toEqual([]);
    }
  });
});

describe("what tar unpacked (F12)", () => {
  it("holds only files and folders within the limits; anything else is refused by the second check", () => {
    const dir = makeTempDir("fdtree-");
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "main.js"), "x".repeat(10));
    expect(() => { checkUnpacked(dir, RELEASE_PACKAGE_LIMITS); }).not.toThrow();
    expect(() => { checkUnpacked(dir, { maxBytes: 9, maxEntries: 10 }); }).toThrow("unpacks to more than 9 bytes");
    expect(() => { checkUnpacked(dir, { maxBytes: 100, maxEntries: 1 }); }).toThrow("more than 1 files and folders");
    symlinkSync("/etc", join(dir, "dist", "elsewhere"));
    expect(() => { checkUnpacked(dir, RELEASE_PACKAGE_LIMITS); }).toThrow("a symbolic link (dist/elsewhere)");
  });
});
