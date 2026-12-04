// `codex` in config.json as the Codex adapter reads it: the section of the daemon's own config, parsed once with its defaults.
import { codexSchema } from "../../config/config.js";
import type { Config, CodexSettings } from "../../config/config.js";

export type { CodexSettings };

/** A config that carries no `codex` section (a test host) gets the defaults of the schema. */
export const codexConfigOf = (config: Partial<Pick<Config, "codex">>): CodexSettings => codexSchema.parse(config.codex ?? {});
