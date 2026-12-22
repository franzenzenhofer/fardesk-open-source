// #240: a request never waits longer than the hook that asked it, so a hook installed for a shorter window still hands
// off to the terminal instead of ending when its curl gives up.
import { describe, expect, it } from "vitest";
import { hookFixtureText } from "../../../../test/support/hookSession.js";
import { createLogger } from "../../../core/log.js";
import type { AskInput, Broker } from "../../../permissions/broker.js";
import { LEGACY_HOOK_WAIT_SECONDS } from "../hooks/command.js";
import { parseHookPayload } from "../hooks/payload.js";
import type { HookEvent } from "../hooks/payload.js";
import { createHookHandler } from "./hooks.js";

function askedWith(event: HookEvent): Promise<AskInput> {
  return new Promise((resolve) => {
    const broker = {
      ask: (input: AskInput) => {
        resolve(input);
        return { requestId: "r1", kind: "permission", activity: {}, answer: Promise.resolve({ state: "denied" }) };
      },
      cancelRequest: () => undefined,
    } as unknown as Broker;
    const log = createLogger(() => undefined, () => new Date());
    const nothing = (): void => undefined;
    const quiet = { refresh: nothing, poll: nothing };
    const typable = { refresh: async (): Promise<void> => Promise.resolve() };
    const handle = createHookHandler({ broker, owned: { isOwned: () => false }, store: quiet, typable, notifier: { done: nothing, handOff: nothing }, log, mayBypass: async () => Promise.resolve(false) });
    void handle(event, new AbortController().signal);
  });
}

function bashEvent(): HookEvent {
  const parsed = parseHookPayload(JSON.parse(hookFixtureText("PermissionRequest-bash.json")));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.event;
}

describe("the wait of a hook request", () => {
  it("is the hook's own window when the hook says it", async () => {
    expect((await askedWith({ ...bashEvent(), waitSeconds: 43_200 })).maxWaitMs).toBe(43_200_000);
  });

  it("is the window before #240 for a hook installed without the header", async () => {
    expect((await askedWith(bashEvent())).maxWaitMs).toBe(LEGACY_HOOK_WAIT_SECONDS * 1000);
  });
});
