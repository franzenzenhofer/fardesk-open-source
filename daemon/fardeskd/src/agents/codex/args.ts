// The command lines of the turns Fardesk runs. The prompt is never an argument: it is `-`, and the text goes in over stdin
// (`codex exec --help`: "If `-` is used, read from stdin"), so a message that starts with a dash is still a message.
// No flag that skips approvals or the sandbox is ever passed: the sandbox is the configured one (`codex.sandbox`).
import type { NewSessionRequest } from "../../contract/schema.js";
import type { CodexSettings } from "./config.js";

const STDIN_PROMPT = "-";
const DEFAULT_MODEL = "default";

const modelFlag = (request: NewSessionRequest): string[] => (request.model === null || request.model === DEFAULT_MODEL ? [] : ["-m", request.model]);

/** The first turn of a new chat: one `codex exec` in the folder, printing JSON lines. */
export function startArgs(request: NewSessionRequest, settings: CodexSettings): string[] {
  return [
    "exec", "--json", "--skip-git-repo-check", "-s", settings.sandbox, "-C", request.cwd,
    ...modelFlag(request), ...(request.worktree ? ["--worktree"] : []), STDIN_PROMPT,
  ];
}

/** The next turn of an existing chat. `codex exec resume` has no `-s` and no `-C` (measured with codex-cli 0.171.0): the folder is the process's own and the sandbox is a config override. */
export function resumeArgs(sessionId: string, settings: CodexSettings): string[] {
  return ["exec", "resume", "--json", "--skip-git-repo-check", "-c", `sandbox_mode="${settings.sandbox}"`, sessionId, STDIN_PROMPT];
}
