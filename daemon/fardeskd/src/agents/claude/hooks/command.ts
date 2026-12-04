// The hook command Claude Code runs (through `sh -c`) and the settings fragment that registers it.
// Spike C: curl over the Unix socket, `-f` so an HTTP error prints nothing, `|| true` so the hook
// always exits 0 and Claude Code falls back to its normal dialog when the daemon is not there.

import { shellQuote } from "../foreign/shellQuote.js";

export const HOOK_MARKER = "http://fardesk/hook";

const PERMISSION_CURL_SLACK_SECONDS = 5;
const PERMISSION_HOOK_SLACK_SECONDS = 10;
// Async hooks: Claude does not wait for them, and a busy daemon loop must not lose them.
const ASYNC_CURL_SECONDS = 2;

export const PERMISSION_EVENT = "PermissionRequest";
export const ASYNC_EVENTS = ["Stop", "SessionStart", "SessionEnd"] as const;

export type HookDefinition = {
  type: "command";
  command: string;
  timeout?: number;
  async?: true;
};

export type HookGroup = { hooks: HookDefinition[] };

export type HookEntries = Record<string, HookGroup[]>;

export type HookEntryOptions = { socketPath: string; permissionTimeoutSeconds: number };

/**
 * The header a PermissionRequest hook carries: how many seconds this hook was installed to wait (#240). A hook without it
 * was installed by an older daemon (or with an older setting) and waits at most `LEGACY_HOOK_WAIT_SECONDS`.
 */
export const HOOK_WAIT_HEADER = "x-fardesk-wait";
/** The permission window before #240 (15 minutes): the most a hook without `HOOK_WAIT_HEADER` is known to wait. */
export const LEGACY_HOOK_WAIT_SECONDS = 900;

/** `waitSeconds`: the window the hook was installed for, sent as `HOOK_WAIT_HEADER` (PermissionRequest only). */
export function buildHookCommand(socketPath: string, maxSeconds: number, waitSeconds?: number): string {
  const wait = waitSeconds === undefined ? "" : `-H '${HOOK_WAIT_HEADER}: ${String(waitSeconds)}' `;
  return (
    `curl -sf -m ${maxSeconds} --unix-socket ${shellQuote(socketPath)} ` +
    `-H 'Content-Type: application/json' ${wait}--data-binary @- ${HOOK_MARKER} 2>/dev/null || true`
  );
}

export function buildHookEntries(options: HookEntryOptions): HookEntries {
  const { socketPath, permissionTimeoutSeconds } = options;
  const entries: HookEntries = {
    [PERMISSION_EVENT]: [
      {
        hooks: [
          {
            type: "command",
            command: buildHookCommand(socketPath, permissionTimeoutSeconds + PERMISSION_CURL_SLACK_SECONDS, permissionTimeoutSeconds),
            timeout: permissionTimeoutSeconds + PERMISSION_HOOK_SLACK_SECONDS,
          },
        ],
      },
    ],
  };
  for (const event of ASYNC_EVENTS) {
    entries[event] = [
      { hooks: [{ type: "command", command: buildHookCommand(socketPath, ASYNC_CURL_SECONDS), async: true }] },
    ];
  }
  return entries;
}
