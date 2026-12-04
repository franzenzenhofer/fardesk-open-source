import type { z } from "zod";
import type { ErrorCode, errorResponseSchema } from "../contract/schema.js";
import { UnreachableError } from "../core/errors.js";

type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** `failureId` (feature "failure-records"): the id of the failure record this computer wrote for the failure, when it wrote one. */
export function errorBody(code: ErrorCode, message: string, failureId: string | null = null): ErrorResponse {
  return { error: { code, message, ...(failureId === null ? {} : { failureId }) } };
}

/** The body for a thrown error: a hub's `UnreachableError` adds when the computer last answered. */
export function errorBodyOf(error: unknown, answer: { code: ErrorCode; message: string }, failureId: string | null): ErrorResponse {
  const body = errorBody(answer.code, answer.message, failureId);
  const lastAnswered = error instanceof UnreachableError ? error.lastAnswered : null;
  return lastAnswered === null ? body : { error: { ...body.error, lastAnswered } };
}
