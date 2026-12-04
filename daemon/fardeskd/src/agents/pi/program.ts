// Where the pi coding agent is installed (pi.dev/install.sh, packages/coding-agent/README.md of the pi repository): the
// install script prefers a writable folder on PATH (~/.local/bin, ~/bin, Homebrew's) and else puts the launcher into
// ~/.pi/agent/bin; `npm install -g` uses npm's global folder. The daemon finds it through agents/program.ts.
import { join } from "node:path";
import { sharedPlaces } from "../program.js";
import type { ProgramSpec } from "../program.js";

export const PI_DISPLAY_NAME = "pi";
export const PI_CONFIG_KEY = "agents.pi.binary";

export const piPlaces = (home: string, platform: NodeJS.Platform): string[] =>
  [join(home, ".local", "bin"), join(home, ".pi", "agent", "bin"), join(home, "bin"), ...sharedPlaces(home, platform)];

/** pi as `agents.pi.binary` names it. */
export const piProgram = (configured: string): ProgramSpec =>
  ({ displayName: PI_DISPLAY_NAME, configKey: PI_CONFIG_KEY, configured, places: piPlaces });
