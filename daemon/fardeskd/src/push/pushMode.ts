import type { Config } from "../config/config.js";
import type { PushMode } from "../contract/schema.js";

/**
 * How this machine sends pushes. An explicit `push.mode` wins. Without one, a machine that has its own APNs key keeps pushing directly
 * (every machine set up before the relay), and a fresh install, which has no key, uses the relay.
 */
export function resolvePushMode(push: Config["push"], hasOwnApnsKey: boolean): PushMode {
  return push.mode ?? (hasOwnApnsKey ? "direct" : "relay");
}
