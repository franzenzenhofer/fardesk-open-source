import { afterEach, describe, expect, it } from "vitest";
import { relayAnswer, startRelayServer } from "../../test/support/relayServer.js";
import type { RelayTestServer } from "../../test/support/relayServer.js";
import { RELAY_TIMEOUT_MS, RelayError, createRelayClient, isRelayForbidden, isRelayRegistrationGone, redactReason } from "./relayClient.js";
import type { ResolvedAddress } from "./relayAddress.js";

let server: RelayTestServer;

afterEach(async () => {
  await server.stop();
});

const target = (): { relayUrl: string; relayId: string; sendSecret: string } => ({ relayUrl: server.url, relayId: "Zk3vQ9mT2xLp7WcR5nYb8H", sendSecret: "s".repeat(43) });
const push = { ciphertext: "abc", nonce: "AAECAwQFBgcICQoL", kind: "DONE", collapseId: "s1:DONE" } as const;

describe("relay client", () => {
  it("posts the relay id, the send secret and the encrypted part to /v1/send", async () => {
    server = await startRelayServer();
    await createRelayClient().send(target(), push);
    expect(server.requests).toEqual([{ method: "POST", path: "/v1/send", body: { relayId: target().relayId, sendSecret: target().sendSecret, ...push } }]);
  });

  it("posts the relay id and the send secret to /v1/unregister", async () => {
    server = await startRelayServer();
    await createRelayClient().unregister(target());
    expect(server.requests).toEqual([{ method: "POST", path: "/v1/unregister", body: { relayId: target().relayId, sendSecret: target().sendSecret } }]);
  });

  it("names the relay's reason when it refuses, and calls a gone or forbidden registration over", async () => {
    server = await startRelayServer();
    server.script.push(relayAnswer(410, "gone", "BadDeviceToken"), relayAnswer(403, "forbidden"), relayAnswer(502, "apns_failed", "TooManyRequests"), { status: 500, body: "<html>" });
    const client = createRelayClient();
    const answers = [];
    for (let attempt = 0; attempt < 4; attempt += 1) answers.push(await client.send(target(), push).then(() => null, (error: unknown) => error));
    expect(answers.map((error) => (error as RelayError).message)).toEqual([
      "the push relay refused the push: 410 gone: BadDeviceToken",
      "the push relay refused the push: 403 forbidden",
      "the push relay refused the push: 502 apns_failed: TooManyRequests",
      "the push relay refused the push: 500 UnparseableResponse",
    ]);
    expect(answers.map(isRelayRegistrationGone)).toEqual([true, false, false, false]);
    expect(answers.map(isRelayForbidden)).toEqual([false, true, false, false]);
    expect(isRelayRegistrationGone(new Error("network"))).toBe(false);
  });

  it("keeps the relay's retry-after on a refusal", async () => {
    server = await startRelayServer();
    server.script.push({ ...relayAnswer(429, "rate_limited"), headers: { "retry-after": "7" } }, relayAnswer(429, "rate_limited"));
    const first = await createRelayClient().send(target(), push).then(() => null, (error: unknown) => error as RelayError);
    const second = await createRelayClient().send(target(), push).then(() => null, (error: unknown) => error as RelayError);
    expect([first?.retryAfterMs, second?.retryAfterMs]).toEqual([7000, null]);
  });

  it("never writes the send secret or a key-like string a relay echoes back (F16)", async () => {
    server = await startRelayServer();
    const secret = target().sendSecret;
    server.script.push(relayAnswer(502, `bad ${secret}`, `again ${secret} and ${"K".repeat(50)} ${"x".repeat(300)}`));
    const failure = await createRelayClient().send(target(), push).then(() => null, (error: unknown) => error as RelayError);
    expect(failure?.message).not.toContain(secret);
    expect(failure?.message).not.toContain("K".repeat(32));
    expect(failure?.reason.length).toBeLessThanOrEqual(120);
    expect(redactReason("ok: Done", [secret])).toBe("ok: Done");
  });

  it("does not follow a redirect to another address (F10)", async () => {
    server = await startRelayServer();
    server.script.push({ status: 302, body: "", headers: { location: "http://127.0.0.1:9/v1/send" } });
    await expect(createRelayClient().send(target(), push)).rejects.toThrow();
    expect(server.requests).toHaveLength(1);
  });

  it("gives up on a relay that does not answer", async () => {
    server = await startRelayServer();
    server.script.push({ status: 200, body: "", hang: true });
    await expect(createRelayClient(100).send(target(), push)).rejects.toThrow();
  });
});

// SEC-10, F10: the host name of the relay URL is checked when the phone hands it over; the address it resolves to is
// checked at every connection, and the connection goes to that checked address, so a second lookup cannot differ.
describe("relay client: the address behind the relay's name", () => {
  /** A stand-in for DNS: one answer per lookup, in order, and every name it was asked. */
  function dns(...answers: string[][]): { resolve: (host: string) => Promise<ResolvedAddress[]>; asked: string[] } {
    const asked: string[] = [];
    const resolve = async (host: string): Promise<ResolvedAddress[]> => {
      asked.push(host);
      return Promise.resolve((answers[asked.length - 1] ?? []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
    };
    return { resolve, asked };
  }
  const namedTarget = (url: string): { relayUrl: string; relayId: string; sendSecret: string } => ({ ...target(), relayUrl: url });

  it("posts nothing when the name resolves to a private, link-local or tailnet address, among public ones too", async () => {
    server = await startRelayServer();
    for (const bad of ["10.0.0.5", "169.254.169.254", "100.64.0.7", "fd7a:115c:a1e0::7"]) {
      const lookup = dns(["8.8.8.8", bad]);
      const client = createRelayClient(RELAY_TIMEOUT_MS, lookup.resolve);
      await expect(client.send(namedTarget("https://relay.example.com"), push)).rejects.toThrow(`resolves to ${bad}, which is not a public address`);
      expect(lookup.asked).toEqual(["relay.example.com"]);
    }
    expect(server.requests).toEqual([]);
  });

  it("connects to the address it checked: a second answer of the name server is never asked for", async () => {
    server = await startRelayServer();
    const port = new URL(server.url).port;
    // The test sandbox lets a loopback relay through (as the URL check does); outside it only public addresses count.
    const lookup = dns(["127.0.0.1"], ["10.0.0.5"]);
    await createRelayClient(RELAY_TIMEOUT_MS, lookup.resolve).send(namedTarget(`http://relay.example.com:${port}`), push);
    expect(lookup.asked).toEqual(["relay.example.com"]);
    expect(server.requests.map((request) => request.path)).toEqual(["/v1/send"]);
  });

  it("refuses plain http and a loopback address outside the test sandbox", async () => {
    server = await startRelayServer();
    const outside = createRelayClient(RELAY_TIMEOUT_MS, dns(["127.0.0.1"]).resolve, false);
    await expect(outside.send(target(), push)).rejects.toThrow("the relay URL must use https");
    await expect(outside.send(namedTarget("https://relay.example.com"), push)).rejects.toThrow("resolves to 127.0.0.1, which is not a public address");
    expect(server.requests).toEqual([]);
  });
});
