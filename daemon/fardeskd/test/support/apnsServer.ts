// A real local HTTP/2 server that plays APNs for tests (TLS with the committed test-only certificate).
import { readFileSync } from "node:fs";
import { createSecureServer } from "node:http2";
import type { Http2SecureServer, IncomingHttpHeaders, ServerHttp2Session, ServerHttp2Stream } from "node:http2";
import type { AddressInfo } from "node:net";
import { createApnsClient } from "../../src/push/apns.js";
import type { ApnsClient } from "../../src/push/apns.js";
import { fixturePath } from "./env.js";

export const APNS_TEST_CERT = readFileSync(fixturePath("apns", "localhost-test-only.crt.pem"), "utf8");
const APNS_TEST_KEY = readFileSync(fixturePath("apns", "localhost-test-only.key.pem"), "utf8");

/** `dropSession`: tear the connection down without an answer (a stale session). `hang`: read the request and never answer. */
export type Scripted = { status: number; body: string; closeSession?: boolean; dropSession?: boolean; hang?: boolean };
export type Recorded = { path: string; headers: IncomingHttpHeaders; body: string };
export type ApnsTestServer = {
  host: string;
  requests: Recorded[];
  sessions: number;
  closed: number;
  script: Scripted[];
  stop(): Promise<void>;
};

// A real APNs client pointed at the local test server (both environments).
export function createTestApnsClient(server: ApnsTestServer): ApnsClient {
  return createApnsClient({
    tokenSource: { token: (): string => "jwt" },
    topic: "com.example.fardesk",
    hosts: { sandbox: server.host, production: server.host },
    ca: APNS_TEST_CERT,
  });
}

/** Answers one request as scripted: the answer, no answer at all (hang), or the whole session torn down. */
function play(stream: ServerHttp2Stream, scripted: Scripted): void {
  if (scripted.hang === true) return;
  if (scripted.dropSession === true) {
    stream.session?.destroy();
    return;
  }
  stream.respond({ ":status": scripted.status });
  stream.end(scripted.body);
  if (scripted.closeSession === true) stream.session?.close();
}

/** Counts the sessions in `state`; returns the ones that are open. */
function countSessions(server: Http2SecureServer, state: Pick<ApnsTestServer, "sessions" | "closed">): ReadonlySet<ServerHttp2Session> {
  const open = new Set<ServerHttp2Session>();
  server.on("session", (session) => {
    state.sessions += 1;
    open.add(session);
    session.on("close", () => {
      open.delete(session);
      state.closed += 1;
    });
  });
  return open;
}

export async function startApnsServer(): Promise<ApnsTestServer> {
  const server: Http2SecureServer = createSecureServer({ cert: APNS_TEST_CERT, key: APNS_TEST_KEY });
  const state = { requests: [] as Recorded[], sessions: 0, closed: 0, script: [] as Scripted[] };
  const open = countSessions(server, state);
  server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    let body = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      body += chunk;
    });
    stream.on("end", () => {
      state.requests.push({ path: String(headers[":path"]), headers, body });
      play(stream, state.script.shift() ?? { status: 200, body: "" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const stop = async (): Promise<void> => {
    const closed = new Promise<void>((resolve) => server.close(() => { resolve(); }));
    // Node 22 waits here for a client that keeps its connection open; newer versions end an idle one themselves.
    for (const session of open) session.destroy();
    await closed;
  };
  return Object.assign(state, { host: `https://localhost:${port}`, stop });
}
