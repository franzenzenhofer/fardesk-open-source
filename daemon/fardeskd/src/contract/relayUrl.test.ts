// SEC-10: the daemon posts to the relay URL a phone hands over, so only a public https host on port 443 is accepted.
import { describe, expect, it } from "vitest";
import { relayUrlProblem } from "./relayUrl.js";

describe("relayUrlProblem", () => {
  it("accepts https on a public DNS name, with or without the standard port", () => {
    expect(relayUrlProblem("https://relay.example.com", false)).toBeNull();
    expect(relayUrlProblem("https://relay.example.com:443/path", false)).toBeNull();
  });

  it("refuses http, other ports and credentials", () => {
    expect(relayUrlProblem("http://relay.example.com", false)).toMatch(/https/);
    expect(relayUrlProblem("https://relay.example.com:8443", false)).toMatch(/443/);
    expect(relayUrlProblem("https://user:pw@relay.example.com", false)).toMatch(/user name/);
  });

  it("refuses IP literals (loopback, private, CGNAT, IPv6), localhost and local names", () => {
    for (const host of ["127.0.0.1", "10.0.0.5", "192.168.1.9", "100.64.0.7", "169.254.169.254", "[::1]", "[fd00::1]", "8.8.8.8"]) {
      expect(relayUrlProblem(`https://${host}`, false), host).toMatch(/IP address/);
    }
    for (const host of ["localhost", "studio.local", "app.localhost", "db.internal", "printer", "nas.lan"]) {
      expect(relayUrlProblem(`https://${host}`, false), host).toMatch(/public DNS/);
    }
  });

  it("lets a loopback http relay through only in the test sandbox", () => {
    expect(relayUrlProblem("http://127.0.0.1:5555", true)).toBeNull();
    expect(relayUrlProblem("http://127.0.0.1:5555", false)).toMatch(/https/);
    expect(relayUrlProblem("http://relay.example.com", true)).toMatch(/https/);
  });
});
