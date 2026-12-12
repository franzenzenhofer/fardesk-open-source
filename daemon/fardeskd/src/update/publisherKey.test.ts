// The publisher keys in the source and the key lines of the config: every line parses, a malformed one fails loudly.
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { thrown } from "../../test/support/errors.js";
import { PUBLISHER_KEYS, keyIdOf, makePublisherKeyPair, parsePublicKeyLine, publicKeyLineOf, trustedKeysOf } from "./publisherKey.js";

const SCRIPT = fileURLToPath(new URL("../../scripts/release-key.ts", import.meta.url));

describe("the publisher keys in the source", () => {
  it("all parse, each with its own id (also true while the list is empty)", () => {
    const trusted = trustedKeysOf([]);
    expect(trusted).toHaveLength(PUBLISHER_KEYS.length);
    expect(new Set(trusted.map((key) => key.id)).size).toBe(PUBLISHER_KEYS.length);
    for (const key of trusted) expect(key.key.asymmetricKeyType).toBe("ed25519");
  });

  it("hold the publisher's key: a release of this source installs only signed packages", () => {
    expect(PUBLISHER_KEYS.length).toBeGreaterThan(0);
    expect(trustedKeysOf([]).map((key) => key.id)).toEqual(PUBLISHER_KEYS.map((line) => parsePublicKeyLine(line).id));
  });

  it("would fail as a whole if one entry in the list were malformed", () => {
    const good = makePublisherKeyPair().publicLine;
    expect(() => trustedKeysOf([], [good, "ed25519:not-a-key"])).toThrow("publisher key 2 in the source is not a key line");
  });
});

describe("a key line", () => {
  it("round-trips a new key pair: the line parses back to the same public key, the id is 16 hex characters", () => {
    const { privatePem, publicLine } = makePublisherKeyPair();
    const parsed = parsePublicKeyLine(publicLine);
    expect(publicKeyLineOf(parsed.key)).toBe(publicLine);
    expect(publicKeyLineOf(createPublicKey(createPrivateKey(privatePem)))).toBe(publicLine);
    expect(parsed.id).toMatch(/^[0-9a-f]{16}$/);
    expect(parsed.id).toBe(keyIdOf(Buffer.from(publicLine.slice("ed25519:".length), "base64")));
  });

  it("refuses every malformed line and never repeats the line in the message", () => {
    const line = makePublisherKeyPair().publicLine;
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" });
    const malformed = ["", line.slice(0, -1), `${line}A`, line.replace("ed25519:", "ed448:"), ` ${line}`, `${line}\n`, line.replace("ed25519:", ""), rsa, "ed25519:AAAA"];
    for (const entry of malformed) {
      expect(() => parsePublicKeyLine(entry, "update.trustedKeys entry 1"), JSON.stringify(entry)).toThrow("update.trustedKeys entry 1 is not a key line");
      const { message } = thrown(() => parsePublicKeyLine(entry));
      if (entry !== "") expect(message, JSON.stringify(entry)).not.toContain(entry);
    }
  });

  it("names the config entry that is malformed, and a key listed twice counts once", () => {
    const line = makePublisherKeyPair().publicLine;
    expect(() => trustedKeysOf([line, "x"], [])).toThrow("update.trustedKeys entry 2 is not a key line");
    expect(trustedKeysOf([line], [line])).toHaveLength(1);
  });
});

describe("scripts/release-key.ts make", () => {
  it("prints the private key on stdout only, and the public line that belongs to it on stderr", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, "make"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/^-----BEGIN PRIVATE KEY-----\n[\s\S]+-----END PRIVATE KEY-----\n$/);
    const publicLine = publicKeyLineOf(createPublicKey(createPrivateKey(run.stdout)));
    expect(run.stdout).not.toContain(publicLine);
    expect(run.stderr).toContain(`\n${publicLine}\n`);
    expect(run.stderr).not.toContain("PRIVATE KEY");
  });
});
