// The dialog a chat waits at that no request describes, for the phone (#255, feature "screen-dialogs"): read from the
// chat's terminal with the same readers as a hand-off answer, and a numbered choice typed only into the very same dialog.
//
// When the screen is read: only when a phone asks (GET /v1/sessions/:id/screen-dialog), only while the chat waits at the
// computer with no open request, and at most once per SCREEN_REFRESH_MS per chat (a Ghostty read passes the clipboard),
// or per NOTHING_SHOWN_MS when the last read found no dialog: it may still have been drawing;
// a chat that leaves that state forgets its read. The text goes to the asking phone only: never into the session list,
// the stream, a push or a log line. An answer reads the screen again, without the cache, and types the digit only when
// the dialog there has exactly the words (`id`, SHA-256 of the whole text) the phone was shown (#240, M-1). A choice
// without a number is pointed at and confirmed under the same condition (pointerKeys.ts).
import type { ScreenDialogResult } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import type { Broker } from "../../../permissions/broker.js";
import { pointedDialogOf, screenDialogOf } from "../../../permissions/screenDialog.js";
import type { TerminalKey } from "../../../permissions/terminalKeys.js";
import type { ActionDeps } from "./actions.js";
import { confirmPointed } from "./pointerKeys.js";
import type { PointedChoice, PointerPad } from "./pointerKeys.js";

export const SCREEN_REFRESH_MS = 30_000;
const NOTHING_SHOWN_MS = 3_000;
const AT_COMPUTER = "answer it at the computer";
const OPEN_REQUEST_STATES: readonly string[] = ["pending", "terminal"];

/** How the terminal answers reach a chat's screen: read it (null: it cannot be read), and press a key only while `isShown`. */
export type ScreenAccess = {
  read(sessionId: string): Promise<string | null>;
  press(sessionId: string, check: { isShown: (screen: string) => boolean; notShown: string }, key: TerminalKey): Promise<void>;
  /** Hands `work` the pointer keys of the chat's terminal, inside the chat's turn: for a dialog whose options have no numbers. */
  pointer(sessionId: string, work: (pad: PointerPad) => Promise<void>): Promise<void>;
};

export type ScreenDialogs = {
  screenDialog(sessionId: string): Promise<ScreenDialogResult>;
  answerScreenDialog(sessionId: string, id: string, digit: string): Promise<void>;
};

/** Why the chat has no screen dialog for the phone now; null when it waits at one no request describes. */
function notWaitingAtDialog(deps: Pick<ActionDeps, "store">, broker: Broker, sessionId: string): string | null {
  const record = deps.store.find(sessionId);
  if (record === undefined) throw new FardeskError("not_found", `no session ${sessionId}`);
  if (record.summary.waitingFor !== "terminal") return "the chat does not wait at a dialog at the computer";
  const open = broker.activities(sessionId).some((activity) => "state" in activity && OPEN_REQUEST_STATES.includes(activity.state));
  return open ? "the chat waits for a request: answer it on its card" : null;
}

/** A fresh read of the chat's screen, as the phone gets it. */
async function readFresh(screens: ScreenAccess, sessionId: string, now: () => number): Promise<ScreenDialogResult> {
  const screen = await screens.read(sessionId);
  if (screen === null) return { shown: false, reason: `the terminal of this chat cannot be read: ${AT_COMPUTER}` };
  const dialog = screenDialogOf(screen);
  if (dialog === null) return { shown: false, reason: `the screen of this chat shows no dialog that can be read: ${AT_COMPUTER}` };
  return { shown: true, dialog: { ...dialog, readAt: new Date(now()).toISOString() } };
}

/** Makes the choice in the dialog with that `id`: by the pointer when its options carry no numbers, else by its number. */
async function choose(screens: ScreenAccess, sessionId: string, { id, digit }: PointedChoice): Promise<void> {
  const screen = await screens.read(sessionId);
  if (screen !== null && pointedDialogOf(screen) !== null) {
    await screens.pointer(sessionId, async (pad) => confirmPointed(pad, { id, digit }));
    return;
  }
  const isShown = (shown: string): boolean => {
    const dialog = screenDialogOf(shown);
    return dialog !== null && dialog.id === id && dialog.choices.some((choice) => choice.digit === digit);
  };
  const notShown = `the screen of session ${sessionId} does not show the dialog the phone showed, so nothing was typed: look at it again, or ${AT_COMPUTER}`;
  await screens.press(sessionId, { isShown, notShown }, { kind: "select", digit });
}

export function createScreenDialogs(deps: Pick<ActionDeps, "store">, broker: Broker, screens: ScreenAccess, now: () => number = Date.now): ScreenDialogs {
  const cache = new Map<string, { at: number; result: ScreenDialogResult }>();
  return {
    async screenDialog(sessionId): Promise<ScreenDialogResult> {
      const reason = notWaitingAtDialog(deps, broker, sessionId);
      if (reason !== null) {
        cache.delete(sessionId);
        return { shown: false, reason };
      }
      const cached = cache.get(sessionId);
      if (cached !== undefined && now() - cached.at < (cached.result.shown ? SCREEN_REFRESH_MS : NOTHING_SHOWN_MS)) return cached.result;
      const result = await readFresh(screens, sessionId, now);
      cache.set(sessionId, { at: now(), result });
      return result;
    },
    async answerScreenDialog(sessionId, id, digit): Promise<void> {
      const reason = notWaitingAtDialog(deps, broker, sessionId);
      if (reason !== null) throw new FardeskError("conflict", `${reason}, so nothing was typed`);
      cache.delete(sessionId);
      await choose(screens, sessionId, { id, digit });
    },
  };
}
