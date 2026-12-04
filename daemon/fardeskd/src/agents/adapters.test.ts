// The two adapters of this machine: what they list from the legacy config keys, and what their runtimes report.
import { afterEach, describe, expect, it } from "vitest";
import { stubHost } from "../../test/support/agentHost.js";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import { LIVE_ID, quietStoreDeps } from "../../test/support/storeDeps.js";
import { claudeAdapter } from "./claude/adapter.js";
import { codexAdapter } from "./codex/adapter.js";
import { AGENT_ADAPTERS } from "./registry.js";

const CODEX_ID = "019e0000-0000-7000-8000-000000000001";
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

describe("the adapters", () => {
  it("are registered with Claude first, each under its descriptor", () => {
    expect(AGENT_ADAPTERS.map((adapter) => adapter.descriptor.id)).toEqual(["claude", "codex", "pi"]);
    expect(AGENT_ADAPTERS.every((adapter) => adapter.configSchema.safeParse({}).success)).toBe(true);
  });

  it("give Claude a bare source over its homes for a store without a runtime", () => {
    const home = createClaudeHome();
    home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    home.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
    closers.push(() => { home.dispose(); });
    const source = claudeAdapter.createSource(quietStoreDeps(home.dir), { changed: () => undefined });
    source?.refresh(false);
    expect(source?.list().map((facts) => facts.id)).toEqual([LIVE_ID]);
    source?.close();
  });

  it("give Codex a runtime only when the machine has a Codex home, and say what it holds", async () => {
    const codex = createCodexHome();
    codex.addThread({ id: CODEX_ID, rollout: [codexLine.meta(CODEX_ID, "/work/x", "2026-11-24T09:59:01.000Z")], cwd: "/work/x", updatedAtMs: Date.now() - 3_600_000 });
    expect(await codexAdapter.create(stubHost())).toBeNull();
    expect(await codexAdapter.create(stubHost({ source: { ...stubHost().source, codexHomes: [] } }))).toBeNull();
    expect(codexAdapter.createSource(stubHost().source, { changed: () => undefined })).toBeNull();
    const runtime = await codexAdapter.create(stubHost({ source: { ...stubHost().source, codexHomes: [{ path: codex.dir, name: "codex-test" }] } }));
    runtime?.source.refresh(true);
    expect(runtime?.source.list().map((facts) => facts.id)).toEqual([CODEX_ID]);
    expect(runtime?.machine?.()).toEqual({ version: null, homes: ["codex-test"] });
    expect(runtime?.actions).toEqual({});
    await runtime?.close();
  });
});
