import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { editClaudeFile } from "./claudeFile.js";

function fileWith(text: string): string {
  const path = join(makeTempDir("fd-claudefile-"), "config.json");
  writeFileSync(path, text);
  return path;
}

describe("editClaudeFile", () => {
  it("writes the change, keeps a copy of the bytes it read and leaves no temp file", () => {
    const path = fileWith("old");
    const backupPath = `${path}.bak`;
    const result = editClaudeFile({ path, backupPath, change: (text) => `${text ?? ""}+new` });
    expect(result).toEqual({ written: true, backupPath });
    expect(readFileSync(path, "utf8")).toBe("old+new");
    expect(readFileSync(backupPath, "utf8")).toBe("old");
    expect(readdirSync(join(path, ".."))).toEqual(["config.json", "config.json.bak"]);
  });

  it("reads again and applies the change to what someone else wrote in between (one retry)", () => {
    const path = fileWith("a");
    let calls = 0;
    const result = editClaudeFile({
      path,
      backupPath: null,
      change: (text) => {
        calls += 1;
        if (calls === 1) writeFileSync(path, "a-by-claude-code");
        return `${text ?? ""}+ours`;
      },
    });
    expect(result.written).toBe(true);
    expect(calls).toBe(2);
    expect(readFileSync(path, "utf8")).toBe("a-by-claude-code+ours");
  });

  it("fails loudly and writes nothing when the file changes underneath twice, and leaves no temp file", () => {
    const path = fileWith("0");
    let calls = 0;
    const change = (text: string | null): string => {
      calls += 1;
      writeFileSync(path, `other-${calls}`);
      return `${text ?? ""}+ours`;
    };
    expect(() => editClaudeFile({ path, backupPath: null, change })).toThrow(expect.objectContaining({ code: "conflict" }) as Error);
    expect(readFileSync(path, "utf8")).toBe("other-2");
    expect(readdirSync(join(path, ".."))).toEqual(["config.json"]);
  });

  it("writes nothing when the change answers null", () => {
    const path = fileWith("same");
    expect(editClaudeFile({ path, backupPath: `${path}.bak`, change: () => null })).toEqual({ written: false, backupPath: null });
    expect(readdirSync(join(path, ".."))).toEqual(["config.json"]);
  });
});
