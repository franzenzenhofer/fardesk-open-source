// Change of model for a running chat: only a chat Fardesk runs itself can switch (the Agent SDK takes the new model
// inside the running session). Typing /model into a terminal would also write the person's default model into their settings.
import type { Config } from "../../../config/config.js";
import { FardeskError } from "../../../core/errors.js";
import type { AgentSessions } from "../../types.js";
import type { OwnedRunner } from "../owned/types.js";

export type ModelSwitchDeps = {
  config: Pick<Config, "models">;
  store: AgentSessions;
  owned: OwnedRunner;
};

/** A model this machine lists (config `models`), or null for the default; anything else is refused. */
export function requireKnownModel(models: readonly string[], model: string | null): void {
  if (model === null || models.includes(model)) return;
  throw new FardeskError("invalid_request", `unknown model ${model}: use one of ${models.join(", ")}`);
}

function refuseTerminalChat(deps: ModelSwitchDeps, sessionId: string): never {
  const { status } = deps.store.get(sessionId).summary;
  if (status === "ended") throw new FardeskError("conflict", `session ${sessionId} has ended: resume it first, then change the model`);
  throw new FardeskError("unsupported", "This chat runs in a terminal: take it over first, then change the model.");
}

/** Switches the model of the chat's following turns; null is the default model. */
export async function setSessionModel(deps: ModelSwitchDeps, sessionId: string, model: string | null): Promise<void> {
  requireKnownModel(deps.config.models, model);
  if (!deps.owned.isOwned(sessionId)) refuseTerminalChat(deps, sessionId);
  await deps.owned.setModel(sessionId, model);
}
