// A host for adapter tests that never reach the parts the test does not look at: those parts are empty stand-ins.
import type { ProgramFinder } from "../../src/agents/program.js";
import type { AgentHost } from "../../src/agents/types.js";
import { createBus } from "../../src/core/bus.js";
import { spawnOwned } from "../../src/config/bind.js";
import { createLogger } from "../../src/core/log.js";
import { quietStoreDeps } from "./storeDeps.js";

/** `programs`: the lookup of the agents' programs the host's options carry (default: the daemon's own). */
type Overrides = Partial<AgentHost> & { claudeHome?: string; lines?: string[]; programs?: ProgramFinder };

/** A lookup that takes every configured name as found, as it is: for tests whose `run` answers a made-up command name. */
export const programsAsNamed: ProgramFinder = { find: (spec) => Promise.resolve(spec.configured), missing: () => null };

export function stubHost({ claudeHome = "/no/such/home", lines = [], programs, ...overrides }: Overrides = {}): AgentHost {
  const bus = createBus();
  return {
    config: {} as AgentHost["config"],
    log: createLogger((line) => lines.push(line), () => new Date()),
    now: Date.now,
    run: () => Promise.resolve(""),
    runWithInput: () => Promise.resolve(""),
    spawn: spawnOwned,
    requests: {} as AgentHost["requests"],
    emit: { activity: () => undefined, changed: () => undefined },
    events: bus,
    source: { ...quietStoreDeps(claudeHome), bus, onToolFinished: () => undefined },
    sessions: {} as AgentHost["sessions"],
    notifier: { done: () => undefined, handOff: () => undefined },
    options: { createOwned: (): never => { throw new Error("a stub host starts no runner"); }, ...(programs === undefined ? {} : { programs }) },
    ...overrides,
  };
}
