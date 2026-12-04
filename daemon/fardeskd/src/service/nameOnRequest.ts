// The Generate button next to a chat's name: one small model call names this one chat in the form
// "project: current task" and writes it as `auto-on-request` (the user asked for exactly this, so it replaces their
// own name too, and it differs from the name the chat has). The answer carries the name, so the app can show it at once.
import type { ModelAsk } from "../agents/types.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { NAME_ONE_SYSTEM_PROMPT, familyFacts, folderOf, isSameName, namingPrompt, parseOneName, sameNameAgain, withFamilyRule } from "./chatNames.js";
import type { Core } from "./core.js";
import { firstUserMessage } from "./housekeeping.js";

export type NameOnRequestParts = {
  core: Pick<Core, "store" | "labelStore">;
  log: Logger;
  /** The model call of the agent that can ask one (agents/types.ts, `host.ask`); null: no agent here has a login to ask with. */
  ask: ModelAsk | null;
};

export type NameOnRequest = (sessionId: string) => Promise<string>;

export function createNameOnRequest(parts: NameOnRequestParts): NameOnRequest {
  const { core, log, ask } = parts;
  return async (sessionId) => {
    const record = core.store.find(sessionId);
    if (record === undefined) throw new FardeskError("not_found", "No such session");
    if (ask === null) throw new FardeskError("unsupported", "This computer has no agent login to write a name");
    const { summary } = record;
    const [kin] = familyFacts([summary], core.store.list());
    const current = summary.label.name;
    const facts = { title: summary.title, shared: false, folder: folderOf(summary.cwd), firstMessage: firstUserMessage(core, sessionId), latest: summary.summary, ...kin, ...(current === null ? {} : { current }) };
    const system = withFamilyRule(NAME_ONE_SYSTEM_PROMPT, [facts]);
    const prompt = namingPrompt([facts]);
    let name = parseOneName(await ask(system, prompt));
    // The user tapped Generate to get another name: the same one again would look as if nothing happened. One further try.
    if (name !== null && current !== null && isSameName(name, current)) name = parseOneName(await ask(system, `${prompt}\n${sameNameAgain(current)}`));
    if (name === null) throw new FardeskError("internal", "The model gave no usable name; try again");
    if (isSameName(name, current)) throw new FardeskError("internal", "The model gave the same name again; try again");
    core.labelStore.patch(sessionId, { name, by: "auto-on-request" });
    core.store.recompute(sessionId);
    log.info("chat_named_on_request", { sessionId });
    return name;
  };
}
