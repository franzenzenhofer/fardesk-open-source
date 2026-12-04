// The error handler's part of the failure records (feature "failure-records"): it hands the failed request to the
// store with the body the route parsed and the bearer token the request carried, so the token is cut out of every text.
import type { Context } from "hono";
import type { ErrorCode } from "../contract/schema.js";
import type { Services } from "../service/types.js";
import type { AppEnv } from "./context.js";
import { parsedBodyOf } from "./validate.js";

const BEARER_PREFIX = /^bearer\s+/iu;

export type ErrorAnswer = { status: number; code: ErrorCode; message: string };

function bearerOf(header: string | undefined): string[] {
  const value = header?.replace(BEARER_PREFIX, "").trim() ?? "";
  return value === "" ? [] : [value];
}

/** The id of the record written for this failed request, or null when it gets none. */
export function recordFailedRequest(services: Pick<Services, "recordFailure">, c: Context<AppEnv>, error: unknown, answer: ErrorAnswer): string | null {
  const deviceId = c.get("deviceId") as string | undefined;
  return services.recordFailure({
    method: c.req.method,
    path: c.req.path,
    ...answer,
    error,
    body: parsedBodyOf(c.req.raw),
    secrets: bearerOf(c.req.header("authorization")),
    authenticated: deviceId !== undefined,
  });
}
