// The rules that decide whether a release package is accepted are plain Node modules, so scripts/setup.sh can check the
// signed package of a first install from a fresh checkout, before (and without) `npm ci`. They may import only `node:`
// modules and each other; a registry package, tsx or the daemon's own TypeScript would bring the install back.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const UPDATE_DIR = import.meta.dirname;
const IMPORT_SPECIFIER = /\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gmu;
const plainModules = readdirSync(UPDATE_DIR).filter((name) => name.endsWith(".mjs"));

const specifiersOf = (file: string): string[] => [...readFileSync(join(UPDATE_DIR, file), "utf8").matchAll(IMPORT_SPECIFIER)].map((match) => match[1] ?? match[2] ?? match[3] ?? match[4] ?? "");

describe("the plain release modules", () => {
  it("are the ones the check is made of", () => {
    expect(plainModules).toEqual(expect.arrayContaining(["release-check.mjs", "releaseFiles.mjs", "releaseKeys.mjs", "releaseRules.mjs", "packageRules.mjs", "releaseVersion.mjs"]));
  });

  it.each(plainModules)("%s imports only node: modules and its sibling .mjs files, and is type-checked", (file) => {
    const specifiers = specifiersOf(file);
    expect(specifiers.filter((name) => !name.startsWith("node:") && !(/^\.\/[A-Za-z-]+\.mjs$/u.test(name) && plainModules.includes(name.slice(2))))).toEqual([]);
    expect(readFileSync(join(UPDATE_DIR, file), "utf8").startsWith("// @ts-check\n")).toBe(true);
  });
});
