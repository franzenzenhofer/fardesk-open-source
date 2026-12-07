// Signs a release package with the publisher key (public/docs/RELEASE-SIGNING.md), for deploy/build-release.sh:
//   node scripts/sign-release.mjs <package> <version>     the private key (PKCS#8 PEM) on stdin; the signature document
//                                                         to stdout
// The key is on this process's stdin, so it runs under plain node and loads nothing but Node's own modules and the plain
// Node modules of the check (src/update/releaseRules.mjs and releaseKeys.mjs, which import only node: modules): no
// development dependency (tsx, zod, the daemon's compiled sources) is loaded while the key is here (N-2 of the security
// review of 2026-12-01). The statement and the document are the daemon's own function, so they cannot drift apart; a
// test holds the plain-node imports (src/update/plainSigner.test.ts, src/update/plainModules.test.ts).
import { readFileSync } from "node:fs";
import { signRelease } from "../src/update/releaseRules.mjs";

const USAGE = "usage: node scripts/sign-release.mjs <package> <version>   (the private key on stdin)";

const [packagePath, version, extra] = process.argv.slice(2);
if (packagePath === undefined || version === undefined || extra !== undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
} else {
  try {
    const document = signRelease(readFileSync(packagePath), version, readFileSync(0, "utf8"));
    process.stdout.write(`${JSON.stringify(document)}\n`);
  } catch (error) {
    // Only the message: an error object could carry key material in its fields.
    process.stderr.write(`sign-release: ${error instanceof Error ? error.message : "failed"}\n`);
    process.exitCode = 1;
  }
}
