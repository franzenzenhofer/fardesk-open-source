// What a log line says about an error: its name, its message, its code and its cause. A stream that breaks off or a
// refused connection names the reason only in its code or its cause; "Error" alone told nobody anything (#231).
import type { LogFields } from "./log.js";

/** How much of a message goes into a log line. */
export const ERROR_LOG_CHARS = 300;

function codeOf(value: unknown): string | null {
  const code = typeof value === "object" && value !== null ? (value as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
}

function causeText(cause: unknown): string | null {
  if (cause === undefined || cause === null) return null;
  if (!(cause instanceof Error)) return (codeOf(cause) ?? JSON.stringify(cause)).slice(0, ERROR_LOG_CHARS);
  return [cause.name, codeOf(cause), cause.message].filter((part) => part !== null && part !== "").join(": ").slice(0, ERROR_LOG_CHARS);
}

/** The fields of one error for a log line; never a body or a file. */
export function errorFields(error: unknown): LogFields {
  if (!(error instanceof Error)) return { error: typeof error, message: String(error).slice(0, ERROR_LOG_CHARS), code: null, cause: null };
  return { error: error.name, message: error.message.slice(0, ERROR_LOG_CHARS), code: codeOf(error), cause: causeText(error.cause) };
}
