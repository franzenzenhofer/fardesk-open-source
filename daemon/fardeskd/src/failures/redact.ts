// What keeps secrets out of a failure record: every text that goes in passes `redact` first. It removes the secrets the
// request is known to carry (its own bearer token) and anything shaped like a secret: a bearer value, the value of a
// token, secret, password or key field, a long hex run, a long run of letters and digits (a UUID stays: it names a
// chat), standard base64 with "/" in it, and a long run of random-looking letters. It removes too much rather than too
// little; a record is for finding a cause, not for reading a secret. What it keeps on purpose: the first 200 characters of
// a message and the folders, and every paired device can read a record (public/SECURITY.md, state backups).

export const REDACTED = "[redacted]";

/** A known secret shorter than this is not looked for: it would match ordinary words. */
const MIN_SECRET_CHARS = 8;
const BEARER = /\bbearer\s+[^\s"',;}]+/giu;
const SECRET_FIELD = /\b(authorization|x-api-key|api[_-]?key|apns[_-]?token|access[_-]?token|refresh[_-]?token|token|secret|password|passwd)(["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"',;}&]+/giu;
const LONG_HEX = /\b[0-9a-f]{32,}\b/giu;
const LONG_RUN = /[A-Za-z0-9_\-+=]{32,}/gu;
/** Standard base64 has "/" in it, which splits it into short runs (N-3). A path starting with "/" is kept: its parts are judged one by one by LONG_RUN. */
const SLASHED_RUN = /[A-Za-z0-9_\-+=/]{32,}/gu;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const HAS_DIGIT = /\d/u;
const HAS_LETTER = /[A-Za-z]/u;
const HAS_LOWER = /[a-z]/u;
const HAS_UPPER = /[A-Z]/u;
const LETTERS_ONLY = /^[A-Za-z]+$/u;
/** Random letters are about half capitals; an identifier in camelCase has far fewer, a constant name has "_" in it. */
const MIN_CAPITAL_SHARE = 0.25;
const MAX_CAPITAL_SHARE = 0.75;

const CAPITALS = /[A-Z]/gu;
const capitalShare = (run: string): number => (run.match(CAPITALS)?.length ?? 0) / run.length;
/** A run of letters only that looks random (mixed case all through): a secret made of letters (N-3). */
const randomLetters = (run: string): boolean => LETTERS_ONLY.test(run) && capitalShare(run) >= MIN_CAPITAL_SHARE && capitalShare(run) <= MAX_CAPITAL_SHARE;
const secretShaped = (run: string): boolean => !UUID.test(run) && ((HAS_DIGIT.test(run) && HAS_LETTER.test(run)) || randomLetters(run));
/** A run with "/" that does not start like a path, with digits and both cases: base64 rather than a folder. */
const slashedSecret = (run: string): boolean => run.includes("/") && !run.startsWith("/") && HAS_DIGIT.test(run) && HAS_LOWER.test(run) && HAS_UPPER.test(run);

/** `text` without the given secrets and without anything shaped like a secret. */
export function redact(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) if (secret.length >= MIN_SECRET_CHARS) result = result.split(secret).join(REDACTED);
  return result
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(SECRET_FIELD, (_match, key: string, separator: string) => `${key}${separator}${REDACTED}`)
    .replace(LONG_HEX, REDACTED)
    .replace(SLASHED_RUN, (run) => (slashedSecret(run) ? REDACTED : run))
    .replace(LONG_RUN, (run) => (secretShaped(run) ? REDACTED : run));
}

/** `text` cut to `max` characters, with "..." when it was longer. */
export function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** Redacted first, then cut: a secret is never cut in half and left partly readable. */
export function clean(text: string, secrets: readonly string[], max: number): string {
  return cut(redact(text, secrets), max);
}
