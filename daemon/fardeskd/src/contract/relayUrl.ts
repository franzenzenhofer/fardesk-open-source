// Which relay URL the daemon accepts from a phone (SEC-10): the daemon POSTs to it on every notification, so a phone must
// not be able to aim it at an internal service. https, a public DNS name, port 443, no credentials. The test sandbox is
// the one seam that lets a test relay sit on a loopback port, like the tailnet rule in config/tailnetOnly.ts.
import { isIP } from "node:net";
import { inTestSandbox } from "../core/sandbox.js";

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCAL_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet", ".private"];
const HTTPS_PORT = "443";

/** Why `value` is not an acceptable relay URL, or null when it is. `sandbox` lets a loopback http relay through (tests only). */
export function relayUrlProblem(value: string, sandbox: boolean = inTestSandbox()): string | null {
  const url = new URL(value);
  if (sandbox && url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname)) return null;
  if (url.protocol !== "https:") return "the relay URL must use https";
  if (url.username !== "" || url.password !== "") return "the relay URL must not carry a user name or password";
  if (url.port !== "" && url.port !== HTTPS_PORT) return "the relay URL must use port 443";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) return "the relay URL must name a public host, not an IP address";
  if (!host.includes(".") || host === "localhost" || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return "the relay URL must name a public DNS host";
  }
  return null;
}
