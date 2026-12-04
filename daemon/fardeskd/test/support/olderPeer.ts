// A stand-in for a daemon older than feature `signed-update`: it serves only the lifeline of public/docs/VERSIONING.md
// (GET /v1/machine, GET /v1/update/package, POST /v1/machine/update), answers any other route with 404 "no route", and
// takes any package with a right SHA-256 (it checks no signature and ignores headers it does not know), like 4.23.0.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { sha256Hex } from "../../src/auth/tokenCrypto.js";
import type { Release } from "./release.js";

export type OlderPeer = {
  url: string;
  /** The packages it was given, with the headers that came with each. */
  received: { bytes: Buffer; headers: IncomingMessage["headers"] }[];
  close(): Promise<void>;
};

const OLD_FEATURES = ["chat-image", "self-update"];

function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export async function startOlderPeer(version: string, release: Release | null): Promise<OlderPeer> {
  const received: OlderPeer["received"] = [];
  const takeUpdate = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const bytes = await bodyOf(request);
    if (sha256Hex(bytes) !== request.headers["x-fardesk-package-sha256"]) {
      answer(response, 400, { error: { code: "invalid_request", message: "the package does not match its X-Fardesk-Package-Sha256 header" } });
      return;
    }
    received.push({ bytes, headers: request.headers });
    answer(response, 200, { ok: true, state: "running" });
  };
  const server: Server = createServer((request, response) => {
    const route = `${request.method ?? ""} ${request.url ?? ""}`;
    if (route === "GET /v1/machine") answer(response, 200, { name: "Peer A", version, contractVersion: 4, features: OLD_FEATURES });
    else if (route === "GET /v1/update/package" && release !== null) response.writeHead(200, { "content-type": "application/gzip" }).end(release.bytes);
    else if (route === "POST /v1/machine/update") void takeUpdate(request, response);
    else answer(response, 404, { error: { code: "not_found", message: `no route ${route}` } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: async () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => { resolve(); }); }),
  };
}
