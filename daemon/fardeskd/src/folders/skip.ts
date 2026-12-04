// The folders the daemon never opens on its own: the scan, the browse and the tidy of the used folders all ask here.
import { sep } from "node:path";

/**
 * Never opened. On macOS, the first `readdirSync` of a privacy-protected folder (Desktop, Documents, Downloads, ...) by
 * a launchd daemon shows a permission dialog and blocks the daemon's only thread until someone answers it: in practice
 * a Mac daemon hung for 1.3 h on kTCCServiceSystemPolicyDesktopFolder. Cloud folders can stall the same way while
 * their provider syncs; removable and network volumes (`/Volumes`) ask for their own permission.
 */
const SKIPPED_NAMES: readonly string[] = [
  "node_modules",
  "Library",
  ".Trash",
  "Desktop",
  "Documents",
  "Downloads",
  "Movies",
  "Music",
  "Pictures",
  "Public",
  "Applications",
  "Volumes",
];
/** Cloud-synced folders (Dropbox, Google Drive, OneDrive, iCloud, Box): matched by name, case-insensitive. */
const CLOUD_FOLDER = /dropbox|google ?drive|onedrive|icloud|cloudstorage|^box$/i;

/** A protected, cloud or dependency folder by its name. */
export const isSkipped = (name: string): boolean => SKIPPED_NAMES.includes(name) || CLOUD_FOLDER.test(name);

/** A folder the scan walks into: not hidden and not skipped. */
export const isScannable = (name: string): boolean => !name.startsWith(".") && !isSkipped(name);

/** No part of the path is a skipped folder, so the daemon may open it or look inside it (hidden parts were typed or used). */
export const isOpenable = (path: string): boolean => path.split(sep).every((part) => !isSkipped(part));
