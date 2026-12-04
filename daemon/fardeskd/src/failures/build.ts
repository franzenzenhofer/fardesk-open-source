// Which failed requests get a record, and what goes into one. Everything is taken from an allowlist and cleaned
// (failures/redact.ts): no header, no token, no environment, no whole body, message text cut to 200 characters.
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import type { ErrorCode } from "../contract/schema.js";
import type { FailureDraft, FailureRecord } from "./record.js";
import { clean } from "./redact.js";

/** The first characters of a message, prompt or answer a record keeps. */
export const TEXT_CHARS = 200;
/** The longest error message, process line or log line a record keeps. */
export const LINE_CHARS = 500;
/** How many lines of a process a record keeps. */
export const PROCESS_LINES = 10;

/** The text a person wrote: kept, cut to `TEXT_CHARS`. */
const TEXT_KEYS = ["prompt", "text", "message", "answer", "option"];
/** What the request chose: kept as it is (strings cleaned and cut to `TEXT_CHARS` too). */
const CHOICE_KEYS = ["cwd", "agent", "model", "home", "permissionMode", "worktree", "terminal", "sessionId", "clientMessageId", "decision", "closeTab", "muted", "minutes", "name", "color", "pinned", "by"];
/** Lists of which only the number is kept. */
const COUNTED_KEYS = ["attachments", "answers", "notes"];

/**
 * The codes about who calls, not about what failed: a phone with an old token asks again and again, and its records
 * would push the real failures out. They stay in the audit log.
 */
const NOT_RECORDED: ReadonlySet<ErrorCode> = new Set(["unauthorized", "token_revoked", "device_moved", "master_token_wrong_node", "forbidden", "rate_limited", "tailscale_unavailable"]);
const READS = new Set(["GET", "HEAD"]);

export type FailedRequest = {
  method: string;
  path: string;
  status: number;
  code: ErrorCode;
  /** The message of the error answer. */
  message: string;
  error: unknown;
  /** The JSON body the route parsed, when it parsed one. */
  body: unknown;
  /** The secrets this request is known to carry (its bearer token): never in the record. */
  secrets: string[];
  /** false: the request did not pass the token check (pairing). */
  authenticated: boolean;
};

/**
 * Whether a failed request gets a record: an internal error always; otherwise a request that changes something (not a
 * read, which the apps repeat on their own), from a caller that passed the token check, with a code about what failed.
 */
export function recordsFailure({ method, code, authenticated }: Pick<FailedRequest, "method" | "code" | "authenticated">): boolean {
  if (code === "internal") return true;
  return authenticated && !NOT_RECORDED.has(code) && !READS.has(method.toUpperCase());
}

type ChoiceValue = FailureRecord["choices"][string];

function choiceOf(key: string, value: unknown, secrets: readonly string[]): ChoiceValue | undefined {
  if (COUNTED_KEYS.includes(key)) return Array.isArray(value) ? `${value.length} item(s)` : undefined;
  if (typeof value === "string") return clean(value, secrets, TEXT_CHARS);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return undefined;
}

/** The allowlisted fields of a request body; every other field, and every nested object, stays out. */
export function choicesOf(body: unknown, secrets: readonly string[]): FailureRecord["choices"] {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return {};
  const allowed = [...TEXT_KEYS, ...CHOICE_KEYS, ...COUNTED_KEYS];
  const entries = Object.entries(body as Record<string, unknown>)
    .filter(([key]) => allowed.includes(key))
    .map(([key, value]) => [key, choiceOf(key, value, secrets)] as const)
    .filter((entry): entry is readonly [string, ChoiceValue] => entry[1] !== undefined);
  return Object.fromEntries(entries);
}

function errorOf(error: unknown, secrets: readonly string[]): FailureRecord["error"] {
  const fields = errorFields(error);
  const text = (value: unknown): string | null => (typeof value === "string" ? clean(value, secrets, LINE_CHARS) : null);
  const message = error instanceof Error ? error.message : String(error);
  return { name: text(fields["error"]) ?? "unknown", message: clean(message, secrets, LINE_CHARS), code: text(fields["code"]), cause: text(fields["cause"]) };
}

function processOf(error: unknown, secrets: readonly string[]): Pick<FailureRecord, "process"> {
  if (!(error instanceof FardeskError) || error.process === undefined) return {};
  const lines = error.process.lines.slice(0, PROCESS_LINES).map((line) => clean(line, secrets, LINE_CHARS));
  return { process: { exit: clean(error.process.exit, secrets, LINE_CHARS), lines } };
}

/** What a record holds of one failed request; `versions` and `log` come from the daemon at the moment it failed. */
export function draftOf(failed: FailedRequest, context: Pick<FailureDraft, "versions" | "log">): FailureDraft {
  const { secrets } = failed;
  return {
    route: `${failed.method.toUpperCase()} ${failed.path}`,
    status: failed.status,
    code: failed.code,
    message: clean(failed.message, secrets, LINE_CHARS),
    error: errorOf(failed.error, secrets),
    ...processOf(failed.error, secrets),
    choices: choicesOf(failed.body, secrets),
    versions: context.versions,
    log: context.log.map((line) => clean(line, secrets, LINE_CHARS)),
  };
}
