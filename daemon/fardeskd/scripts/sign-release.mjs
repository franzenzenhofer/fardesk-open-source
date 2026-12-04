// Signs a release package with the publisher key (public/docs/RELEASE-SIGNING.md), for deploy/build-release.sh:
//   node scripts/sign-release.mjs <package> <version>     the private key (PKCS#8 PEM) on stdin; the signature document
//                                                         to stdout
// The key is on this process's stdin, so it runs under plain node and imports nothing but Node's own modules: no
// development dependency (tsx, zod, the daemon's sources) is loaded while the key is here (N-2 of the security review of
// 2026-12-01). The document is the same, byte for byte, as signRelease in src/update/signature.ts makes; a test holds
// both to that (src/update/plainSigner.test.ts).
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const FORMAT = "fardesk-release-v1";
// A version holds no space and no line break, so the statement cannot be read two ways.
const VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,64}$/;
const KEY_ID_HEX = 16;
const USAGE = "usage: node scripts/sign-release.mjs <package> <version>   (the private key on stdin)";

const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

function signatureDocument(bytes, version, privatePem) {
  if (!VERSION_PATTERN.test(version)) throw new Error(`"${version}" cannot be signed: a version is 1 to 64 letters, digits, dots, plus and minus signs`);
  const privateKey = createPrivateKey(privatePem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("the publisher key is not an Ed25519 private key");
  const raw = Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url");
  const keyId = sha256Hex(raw).slice(0, KEY_ID_HEX);
  const sha256 = sha256Hex(bytes);
  const statement = Buffer.from(`${FORMAT}\nversion ${version}\nsha256 ${sha256}\n`, "utf8");
  return { format: FORMAT, version, sha256, keyId, signature: sign(null, statement, privateKey).toString("base64") };
}

const [packagePath, version, extra] = process.argv.slice(2);
if (packagePath === undefined || version === undefined || extra !== undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
} else {
  try {
    const document = signatureDocument(readFileSync(packagePath), version, readFileSync(0, "utf8"));
    process.stdout.write(`${JSON.stringify(document)}\n`);
  } catch (error) {
    // Only the message: an error object could carry key material in its fields.
    process.stderr.write(`sign-release: ${error instanceof Error ? error.message : "failed"}\n`);
    process.exitCode = 1;
  }
}
