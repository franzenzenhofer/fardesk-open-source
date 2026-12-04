// What a source of an agent knows about one session: a complete, valid set of facts for the tests of the core's own code.
import type { SessionFacts } from "../../src/agents/types.js";

export const factsOf = (id: string, overrides: Partial<SessionFacts> = {}): SessionFacts => ({
  id, title: id, cwd: `/work/${id}`, status: "idle", waitingFor: null, owned: false, replyMode: "resume", canStop: false, capabilities: ["list", "read"],
  background: 0, summary: "", model: null, pid: null, home: null, permissionMode: null, contextTokens: null, cacheExpiresAt: null, lastTurnAt: null,
  startedAt: "2026-11-24T10:00:00.000Z", updatedAt: "2026-11-24T10:00:00.000Z", ...overrides,
});
