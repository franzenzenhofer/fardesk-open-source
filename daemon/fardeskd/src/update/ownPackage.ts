// The release package this machine was installed from (<install dir>/release.tgz): served to others, hashed for /v1/machine.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../auth/tokenCrypto.js";
import { FardeskError } from "../core/errors.js";
import { RELEASE_PACKAGE_FILE, RELEASE_SIGNATURE_FILE } from "./paths.js";
import { MAX_SIGNATURE_BYTES, readSignature } from "./signature.js";

export type OwnPackage = {
  /** SHA-256 (hex) of the installed package, null when this install has none. */
  sha256(): string | null;
  /** The package bytes; `not_found` when this install has none. */
  read(): Buffer<ArrayBuffer>;
  /** The signature document of the installed package (release-signature.json), null when there is none for exactly this package. */
  signature(): string | null;
};

export function createOwnPackage(installDir: string): OwnPackage {
  const file = join(installDir, RELEASE_PACKAGE_FILE);
  const signatureFile = join(installDir, RELEASE_SIGNATURE_FILE);
  let cached: { stamp: string; sha: string } | null = null;
  const sha256 = (): string | null => {
    if (!existsSync(file)) return null;
    const { mtimeMs, size } = statSync(file);
    const stamp = `${mtimeMs}:${size}`;
    if (cached?.stamp !== stamp) cached = { stamp, sha: sha256Hex(readFileSync(file)) };
    return cached.sha;
  };
  return {
    sha256,
    read(): Buffer<ArrayBuffer> {
      if (!existsSync(file)) throw new FardeskError("not_found", "this machine has no release package: it was not installed with deploy.sh or an update");
      return readFileSync(file);
    },
    signature(): string | null {
      // A signature left over from an earlier package (an unsigned deploy or update over a signed one) is not served.
      if (!existsSync(signatureFile) || statSync(signatureFile).size > MAX_SIGNATURE_BYTES) return null;
      const text = readFileSync(signatureFile, "utf8");
      const own = sha256();
      return own !== null && readSignature(text)?.sha256 === own ? text : null;
    },
  };
}
