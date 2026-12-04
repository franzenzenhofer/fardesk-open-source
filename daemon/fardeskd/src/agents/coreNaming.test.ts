// Rule 1 of PLAN-AGENT-ADAPTERS: the core never names a concrete agent. Outside src/agents/ no source file holds an
// agent id as a string literal and none imports a file of src/agents/<id>/ or the old src/codex/ (STRICT since AA-10:
// there is no allowlist). eslint.config.js enforces the import half again with no-restricted-imports.
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "../../test/support/sourceFiles.js";
import { AGENT_DESCRIPTORS } from "./registry.js";

const SRC = fileURLToPath(new URL("..", import.meta.url));

const agentLiteral = (ids: readonly string[]): RegExp => new RegExp(`["'\`](?:${ids.join("|")})["'\`]`);
const agentImport = (ids: readonly string[]): RegExp => new RegExp(`from "[./]+/(?:agents/(?:${ids.join("|")})|codex)/`);

function offenders(ids: readonly string[] = AGENT_DESCRIPTORS.map((descriptor) => descriptor.id)): string[] {
  const literal = agentLiteral(ids);
  const imported = agentImport(ids);
  return sourceFiles(SRC, [join(SRC, "agents")])
    .filter((file) => { const text = readFileSync(file, "utf8"); return literal.test(text) || imported.test(text); })
    .map((file) => relative(SRC, file))
    .sort();
}

describe("the core never names a concrete agent", () => {
  it("has no offender outside src/agents", () => {
    expect(offenders()).toEqual([]);
  });

  it("recognises an agent literal and an adapter import", () => {
    expect(agentLiteral(["claude", "codex"]).test('const a = "codex";')).toBe(true);
    expect(agentLiteral(["claude", "codex"]).test("const a = 'claude-opus';")).toBe(false);
    expect(agentImport(["claude"]).test('import { x } from "../agents/claude/index.js";')).toBe(true);
    expect(agentImport(["claude"]).test('import { x } from "./codex/codexSource.js";')).toBe(true);
    expect(agentImport(["claude"]).test('import { x } from "../agents/registry.js";')).toBe(false);
  });
});
