// Naming a chat needs a model call from an agent that has a login to ask with: without one, nothing is named and nothing is promised.
import { describe, expect, it } from "vitest";
import { createLogger } from "../core/log.js";
import { FardeskError } from "../core/errors.js";
import { CONFIG_DEFAULTS } from "../config/config.js";
import type { Config } from "../config/config.js";
import type { Core } from "./core.js";
import { startHousekeeping } from "./housekeeping.js";
import { createNameOnRequest } from "./nameOnRequest.js";

const log = createLogger(() => undefined, () => new Date());

describe("the Generate name button without a model call", () => {
  it("is not_found for a session nobody knows and unsupported where no agent can ask", async () => {
    const store = { find: (sessionId: string): object | undefined => (sessionId === "known" ? { summary: { title: "T", cwd: "/work", summary: "" } } : undefined) };
    const name = createNameOnRequest({ core: { store, labelStore: {} } as unknown as Core, log, ask: null });
    await expect(name("nope")).rejects.toThrow(new FardeskError("not_found", "No such session"));
    await expect(name("known")).rejects.toThrow(new FardeskError("unsupported", "This computer has no agent login to write a name"));
  });
});

describe("the naming of chats without a model call", () => {
  it("never starts, even when it is switched on", () => {
    const coordinator = { ...CONFIG_DEFAULTS.coordinator, enabled: true, nameChats: true };
    const close = startHousekeeping({ config: { coordinator } as Config, core: {} as Pick<Core, "store" | "labelStore">, sessions: () => [], log, ask: null });
    expect(close()).toBeUndefined();
  });
});
