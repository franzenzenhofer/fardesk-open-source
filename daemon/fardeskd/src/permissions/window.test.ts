// #240: a request stays answerable from the phone for the whole permission window (default 12 hours), on a fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_DEFAULTS } from "../config/config.js";
import { bash, setupBroker } from "../../test/support/brokerSetup.js";

const WINDOW_MS = CONFIG_DEFAULTS.permissionTimeoutSeconds * 1000;
const HOUR_MS = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the permission window", () => {
  it("is 12 hours by default", () => {
    expect(WINDOW_MS).toBe(12 * HOUR_MS);
  });

  it("keeps a request answerable from the phone until the window ends", async () => {
    const { broker } = setupBroker(WINDOW_MS);
    const handle = broker.ask(bash("npm test"));
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1000);
    expect(broker.pendingKind("s1")).toBe("permission");
    broker.decide("s1", handle.requestId, "allow");
    expect(await handle.answer).toEqual({ state: "allowed", always: false });
  });

  it("hands the request to the computer when the window ends, with what it asks", async () => {
    const { broker } = setupBroker(WINDOW_MS);
    const handle = broker.ask(bash("npm test"));
    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect(await handle.answer).toEqual({ state: "expired", timedOut: true });
    expect(broker.handedOff("s1", handle.requestId)?.activity).toMatchObject({ kind: "permission", summary: "npm test", state: "terminal" });
  });

  it("still ends when it is answered at the computer meanwhile (the session leaves its wait)", async () => {
    const { broker } = setupBroker(WINDOW_MS);
    const handle = broker.ask(bash("npm test"));
    await vi.advanceTimersByTimeAsync(11 * HOUR_MS);
    broker.cancelSession("s1");
    expect(await handle.answer).toEqual({ state: "expired" });
    expect(broker.activities("s1")).toMatchObject([{ state: "expired" }]);
    await vi.advanceTimersByTimeAsync(2 * HOUR_MS);
    expect(broker.activities("s1")).toMatchObject([{ state: "expired" }]);
  });

  it("never outlasts the asker's own limit (a hook installed for a shorter window)", async () => {
    const { broker } = setupBroker(WINDOW_MS);
    const handle = broker.ask({ ...bash("npm test"), maxWaitMs: 900_000 });
    await vi.advanceTimersByTimeAsync(900_000);
    expect(await handle.answer).toEqual({ state: "expired", timedOut: true });
  });
});
