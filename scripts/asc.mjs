#!/usr/bin/env node
// Minimal App Store Connect API caller.
// Usage: ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_PATH=... node scripts/asc.mjs METHOD /v1/path [body.json]
// A GET that could not connect (timeout, DNS failure, reset) is tried again, three tries in all with a growing
// pause. An HTTP answer from Apple, also an error answer, is final. ASC_API_BASE points the tests at a local server.
// Other tools import call() from here for the token and the retries; the command line runs only when this is the program.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ASC_HOST = process.env.ASC_API_BASE ?? "https://api.appstoreconnect.apple.com";
const TOKEN_LIFETIME_SECONDS = 600;
const MAX_TRIES = 3;
const RETRY_PAUSE_MS = Number(process.env.ASC_RETRY_PAUSE_MS ?? 2000);
const REQUEST_TIMEOUT_MS = Number(process.env.ASC_REQUEST_TIMEOUT_MS ?? 30000);

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function makeToken() {
  const header = { alg: "ES256", kid: requireEnv("ASC_KEY_ID"), typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: requireEnv("ASC_ISSUER_ID"),
    iat: now,
    exp: now + TOKEN_LIFETIME_SECONDS,
    aud: "appstoreconnect-v1",
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const key = createPrivateKey(readFileSync(requireEnv("ASC_KEY_PATH")));
  const signature = sign("sha256", Buffer.from(signingInput), { key, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${signature.toString("base64url")}`;
}

/** Only GET can be replayed after a connection fails. A write might already have reached the server. */
export async function call(method, path, body) {
  const maxTries = method.toUpperCase() === "GET" ? MAX_TRIES : 1;
  const headers = { Authorization: `Bearer ${makeToken()}`, "Content-Type": "application/json" };
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(`${ASC_HOST}${path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt === maxTries) throw error;
      const reason = error.cause?.code ?? error.cause?.message ?? error.message;
      process.stderr.write(`asc: ${method} ${path.split("?")[0]} could not connect (${reason}), try ${attempt + 1} of ${maxTries}\n`);
      await pause(RETRY_PAUSE_MS * attempt);
    }
  }
}

async function main() {
  const [method, path, bodyFile] = process.argv.slice(2);
  if (!method || !path) throw new Error("Usage: asc.mjs METHOD /v1/path [body.json]");

  const response = await call(method, path, bodyFile ? readFileSync(bodyFile, "utf8") : undefined);
  const text = await response.text();
  process.stdout.write(`${text}\n`);
  if (!response.ok) {
    process.stderr.write(`HTTP ${response.status}\n`);
    process.exit(1);
  }
}

// Other tools import call(); the command line runs only when this file is the program itself.
const isProgram = process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isProgram) await main();
