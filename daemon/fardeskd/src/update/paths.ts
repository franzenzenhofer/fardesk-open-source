// Where a self-update keeps its files: under <stateDir>/update, plus the installed release package next to dist/.
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_PACKAGE_FILE = "release.tgz";
/** The signature document of release.tgz, next to it (public/docs/RELEASE-SIGNING.md). */
export const RELEASE_SIGNATURE_FILE = "release-signature.json";

/** The install folder is the parent of dist/: the module sits in dist/update/ (and in src/update/ under test). `fileURLToPath` decodes a space or a non-ASCII character in the path. */
export const installDirOf = (moduleUrl: string): string => fileURLToPath(new URL("../../", moduleUrl));

export const INSTALL_DIR = installDirOf(import.meta.url);

export type UpdatePaths = {
  dir: string;
  stateFile: string;
  /** Written by the installer wrapper when the installer ends: its exit code as text. */
  exitFile: string;
  /** Written by the installer wrapper when it starts: its process id, alive for as long as the installer runs. */
  pidFile: string;
  logFile: string;
  /** The package that was posted, as received. */
  stagedPackage: string;
  /** The same package, unpacked: this is what the installer gets. */
  unpackedDir: string;
};

export function updatePaths(stateDir: string): UpdatePaths {
  const dir = join(stateDir, "update");
  return {
    dir,
    stateFile: join(dir, "state.json"),
    exitFile: join(dir, "installer-exit-code"),
    pidFile: join(dir, "installer-pid"),
    logFile: join(dir, "installer.log"),
    stagedPackage: join(dir, "staged-release.tgz"),
    unpackedDir: join(dir, "unpacked"),
  };
}
