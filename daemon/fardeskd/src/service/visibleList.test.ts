import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { ENDED_ID, LIVE_ID, quietStoreDeps, storeRig } from "../../test/support/storeDeps.js";
import { createSessionStore } from "../sessions/store.js";
import { createHiddenStore } from "./hiddenStore.js";
import { forgetRevived } from "./visibleList.js";

const { tracker, open } = storeRig();

describe("forgetRevived", () => {
  it("clears the mark of a session that runs again, and keeps it for an ended session and for an id the store does not know", () => {
    const claude = tracker.newHome();
    claude.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    claude.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
    claude.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
    const store = createSessionStore(quietStoreDeps(claude.dir));
    open.push(store);
    store.refresh();
    expect(store.find(LIVE_ID)?.summary.status).not.toBe("ended");
    expect(store.find(ENDED_ID)?.summary.status).toBe("ended");
    const hiddenStore = createHiddenStore(join(makeTempDir(), "hidden.json"));
    for (const id of [LIVE_ID, ENDED_ID, "not-read-yet"]) hiddenStore.set(id, true);
    forgetRevived({ store, hiddenStore });
    expect([...hiddenStore.ids()].toSorted()).toEqual([ENDED_ID, "not-read-yet"].toSorted());
  });
});
