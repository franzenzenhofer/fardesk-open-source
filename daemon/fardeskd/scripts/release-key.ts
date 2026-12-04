// The publisher key of signed release packages (public/docs/RELEASE-SIGNING.md). Run in daemon/fardeskd:
//   npx tsx scripts/release-key.ts make                     new key pair: the private key (PKCS#8 PEM) to stdout, for the
//                                                           secret store; the public line for src/update/publisherKey.ts to stderr
//   npx tsx scripts/release-key.ts sign <package> <version> the private key on stdin; the signature document to stdout
//   npx tsx scripts/release-key.ts verify <package> <signature file> <public line>
//                                                           the daemon's own check; exit 0 when it verifies
import { readFileSync } from "node:fs";
import { makePublisherKeyPair, parsePublicKeyLine } from "../src/update/publisherKey.js";
import { signRelease, verifyRelease } from "../src/update/signature.js";

const USAGE = "usage: npx tsx scripts/release-key.ts make | sign <package> <version> | verify <package> <signature file> <public line>";

function make(): void {
  const { privatePem, publicLine } = makePublisherKeyPair();
  process.stdout.write(privatePem);
  process.stderr.write(`Public line for PUBLISHER_KEYS (src/update/publisherKey.ts) or update.trustedKeys:\n${publicLine}\n`);
}

function signFile(packagePath: string, version: string): void {
  const privatePem = readFileSync(0, "utf8");
  process.stdout.write(`${JSON.stringify(signRelease(readFileSync(packagePath), version, privatePem))}\n`);
}

function verifyFile(packagePath: string, signaturePath: string, publicLine: string): void {
  const signed = verifyRelease(readFileSync(packagePath), readFileSync(signaturePath, "utf8"), [parsePublicKeyLine(publicLine)]);
  process.stdout.write(`signature verifies: version ${signed.version}, key ${signed.keyId}\n`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "make" && args.length === 0) make();
  else if (command === "sign" && args.length === 2) signFile(args[0] ?? "", args[1] ?? "");
  else if (command === "verify" && args.length === 3) verifyFile(args[0] ?? "", args[1] ?? "", args[2] ?? "");
  else {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
  }
} catch (error) {
  // Only the message: an error object could carry key material in its fields.
  process.stderr.write(`release-key: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
