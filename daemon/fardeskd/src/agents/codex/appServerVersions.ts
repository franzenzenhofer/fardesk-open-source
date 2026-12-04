// The Codex versions whose app-server Fardesk speaks to: only those whose exchanges were recorded
// (test/fixtures/codex/app-server/<version>, public/docs/CODEX-APP-SERVER.md). The server calls itself experimental, so a
// version this table does not know keeps the old path (`codex exec`, no approvals from the phone) until it is recorded too.

/** Version -> the day its exchanges were recorded (one fixtures folder each; serverTurnVersions.test.ts checks both ways). */
export const APP_SERVER_VERSIONS: Readonly<Record<string, string>> = {
  "0.170.0": "2026-12-01",
  "0.171.0": "2026-12-01",
  "0.172.0": "2026-12-01",
};

const VERSION_LINE = /^codex-cli (\d+\.\d+\.\d+)$/;

/** The recorded version `codex --version` printed ("codex-cli 0.170.0"), else null. */
export function appServerVersionOf(versionLine: string | null): string | null {
  const version = VERSION_LINE.exec(versionLine?.trim() ?? "")?.[1];
  return version !== undefined && Object.hasOwn(APP_SERVER_VERSIONS, version) ? version : null;
}
