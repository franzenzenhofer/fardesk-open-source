// A real local HTTP server that plays the push relay for tests: it records every request and answers as scripted (default 200).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type RelayRequest = { method: string; path: string; body: Record<string, unknown> };
/** `hang`: read the request and never answer. */
export type RelayScripted = { status: number; body: string; hang?: boolean; headers?: Record<string, string> };
export type RelayTestServer = { url: string; requests: RelayRequest[]; script: RelayScripted[]; stop(): Promise<void> };

const OK: RelayScripted = { status: 200, body: JSON.stringify({ ok: true }) };

export async function startRelayServer(): Promise<RelayTestServer> {
  const state = { requests: [] as RelayRequest[], script: [] as RelayScripted[] };
  const server = createServer((request, response) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
    });
    request.on("end", () => {
      state.requests.push({ method: request.method ?? "", path: request.url ?? "", body: JSON.parse(text === "" ? "{}" : text) as Record<string, unknown> });
      const scripted = state.script.shift() ?? OK;
      if (scripted.hang === true) return;
      response.writeHead(scripted.status, { "content-type": "application/json", ...scripted.headers }).end(scripted.body);
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests: state.requests,
    script: state.script,
    stop: async (): Promise<void> => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    },
  };
}

/** A relay answer as the relay Worker gives it. */
export const relayAnswer = (status: number, error: string, reason?: string): RelayScripted => ({ status, body: JSON.stringify(reason === undefined ? { error } : { error, reason }) });
