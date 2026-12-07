// Words a name or a folder may be made of that tell nothing about the owner: device and computer words, plain folder
// words, the names of the tools. A known name that is one of them is never a hit of the scrubber (scrub.ts), alone or
// inside a longer word: a computer named "Studio" or a phone named "iPhone" must not block every report that says
// "studio" or "iPhone". Lower case. A word missing here only makes the scrubber refuse more, never less.
import { AGENT_DESCRIPTORS } from "../agents/registry.js";

export const COMMON_WORDS: ReadonlySet<string> = new Set([
  // devices and computers
  "iphone", "ipad", "ipod", "mac", "macbook", "imac", "macmini", "mini", "studio", "pro", "air", "max", "plus", "ultra",
  "laptop", "desktop", "notebook", "computer", "machine", "phone", "mobile", "tablet", "watch", "server", "box", "host",
  "hub", "node", "workstation", "android", "pixel", "galaxy", "linux", "ubuntu", "fedora", "debian", "windows", "thinkpad",
  "local", "localhost", "remote", "main", "home", "work", "office", "build", "test", "tests", "dev", "prod", "new", "old",
  "my", "the", "and", "of", "for", "owner", "user", "users", "admin", "root", "default", "primary", "second", "other",
  // folders
  "code", "src", "source", "sources", "repo", "repos", "repositories", "project", "projects", "documents", "downloads",
  "library", "applications", "volumes", "archive", "backup", "data", "tmp", "temp", "private", "var", "opt", "app", "apps",
  "web", "site", "website", "api", "lib", "packages", "daemon", "scripts", "notes", "git", "github", "worktrees",
  // folders of the system and of the home's hidden data (#267: "state" from a folder under it blocked every report)
  "state", "share", "config", "cache", "caches", "logs", "log", "bin", "etc", "usr", "public", "pictures", "music",
  "movies", "sessions", "history", "files", "folder", "folders",
  // the tools (each coding agent by its id, from the registry)
  "fardesk", "fardeskd", "coordinator", "tailscale", "npm",
  ...AGENT_DESCRIPTORS.map((descriptor) => descriptor.id),
]);

/** True for a word of the list, in any case. */
export const isCommonWord = (word: string): boolean => COMMON_WORDS.has(word.toLowerCase());
