// The line protocol of `codex app-server` on its own: the four message shapes as the recordings have them (an answer
// has no method, a notification may have no params), and every other line is a protocol error.
import { describe, expect, it } from "vitest";
import { RpcError, createRpcPeer } from "./rpc.js";
import type { RpcHandlers, ServerRequest } from "./rpc.js";

function rig(): { written: string[]; requests: ServerRequest[]; notes: Array<[string, unknown]>; problems: string[]; peer: ReturnType<typeof createRpcPeer> } {
  const written: string[] = [];
  const requests: ServerRequest[] = [];
  const notes: Array<[string, unknown]> = [];
  const problems: string[] = [];
  const handlers: RpcHandlers = {
    request: (request) => { requests.push(request); },
    notification: (method, params) => { notes.push([method, params]); },
    protocolError: (problem) => { problems.push(problem); },
  };
  return { written, requests, notes, problems, peer: createRpcPeer((line) => { written.push(line); }, handlers) };
}

describe("the app-server line protocol", () => {
  it("settles a request with its result, and with an RpcError on an error answer", async () => {
    const { peer, written, problems } = rig();
    const first = peer.request("initialize", { clientInfo: { name: "fardesk" } });
    const second = peer.request("turn/start", {});
    expect(written.map((line) => JSON.parse(line) as unknown)).toEqual([
      { id: 1, method: "initialize", params: { clientInfo: { name: "fardesk" } } },
      { id: 2, method: "turn/start", params: {} },
    ]);
    peer.onLine(JSON.stringify({ id: 1, result: { codexHome: "/made/up" } }));
    peer.onLine(JSON.stringify({ error: { code: -32600, message: "thread not found: made-up" }, id: 2 }));
    await expect(first).resolves.toEqual({ codexHome: "/made/up" });
    await expect(second).rejects.toBeInstanceOf(RpcError);
    await expect(second).rejects.toThrow("thread not found: made-up");
    expect(problems).toEqual([]);
  });

  it("tells requests of the server from notifications, also without params", () => {
    const { peer, requests, notes, problems } = rig();
    peer.onLine(JSON.stringify({ id: 0, method: "item/commandExecution/requestApproval", params: { command: "ls" } }));
    peer.onLine(JSON.stringify({ method: "turn/started", params: { turn: { id: "t" } } }));
    peer.onLine(JSON.stringify({ method: "initialized" }));
    expect(requests).toEqual([{ id: 0, method: "item/commandExecution/requestApproval", params: { command: "ls" } }]);
    expect(notes).toEqual([["turn/started", { turn: { id: "t" } }], ["initialized", undefined]]);
    expect(problems).toEqual([]);
  });

  it("calls a line that is no JSON, no message, or an answer nobody asked for a protocol error", () => {
    const { peer, problems } = rig();
    peer.onLine("{not json");
    peer.onLine(JSON.stringify({ hello: "there" }));
    peer.onLine(JSON.stringify({ id: 7, result: {} }));
    expect(problems).toEqual([
      "the Codex app-server wrote a line that is not its protocol: {not json",
      'the Codex app-server wrote a line that is not its protocol: {"hello":"there"}',
      "the Codex app-server answered request 7, which was never asked",
    ]);
  });

  it("turns a handler that throws into a protocol error, so nothing leaves the process's line handler", () => {
    const problems: string[] = [];
    const throwing = (): void => { throw new Error("made-up handler failure"); };
    const peer = createRpcPeer(() => undefined, { request: throwing, notification: throwing, protocolError: (problem) => { problems.push(problem); } });
    expect(() => { peer.onLine(JSON.stringify({ method: "turn/completed", params: {} })); }).not.toThrow();
    expect(() => { peer.onLine(JSON.stringify({ id: 0, method: "item/tool/call", params: {} })); }).not.toThrow();
    expect(problems).toEqual([
      "Fardesk could not handle turn/completed from the Codex app-server: made-up handler failure",
      "Fardesk could not handle item/tool/call from the Codex app-server: made-up handler failure",
    ]);
  });

  it("answers the server's requests, and rejects what still waits once it closes", async () => {
    const { peer, written } = rig();
    peer.respond(0, { decision: "accept" });
    peer.fail(1, "Fardesk does not answer item/permissions/requestApproval");
    const waiting = peer.request("turn/interrupt", {});
    peer.close("the Codex turn ended");
    await expect(waiting).rejects.toThrow("the Codex turn ended");
    await expect(peer.request("turn/start", {})).rejects.toThrow("the Codex turn ended");
    expect(written.slice(0, 2).map((line) => JSON.parse(line) as unknown)).toEqual([
      { id: 0, result: { decision: "accept" } },
      { id: 1, error: { code: -32601, message: "Fardesk does not answer item/permissions/requestApproval" } },
    ]);
    expect(written).toHaveLength(3);
  });
});
