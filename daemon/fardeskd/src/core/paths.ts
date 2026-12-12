// Whether a path lies inside a folder, by its text: the paths are compared as given (no symlinks resolved, no `..`
// folded). Two rules, named for what they do with the folder itself: a list of folders to leave out counts the folder
// too; a safety check in front of a removal never counts it, so the folder itself is never taken for something in it.
import { sep } from "node:path";

const withSeparator = (folder: string): string => (folder.endsWith(sep) ? folder : `${folder}${sep}`);

/** True for a path below `folder`; the folder itself is not inside it. */
export const isInside = (path: string, folder: string): boolean => path !== folder && path.startsWith(withSeparator(folder));

/** True for a path below `folder` and for the folder itself. */
export const isInsideOrEqual = (path: string, folder: string): boolean => path === folder || path.startsWith(withSeparator(folder));
