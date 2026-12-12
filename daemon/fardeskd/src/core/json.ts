// Reading a text that should be JSON but may not be (a peer's answer, a stream message, a relay's error body).

/** The parsed value, or null when `text` is no JSON: the caller's schema then refuses it like any other wrong shape. */
export function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
