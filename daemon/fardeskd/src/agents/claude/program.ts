// Where Claude Code is installed (https://code.claude.com/docs/en/setup): the native installer puts the launcher at
// ~/.local/bin/claude (a link into ~/.local/share/claude/versions/), the older local install lived in ~/.claude/local,
// Homebrew (`brew install --cask claude-code`) and a global npm install use the package managers' folders, and the
// apt, dnf and apk packages /usr/bin. The daemon finds it through agents/program.ts.
import { join } from "node:path";
import { sharedPlaces } from "../program.js";
import type { ProgramSpec } from "../program.js";

export const CLAUDE_DISPLAY_NAME = "Claude Code";
export const CLAUDE_CONFIG_KEY = "claudeBinary";

export const claudePlaces = (home: string, platform: NodeJS.Platform): string[] =>
  [join(home, ".local", "bin"), join(home, ".claude", "local"), ...sharedPlaces(home, platform)];

/** Claude Code as `claudeBinary` names it. */
export const claudeProgram = (configured: string): ProgramSpec =>
  ({ displayName: CLAUDE_DISPLAY_NAME, configKey: CLAUDE_CONFIG_KEY, configured, places: claudePlaces });
