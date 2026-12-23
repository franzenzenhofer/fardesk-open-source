// The newest page of a long live chat (#465): no copy of the whole chat on the way, and the same answer as before.
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../test/support/claudeHome.js";
import { thrown } from "../../test/support/errors.js";
import { addLongChat } from "../../test/support/longChat.js";
import { quietStoreDeps } from "../../test/support/storeDeps.js";
import { createBus } from "../core/bus.js";
import { createBroker } from "../permissions/broker.js";
import type { Broker } from "../permissions/broker.js";
import { pageActivities } from "../feed/page.js";
import { sessionFeed } from "./feed.js";
import { createSessionStore } from "./store.js";
import type { SessionStore } from "./store.js";

const ROWS = 2000;
const opened: { home: ClaudeHome; store: SessionStore }[] = [];

afterEach(() => {
  for (const { home, store } of opened.splice(0)) {
    store.close();
    home.dispose();
  }
});

function longChat(): { store: SessionStore; broker: Broker; id: string } {
  const home = createClaudeHome();
  const { sessionId: id } = addLongChat(home, ROWS);
  const store = createSessionStore(quietStoreDeps(home.dir));
  opened.push({ home, store });
  let counter = 0;
  const broker = createBroker({ timeoutMs: 60_000, bus: createBus(), now: () => new Date(), newId: () => `r${String(++counter)}`, allowBypass: true });
  return { store, broker, id };
}

describe("the newest page of a long live chat (#465)", () => {
  it("reads the chat's own rows without copying them when no request row joins them", () => {
    const { store, broker, id } = longChat();
    const rows = store.activities(id);
    expect(rows).toHaveLength(ROWS);
    expect(store.activities(id)).toBe(rows);
    expect(sessionFeed(store, broker, id)).toBe(rows);
    const { requestId } = broker.ask({ sessionId: id, toolName: "Bash", toolInput: { command: "ls" }, cwd: "/work" });
    broker.decide(id, requestId, "allow");
    // A request the transcript shows by itself leaves nothing to merge.
    expect(sessionFeed(store, broker, id)).toBe(rows);
    const page = pageActivities(sessionFeed(store, broker, id), { limit: 50 });
    expect(page).toEqual({ items: rows.slice(-50), nextBefore: `long-${ROWS - 50}` });
  });

  it("merges request rows without changing the chat's rows, pages back and refuses an unknown cursor", () => {
    const { store, broker, id } = longChat();
    const before = [...store.activities(id)];
    const cold = broker.askDialog({ sessionId: id, dialogKind: "cold_resume_quota", payload: {}, choices: ["resume", "discard"], messages: [{ clientMessageId: "m1", state: "held" }] });
    broker.answerDialog(id, cold.requestId, "discard");
    broker.setDialogMessages(id, cold.requestId, [{ clientMessageId: "m1", state: "not_sent", reason: "No." }]);
    const { requestId } = broker.ask({ sessionId: id, toolName: "Bash", toolInput: { command: "ls" }, cwd: "/work" });
    const all = sessionFeed(store, broker, id);
    expect(all).toHaveLength(ROWS + 2);
    expect(all.at(-1)).toMatchObject({ requestId, state: "pending" });
    expect(all.at(-2)).toMatchObject({ kind: "dialog", state: "answered" });
    expect(store.activities(id)).toEqual(before);
    const newest = pageActivities(sessionFeed(store, broker, id), { limit: 3 });
    expect(newest.items).toEqual(all.slice(-3));
    const older = pageActivities(sessionFeed(store, broker, id), { limit: 3, before: newest.nextBefore ?? "" });
    expect(older).toEqual({ items: before.slice(-4, -1), nextBefore: `long-${ROWS - 4}` });
    expect(thrown(() => pageActivities(sessionFeed(store, broker, id), { limit: 3, before: "nope" })).code).toBe("invalid_request");
  });
});
