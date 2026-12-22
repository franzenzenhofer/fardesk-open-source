// The AppleScripts the daemon runs against Ghostty (macOS). They are files run with `osascript <file> <args>`:
// user text and terminal ids arrive as argv items of `on run argv`, never inside script source, so nothing needs quoting.
// Written to <stateDir>/applescript/ at startup. Terminology: `sdef /Applications/Ghostty.app` (Ghostty 1.4.0).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../../../config/fileModes.js";

export const SCRIPT_DIR = "applescript";

/** One line per terminal: id TAB tty TAB pid TAB working directory. Read-only. */
export const LIST_SCRIPT = `on run argv
  set fieldSeparator to tab
  set lineSeparator to linefeed
  set report to ""
  tell application "Ghostty"
    repeat with theTerminal in terminals
      set report to report & (id of theTerminal) & fieldSeparator & (tty of theTerminal) & fieldSeparator & (pid of theTerminal) & fieldSeparator & (working directory of theTerminal) & lineSeparator
    end repeat
  end tell
  return report
end run
`;

/** argv: text, terminal id. Types the text as a paste, then presses Enter. */
export const TYPE_SCRIPT = `on run argv
  set theText to item 1 of argv
  set terminalId to item 2 of argv
  tell application "Ghostty"
    set theTerminal to first terminal whose id is terminalId
    input text theText to theTerminal
    send key "enter" to theTerminal
  end tell
end run
`;

/** argv: text, terminal id. Puts the text in as a paste, without Enter: it is sent only after the screen showed it. */
export const PASTE_SCRIPT = `on run argv
  set theText to item 1 of argv
  set terminalId to item 2 of argv
  tell application "Ghostty"
    set theTerminal to first terminal whose id is terminalId
    input text theText to theTerminal
  end tell
end run
`;

/** argv: terminal id. Presses Escape in that terminal: closes a Claude Code dialog without choosing an option. */
export const ESCAPE_SCRIPT = `on run argv
  set terminalId to item 1 of argv
  tell application "Ghostty"
    set theTerminal to first terminal whose id is terminalId
    send key "escape" to theTerminal
  end tell
end run
`;

/** argv: key name (Ghostty's names: "digit1", "enter"), terminal id. Presses that one key, nothing else (#240). */
export const PRESS_SCRIPT = `on run argv
  set keyName to item 1 of argv
  set terminalId to item 2 of argv
  tell application "Ghostty"
    set theTerminal to first terminal whose id is terminalId
    send key keyName to theTerminal
  end tell
end run
`;

/**
 * argv: terminal id. Returns the user's temporary folder and the path of the screen file, one per line (#240: a dialog
 * is read before it is answered). Ghostty has no property for the screen; its action "write_screen_file:copy" writes the
 * screen to a temporary file and puts that file's path on the clipboard. The script keeps every item of the clipboard
 * first and puts them back right after, and fails (types nothing) when no path arrived. It reads and deletes nothing:
 * the daemon reads and removes the file only when it is a regular file named screen.txt inside that temporary folder,
 * which is where Ghostty 1.4 writes it (checked on a real Ghostty, 2026-12-01; screenFile.ts, L-1): a path the owner
 * copied in that second is never read and never deleted.
 */
export const SCREEN_SCRIPT = `use AppleScript version "2.4"
use framework "Foundation"
use framework "AppKit"
use scripting additions

on run argv
  set terminalId to item 1 of argv
  set thePasteboard to current application's NSPasteboard's generalPasteboard()
  set savedItems to my copyOfItems(thePasteboard)
  set countBefore to thePasteboard's changeCount()
  tell application "Ghostty"
    set theTerminal to first terminal whose id is terminalId
    perform action "write_screen_file:copy" on theTerminal
  end tell
  set screenPath to missing value
  repeat 50 times
    if (thePasteboard's changeCount()) is not countBefore then
      set screenPath to (thePasteboard's stringForType:(current application's NSPasteboardTypeString))
      exit repeat
    end if
    delay 0.02
  end repeat
  if (thePasteboard's changeCount()) is not countBefore then
    thePasteboard's clearContents()
    if (count of savedItems) > 0 then thePasteboard's writeObjects:savedItems
  end if
  if screenPath is missing value then error "Ghostty did not write its screen"
  -- Nothing is read or removed here: the daemon checks that the path is Ghostty's own screen file (screenFile.ts, L-1).
  set temporaryFolder to (current application's NSTemporaryDirectory()) as text
  return temporaryFolder & linefeed & (screenPath as text)
end run

on copyOfItems(thePasteboard)
  set saved to {}
  set theItems to thePasteboard's pasteboardItems()
  if theItems is missing value then return saved
  repeat with anItem in theItems
    set itemCopy to current application's NSPasteboardItem's alloc()'s init()
    repeat with aType in (anItem's types())
      set theData to (anItem's dataForType:aType)
      if theData is not missing value then (itemCopy's setData:theData forType:aType)
    end repeat
    set end of saved to itemCopy
  end repeat
  return saved
end copyOfItems
`;

/** argv: terminal id. Closes the tab holding that terminal; when the tab has splits, only that terminal. */
export const CLOSE_SCRIPT = `on run argv
  set terminalId to item 1 of argv
  tell application "Ghostty"
    repeat with theWindow in windows
      repeat with theTab in tabs of theWindow
        set matching to (terminals of theTab whose id is terminalId)
        if (count of matching) > 0 then
          if (count of (terminals of theTab)) is 1 then
            close tab theTab
          else
            close (item 1 of matching)
          end if
          return
        end if
      end repeat
    end repeat
  end tell
  error "no Ghostty tab holds terminal " & terminalId
end run
`;

/**
 * argv: folder, command, then KEY=VALUE environment entries. Opens a new tab in the front window of the RUNNING Ghostty
 * (a new window when none is open) that runs the command, and returns its terminal id. Never `open -na`: that starts a
 * second Ghostty, and AppleScript then reaches only one of the two, so the other one's chats can no longer be typed into.
 */
export const OPEN_SCRIPT = `on run argv
  set theDirectory to item 1 of argv
  set theCommand to item 2 of argv
  set theEnvironment to {}
  if (count of argv) > 2 then set theEnvironment to items 3 thru -1 of argv
  tell application "Ghostty"
    set theConfiguration to new surface configuration
    set initial working directory of theConfiguration to theDirectory
    set command of theConfiguration to theCommand
    if (count of theEnvironment) > 0 then set environment variables of theConfiguration to theEnvironment
    if (count of windows) > 0 then
      set theTab to new tab in front window with configuration theConfiguration
    else
      set theWindow to new window with configuration theConfiguration
      set theTab to selected tab of theWindow
    end if
    activate
    return id of (focused terminal of theTab)
  end tell
end run
`;

export const SCRIPTS = { list: LIST_SCRIPT, type: TYPE_SCRIPT, paste: PASTE_SCRIPT, escape: ESCAPE_SCRIPT, press: PRESS_SCRIPT, screen: SCREEN_SCRIPT, close: CLOSE_SCRIPT, open: OPEN_SCRIPT } as const;
export type ScriptName = keyof typeof SCRIPTS;

function sameContent(path: string, content: string): boolean {
  try {
    return readFileSync(path, "utf8") === content;
  } catch {
    return false;
  }
}

/** Writes the scripts under `<stateDir>/applescript/` (only when missing or changed) and returns their paths. */
export function installScripts(stateDir: string): Record<ScriptName, string> {
  const dir = join(stateDir, SCRIPT_DIR);
  mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
  const paths = {} as Record<ScriptName, string>;
  for (const name of Object.keys(SCRIPTS) as ScriptName[]) {
    const path = join(dir, `ghostty-${name}.applescript`);
    if (!sameContent(path, SCRIPTS[name])) writeFileSync(path, SCRIPTS[name], { mode: PRIVATE_FILE_MODE });
    paths[name] = path;
  }
  return paths;
}
