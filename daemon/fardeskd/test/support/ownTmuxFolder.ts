// Before every test file: a tmux folder of its own, inside the run folder. A daemon looks at every tmux server of its user
// (listTmuxSockets), and all test files used to put theirs into the one folder in /tmp: a test daemon could then list a chat
// that waited in the terminal of another test, and its test counted one chat too many (2026-12-23).
import { TMUX_FOLDER_PREFIX } from "./deadRuns.js";
import { makeTempDir } from "./env.js";

process.env["TMUX_TMPDIR"] = makeTempDir(TMUX_FOLDER_PREFIX);
