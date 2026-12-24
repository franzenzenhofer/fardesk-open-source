// The housekeeping on a real test daemon: chats that show the same title get names of their own from one call,
// a chat with a title of its own is judged (and kept when the title fits), and a chat the user named keeps its name.
import { afterEach, describe, expect, it } from "vitest";
import { restartTestDaemon, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { sleep, waitUntil } from "../../test/support/env.js";
import type { SessionSummary } from "../contract/schema.js";

const FIXTURE = "01b-minimal-session";
let daemon: TestDaemon;

afterEach(async () => { await daemon.close(); });

type Rig = { prompts: string[]; ids: string[] };

const areListed = (ids: readonly string[]): boolean => ids.every((id) => daemon.services.sessions().some((session) => session.id === id));

/**
 * Two chats with the same title. The daemon first runs without the naming, for the chats and `prepare`, and comes back
 * with it: on a busy computer its first pass, a second after the start, came before the test had set a name.
 */
async function rig(coordinator: Record<string, unknown>, prepare: (ids: readonly string[]) => void = () => undefined): Promise<Rig> {
  const prompts: string[] = [];
  const modelAsk = async (_system: string, prompt: string): Promise<string> => {
    prompts.push(prompt);
    // Names every chat marked "must rename" and keeps every other title, as the namer's prompt asks.
    return Promise.resolve(JSON.stringify(prompt.split("\n").map((line, index) => (line.includes("(must rename)") ? `Topic ${index + 1}` : null))));
  };
  daemon = await startTestDaemon();
  const ids = [daemon.home.addTranscript({ fixture: FIXTURE }).sessionId, daemon.home.addTranscript({ fixture: FIXTURE }).sessionId];
  await waitUntil(() => areListed(ids));
  prepare(ids);
  daemon = await restartTestDaemon(daemon, { coordinator: { nameChatsEverySeconds: 1, ...coordinator } }, { modelAsk });
  await waitUntil(() => areListed(ids));
  return { prompts, ids };
}

const sessionOf = (id: string): SessionSummary | undefined => daemon.services.sessions().find((session) => session.id === id);

describe("naming chats that share a title", () => {
  it("gives both a name of their own, marked automatic, with one call", async () => {
    const { prompts, ids } = await rig({ enabled: true });
    expect(new Set(ids.map((id) => sessionOf(id)?.title)).size).toBe(1);
    await waitUntil(() => ids.every((id) => sessionOf(id)?.label.name != null));
    expect(ids.map((id) => sessionOf(id)?.label).map((label) => [label?.name, label?.nameSource]).sort()).toEqual([["Topic 1", "auto"], ["Topic 2", "auto"]]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.split("\n"), prompts[0]).toHaveLength(2);
  });

  it("leaves a chat the user named alone and keeps the other chat's title when the model says it fits", async () => {
    const { prompts, ids } = await rig({ enabled: true }, ([mine = ""]) => { daemon.services.label(mine, { name: "My own name" }); });
    const [mine = "", other = ""] = ids;
    await waitUntil(() => prompts.length > 0);
    await sleep(300);
    expect(sessionOf(mine)?.label).toMatchObject({ name: "My own name" });
    expect(sessionOf(mine)?.label.nameSource).toBeUndefined();
    expect(sessionOf(other)?.label.name).toBeNull();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.split("\n"), prompts[0]).toHaveLength(1);
    expect(prompts[0]).not.toContain("(must rename)");
  });

  // There only by default (no enabled: true in the config): no model call either.
  it.each([["off", { enabled: false }], ["there only by default", {}]])("does nothing while the coordinator is %s", async (_case, coordinator) => {
    const { prompts, ids } = await rig(coordinator);
    await sleep(1500);
    expect(prompts).toEqual([]);
    expect(ids.map((id) => sessionOf(id)?.label.name)).toEqual([null, null]);
  });
});
