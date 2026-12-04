// The housekeeping on a real test daemon: chats that show the same title get names of their own from one call,
// a chat with a title of its own is judged (and kept when the title fits), and a chat the user named keeps its name.
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import type { SessionSummary } from "../contract/schema.js";

const FIXTURE = "01b-minimal-session";
const daemons: TestDaemon[] = [];

afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.close();
});

type Rig = { daemon: TestDaemon; prompts: string[]; ids: string[] };

async function rig(coordinator: Record<string, unknown>): Promise<Rig> {
  const prompts: string[] = [];
  const modelAsk = async (_system: string, prompt: string): Promise<string> => {
    prompts.push(prompt);
    // Names every chat marked "must rename" and keeps every other title, as the namer's prompt asks.
    return Promise.resolve(JSON.stringify(prompt.split("\n").map((line, index) => (line.includes("(must rename)") ? `Topic ${index + 1}` : null))));
  };
  const daemon = await startTestDaemon({ coordinator: { nameChatsEverySeconds: 1, ...coordinator } }, { modelAsk });
  daemons.push(daemon);
  const ids = [daemon.home.addTranscript({ fixture: FIXTURE }).sessionId, daemon.home.addTranscript({ fixture: FIXTURE }).sessionId];
  await waitUntil(() => ids.every((id) => daemon.services.sessions().some((session) => session.id === id)));
  return { daemon, prompts, ids };
}

const sessionOf = (daemon: TestDaemon, id: string): SessionSummary | undefined => daemon.services.sessions().find((session) => session.id === id);

describe("naming chats that share a title", () => {
  it("gives both a name of their own, marked automatic, with one call", async () => {
    const { daemon, prompts, ids } = await rig({ enabled: true });
    expect(new Set(ids.map((id) => sessionOf(daemon, id)?.title)).size).toBe(1);
    await waitUntil(() => ids.every((id) => sessionOf(daemon, id)?.label.name != null), 5000);
    expect(ids.map((id) => sessionOf(daemon, id)?.label).map((label) => [label?.name, label?.nameSource]).sort()).toEqual([["Topic 1", "auto"], ["Topic 2", "auto"]]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.split("\n")).toHaveLength(2);
  });

  it("leaves a chat the user named alone and keeps the other chat's title when the model says it fits", async () => {
    const { daemon, prompts, ids } = await rig({ enabled: true, nameChatsEverySeconds: 2 });
    const [mine = "", other = ""] = ids;
    daemon.services.label(mine, { name: "My own name" });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(sessionOf(daemon, mine)?.label).toMatchObject({ name: "My own name" });
    expect(sessionOf(daemon, mine)?.label.nameSource).toBeUndefined();
    expect(sessionOf(daemon, other)?.label.name).toBeNull();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.split("\n")).toHaveLength(1);
    expect(prompts[0]).not.toContain("(must rename)");
  });

  // There only by default (no enabled: true in the config): no model call either.
  it.each([["off", { enabled: false }], ["there only by default", {}]])("does nothing while the coordinator is %s", async (_case, coordinator) => {
    const { daemon, prompts, ids } = await rig(coordinator);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(prompts).toEqual([]);
    expect(ids.map((id) => sessionOf(daemon, id)?.label.name)).toEqual([null, null]);
  });
});
