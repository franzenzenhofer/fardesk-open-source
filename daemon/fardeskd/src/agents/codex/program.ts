// Where the Codex CLI is installed (https://github.com/openai/codex, README): its install script puts the binary into
// ~/.local/bin unless CODEX_INSTALL_DIR says otherwise (releases.openai.com/codex/install.sh: BIN_DIR="${CODEX_INSTALL_DIR:-$HOME/.local/bin}"),
// Homebrew (`brew install --cask codex`) and `npm install -g @openai/codex` use the package managers' folders. The
// daemon finds it through agents/program.ts.
import { join } from "node:path";
import { sharedPlaces } from "../program.js";
import type { ProgramSpec } from "../program.js";

export const CODEX_DISPLAY_NAME = "Codex";
export const CODEX_CONFIG_KEY = "codex.binary";

export const codexPlaces = (home: string, platform: NodeJS.Platform): string[] =>
  [join(home, ".local", "bin"), ...sharedPlaces(home, platform)];

/** The Codex CLI as `codex.binary` names it. */
export const codexProgram = (configured: string): ProgramSpec =>
  ({ displayName: CODEX_DISPLAY_NAME, configKey: CODEX_CONFIG_KEY, configured, places: codexPlaces });
