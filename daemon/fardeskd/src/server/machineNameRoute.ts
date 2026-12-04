// POST /v1/machine/name: this machine's display name. Behind a hub the hub has already checked every machine for
// /m/<name>/...; the hook covers a direct call to the hub's own route, so no path skips the check.
import { machineNameRequestSchema } from "../contract/machineName.js";
import { normalizeDisplayName } from "../service/machineLabelStore.js";
import type { Services } from "../service/types.js";
import type { App } from "./context.js";
import type { RouteHooks } from "./routes.js";
import { parseBody } from "./validate.js";

export function registerMachineNameRoute(app: App, services: Services, hooks: RouteHooks): void {
  app.post("/v1/machine/name", async (c) => {
    const { name } = await parseBody(c, machineNameRequestSchema);
    const next = normalizeDisplayName(name);
    if (next !== null) hooks.checkMachineName?.(next);
    return c.json(services.renameMachine(next));
  });
}
