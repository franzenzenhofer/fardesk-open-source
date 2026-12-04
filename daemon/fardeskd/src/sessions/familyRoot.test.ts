// The project folder of a chat (#242), on real folders: repositories, linked worktrees and catch-all folders.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createFamilyRoots, familyRoot, repositoryRoot } from "./familyRoot.js";

/** A home folder with a folder of projects: `dev/app` and `dev/site` are repositories, `notes` is a plain folder. */
function homeWithProjects(): { home: string; dev: string; app: string; site: string; notes: string } {
  const home = makeTempDir();
  const dev = join(home, "dev");
  const app = join(dev, "app");
  const site = join(dev, "site");
  const notes = join(home, "notes");
  for (const folder of [join(app, ".git"), join(app, "daemon", "src"), join(site, ".git"), notes]) mkdirSync(folder, { recursive: true });
  return { home, dev, app, site, notes };
}

describe("the project folder of a chat", () => {
  it("is the root of its repository, also from a folder inside it", () => {
    const { home, app } = homeWithProjects();
    expect(familyRoot(app, home)).toBe(app);
    expect(familyRoot(join(app, "daemon", "src"), home)).toBe(app);
  });

  it("is the repository a linked worktree was made from, wherever the worktree lies", () => {
    const { home, app, dev } = homeWithProjects();
    const inside = join(app, ".claude", "worktrees", "agent-1");
    const beside = join(dev, "app-review");
    for (const [folder, name] of [[inside, "agent-1"], [beside, "app-review"]] as const) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, ".git"), `gitdir: ${join(app, ".git", "worktrees", name)}\n`);
      expect(familyRoot(folder, home)).toBe(app);
    }
  });

  it("is the folder itself for a submodule or a relative gitdir that is no worktree", () => {
    const { home, app } = homeWithProjects();
    const sub = join(app, "vendor", "lib");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, ".git"), "gitdir: ../../.git/modules/lib\n");
    expect(repositoryRoot(sub)).toBe(sub);
    expect(familyRoot(sub, home)).toBe(sub);
  });

  it("is the folder itself when no repository holds it, also when the folder is gone", () => {
    const { home, notes } = homeWithProjects();
    expect(familyRoot(notes, home)).toBe(notes);
    expect(familyRoot(join(notes, "gone"), home)).toBe(join(notes, "gone"));
  });

  it("is none for the home folder, a folder above it, the filesystem root and a folder of projects", () => {
    const { home, dev } = homeWithProjects();
    expect(familyRoot(home, home)).toBeNull();
    expect(familyRoot(join(home, ".."), home)).toBeNull();
    expect(familyRoot("/", home)).toBeNull();
    expect(familyRoot(dev, home)).toBeNull();
  });

  it("does not make a repository in the home folder (dotfiles) the project of the folders below it", () => {
    const { home, notes, dev } = homeWithProjects();
    mkdirSync(join(home, ".git"));
    expect(familyRoot(notes, home)).toBe(notes);
    expect(familyRoot(dev, home)).toBeNull();
    expect(familyRoot(home, home)).toBeNull();
  });

  it("looks at a folder again only after a while", () => {
    const { home, notes } = homeWithProjects();
    let now = 0;
    const rootOf = createFamilyRoots(home, () => now);
    expect(rootOf(join(notes, "a"))).toBe(join(notes, "a"));
    mkdirSync(join(notes, ".git"));
    expect(rootOf(join(notes, "a"))).toBe(join(notes, "a"));
    now = 600_000;
    expect(rootOf(join(notes, "a"))).toBe(notes);
  });
});
