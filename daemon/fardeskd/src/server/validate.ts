// Request validation with the contract schemas: every failure is an `invalid_request`.
import type { Context } from "hono";
import type { z } from "zod";
import { FardeskError } from "../core/errors.js";
import { MAX_JSON_BYTES, readBoundedBody } from "./boundedBody.js";

type Prepare = (json: unknown) => unknown;
const keep: Prepare = (json) => json;

function describe(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}

export function parseWith<S extends z.ZodType>(schema: S, value: unknown, what: string): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new FardeskError("invalid_request", `invalid ${what}: ${describe(parsed.error)}`);
  return parsed.data;
}

function parseJsonText<S extends z.ZodType>(text: string, schema: S, prepare: Prepare = keep): z.infer<S> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new FardeskError("invalid_request", "request body is not valid JSON");
  }
  return parseWith(schema, prepare(json), "request body");
}

/** The JSON body each request carried, once a route parsed it: the error handler picks the choices of a failure record from it. */
const parsedBodies = new WeakMap<Request, unknown>();

/** The JSON body a route parsed of this request; undefined when none was parsed (or it was no JSON). */
export const parsedBodyOf = (request: Request): unknown => parsedBodies.get(request);

const remembering = (request: Request, prepare: Prepare): Prepare => (json) => {
  parsedBodies.set(request, json);
  return prepare(json);
};

/** `prepare` reshapes the parsed JSON before validation (tolerant readers: drop what a newer app added that this daemon does not know). */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S, prepare: Prepare = keep): Promise<z.infer<S>> {
  return parseJsonText((await readBoundedBody(c.req.raw, MAX_JSON_BYTES, false)).toString("utf8"), schema, remembering(c.req.raw, prepare));
}

/** Like `parseBody`, but an empty body gives `fallback`. */
export async function parseOptionalBody<S extends z.ZodType>(c: Context, schema: S, fallback: z.infer<S>): Promise<z.infer<S>> {
  const text = (await readBoundedBody(c.req.raw, MAX_JSON_BYTES, false)).toString("utf8");
  return text.trim().length === 0 ? fallback : parseJsonText(text, schema, remembering(c.req.raw, keep));
}
