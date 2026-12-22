// The Fardesk skill in the skills folders of the agents: installed once per real folder, updated, removed, and never
// written over a skill of the same name that is not ours.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { captureIo, runWithoutProcesses, writeCliConfig } from "../../test/support/cliConfig.js";
import { makeTempDir } from "../../test/support/env.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { SKILL_MARKER, skillPathIn, skillSource } from "../skill/skillCopy.js";
import { USAGE, runCli } from "./index.js";

type Place = { home: string; run: (args: string[]) => Promise<{ code: number; out: string }> };

/** A user home with one Claude home and a Codex home; `overrides` go into the config. */
function place(overrides: Record<string, unknown> = {}): Place {
  const home = makeTempDir("fds-");
  for (const folder of [".claude", ".codex"]) mkdirSync(join(home, folder));
  const { path } = writeCliConfig({ claudeHome: join(home, ".claude"), port: 1, overrides: { codexHomes: [join(home, ".codex")], ...overrides } });
  const run = async (args: string[]): Promise<{ code: number; out: string }> => {
    const io = captureIo({ HOME: home });
    const code = await runCli([...args, "--config", path], io, { createOwned: createRealOwned, run: runWithoutProcesses, publisherKeys: [] });
    return { code, out: [...io.out, ...io.err].join("\n") };
  };
  return { home, run };
}

const claudeSkill = (home: string): string => skillPathIn(join(home, ".claude/skills"));
const sharedSkill = (home: string): string => skillPathIn(join(home, ".agents/skills"));

describe("fardeskd install-skill", () => {
  it("installs the skill for every agent, says unchanged the second time, and shows in status", async () => {
    const { home, run } = place();
    expect((await run(["status"])).out).toContain(`skill ${claudeSkill(home)}: not installed`);
    expect((await run(["install-skill", "--dry-run"])).out).toContain("would be installed");
    expect(existsSync(claudeSkill(home))).toBe(false);
    const first = await run(["install-skill"]);
    expect(first).toEqual({ code: 0, out: [`skill ${claudeSkill(home)}: installed`, `skill ${sharedSkill(home)}: installed`].join("\n") });
    for (const path of [claudeSkill(home), sharedSkill(home)]) expect(readFileSync(path, "utf8")).toBe(skillSource());
    expect((await run(["install-skill"])).out).not.toMatch(/: (installed|updated)$/m);
    expect((await run(["status"])).out).toContain(`skill ${claudeSkill(home)}: installed`);
  });

  it("updates an older copy of its own and leaves a foreign skill and a link alone, also on uninstall", async () => {
    const { home, run } = place();
    mkdirSync(dirname(claudeSkill(home)), { recursive: true });
    writeFileSync(claudeSkill(home), `---\nname: fardesk\n---\n${SKILL_MARKER} -->\nan older text\n`);
    mkdirSync(dirname(sharedSkill(home)), { recursive: true });
    writeFileSync(sharedSkill(home), `---\nname: fardesk\n---\nmine, it only quotes ${SKILL_MARKER}\n`);
    const { out } = await run(["install-skill"]);
    expect(out).toContain(`skill ${claudeSkill(home)}: updated`);
    expect(out).toContain(`skill ${sharedSkill(home)}: another skill has this name, left alone`);
    expect(readFileSync(sharedSkill(home), "utf8")).toContain("mine");
    await run(["uninstall-skill"]);
    expect(existsSync(dirname(claudeSkill(home)))).toBe(false);
    expect(readFileSync(sharedSkill(home), "utf8")).toContain("mine");
    const elsewhere = makeTempDir("fdl-");
    symlinkSync(elsewhere, dirname(claudeSkill(home)));
    expect((await run(["install-skill"])).out).toContain("a symbolic link, left alone");
    expect(existsSync(join(elsewhere, "SKILL.md"))).toBe(false);
  });

  it("finishes what an interrupted install left behind, and never writes through a link next to it", async () => {
    const { home, run } = place({ codexHomes: [] });
    const own = dirname(claudeSkill(home));
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, ".fardesk-skill-00000000-0000-4000-8000-000000000000.tmp"), "half");
    expect((await run(["install-skill"])).out).toContain(`skill ${claudeSkill(home)}: installed`);
    const victim = join(home, "victim.txt");
    writeFileSync(victim, "mine");
    symlinkSync(victim, `${claudeSkill(home)}.new`);
    writeFileSync(claudeSkill(home), skillSource().replace("# Fardesk\n", "# Older\n"));
    expect((await run(["install-skill"])).out).toContain(`skill ${claudeSkill(home)}: updated`);
    expect(readFileSync(victim, "utf8")).toBe("mine");
    expect(lstatSync(claudeSkill(home)).isFile()).toBe(true);
  });

  it("names a folder it cannot read and goes on: status, uninstall and the other folders", async () => {
    const { home, run } = place();
    const skills = join(home, ".claude/skills");
    mkdirSync(join(skills, "fardesk/SKILL.md"), { recursive: true });
    expect((await run(["status"])).out).toContain(`skill ${claudeSkill(home)}: another skill has this name, left alone`);
    chmodSync(skills, 0o000);
    try {
      const status = (await run(["status"])).out;
      expect(status).toContain(`skill ${claudeSkill(home)}: cannot be read (`);
      expect(status).toContain(`  - make ${skills} readable for this user`);
      expect((await run(["uninstall", "--dry-run"])).out).toContain(`left alone skill ${claudeSkill(home)}: cannot be read (`);
      const installed = await run(["install-skill"]);
      expect(installed.code).toBe(1);
      expect(installed.out).toContain(`skill ${sharedSkill(home)}: installed`);
    } finally {
      chmodSync(skills, 0o755);
    }
  });

  it("writes a skills folder that two homes share only once, and nothing for a home that does not exist", async () => {
    const other = makeTempDir("fdo-");
    const { home, run } = place({ claudeHomes: [other, join(other, "not-there")], codexHomes: [] });
    mkdirSync(join(home, ".claude/skills"), { recursive: true });
    symlinkSync(join(home, ".claude/skills"), join(other, "skills"));
    const { out } = await run(["install-skill"]);
    expect(out.split("\n")).toHaveLength(1);
    expect(existsSync(claudeSkill(home))).toBe(true);
    expect(existsSync(join(other, "not-there"))).toBe(false);
  });

  it("is part of homes add and of the uninstall plan", async () => {
    const { home, run } = place();
    const added = join(home, ".claude-second");
    mkdirSync(added);
    expect((await run(["homes", "add", added])).out).toContain(`skill ${skillPathIn(join(added, "skills"))}: installed`);
    const broken = join(home, ".claude-third");
    mkdirSync(broken);
    symlinkSync(join(home, "not-there/skills"), join(broken, "skills"));
    const third = (await run(["homes", "add", broken])).out;
    expect(third).toMatch(/SKILL\.md: failed: .*The home is added/);
    // it went on to the reload: the daemon of this config is not there
    expect(third).toContain("could not reach the daemon");
    const plan = (await run(["uninstall", "--dry-run"])).out;
    expect(plan).toContain(`remove     Fardesk skill ${skillPathIn(join(added, "skills"))}`);
    expect(plan).toContain(`gone       Fardesk skill: no ${claudeSkill(home)}`);
  });
});

describe("the skill text", () => {
  const text = skillSource();
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";

  it("has the marker, the name and a description within the limits of the agents", () => {
    expect(text).toContain(SKILL_MARKER);
    expect(frontmatter).toMatch(/^name: fardesk$/m);
    const description = /^description: (.+)$/m.exec(frontmatter)?.[1] ?? "";
    expect(description).toMatch(/^Use when /);
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  it("names only commands this version has, and guards every injected one: a failing one would keep the whole skill away", () => {
    const named = [...text.matchAll(/fardeskd ([a-z][a-z-]+)/g)].map((match) => match[1] ?? "").filter((word) => word !== "runs");
    expect(new Set(named).size).toBeGreaterThan(5);
    for (const command of named) expect(USAGE).toContain(`  ${command}`);
    const injected = [...text.matchAll(/!`([^`]+)`/g)].map((match) => match[1] ?? "");
    expect(injected.length).toBeGreaterThan(0);
    for (const command of injected) expect(command).toMatch(/ 2>&1 \|\| true$/);
  });
});
