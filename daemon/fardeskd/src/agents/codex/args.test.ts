import { describe, expect, it } from "vitest";
import { codexSchema } from "../../config/config.js";
import type { NewSessionRequest } from "../../contract/schema.js";
import { resumeArgs, startArgs } from "./args.js";

const request = (patch: Partial<NewSessionRequest> = {}): NewSessionRequest => ({ cwd: "/work/x", prompt: "hi", worktree: false, model: null, ...patch });
const settings = codexSchema.parse({});

describe("the command line of a Codex turn", () => {
  it("starts with the configured sandbox in the folder, the prompt on stdin, and no flag that skips approvals", () => {
    expect(startArgs(request(), settings)).toEqual(["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", "/work/x", "-"]);
    expect(startArgs(request(), codexSchema.parse({ sandbox: "read-only" }))).toContain("read-only");
    for (const args of [startArgs(request({ worktree: true, model: "small" }), settings), resumeArgs("id", settings)]) {
      expect(args.filter((arg) => arg.includes("dangerously"))).toEqual([]);
    }
  });

  it("passes a named model and a worktree, and leaves the model to Codex for null and default", () => {
    expect(startArgs(request({ model: "small", worktree: true }), settings)).toEqual(["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", "/work/x", "-m", "small", "--worktree", "-"]);
    expect(startArgs(request({ model: "default" }), settings)).not.toContain("-m");
    expect(startArgs(request({ model: null }), settings)).not.toContain("-m");
  });

  it("resumes by id with the sandbox as a config override, because resume has no -s and no -C", () => {
    expect(resumeArgs("abc", settings)).toEqual(["exec", "resume", "--json", "--skip-git-repo-check", "-c", 'sandbox_mode="workspace-write"', "abc", "-"]);
  });
});

describe("codex in config.json", () => {
  it("defaults to listing, starting, the codex command and the workspace-write sandbox, and refuses a sandbox the CLI does not know", () => {
    expect(settings).toEqual({ enabled: true, start: true, binary: "codex", sandbox: "workspace-write", appServer: false });
    expect(() => codexSchema.parse({ sandbox: "everything" })).toThrow();
    expect(() => codexSchema.parse({ binary: "" })).toThrow();
    expect(codexSchema.parse({ start: false }).start).toBe(false);
  });
});
