// The defaults of the legacy config keys the adapters read (claudeBinary, claudeHomes, the codex section, ...): kept next
// to the agents, the config schema takes them from here.
export const DEFAULT_CLAUDE_BINARY = "claude";
export const DEFAULT_CODEX_BINARY = "codex";
/** The values of `-s` of the Codex CLI (`codex exec --help`), and the one a turn Fardesk runs gets unless `codex.sandbox` says otherwise. */
export const CODEX_SANDBOXES = ["read-only", "workspace-write", "danger-full-access"] as const;
export const DEFAULT_CODEX_SANDBOX: (typeof CODEX_SANDBOXES)[number] = "workspace-write";
