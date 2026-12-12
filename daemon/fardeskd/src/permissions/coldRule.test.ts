import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fixturePath } from "../../test/support/env.js";
import { CONFIG_DEFAULTS } from "../config/config.js";
import { wholeMinutes } from "../core/elapsed.js";
import { MS_PER_SECOND } from "../core/time.js";
import { coldVerdict, idleWords, tokenWords } from "./coldRule.js";

const wordsTable = z.object({
  elapsed: z.array(z.object({ seconds: z.number(), long: z.string(), minutes: z.number() })),
  tokens: z.array(z.object({ count: z.number(), words: z.string() })),
});

const NOW = Date.parse("2026-11-15T10:00:00.000Z");
const LIMITS = CONFIG_DEFAULTS.coldResume;
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();
const facts = (lastHoursAgo: number, contextTokens: number | null, cacheHoursAfter = 1): Parameters<typeof coldVerdict>[0] => ({
  contextTokens,
  lastTurnAt: hoursAgo(lastHoursAgo),
  cacheExpiresAt: hoursAgo(lastHoursAgo - cacheHoursAfter),
});

describe("the cold rule (#237)", () => {
  it("is cold once the cache expired, the last turn is older than the limit and the chat is big", () => {
    expect(coldVerdict(facts(3, 150_000), LIMITS, NOW)).toEqual({ inactiveSince: Date.parse(hoursAgo(3)), contextTokens: 150_000 });
    expect(coldVerdict(facts(3, 49_999), LIMITS, NOW)).toBe("small");
  });

  it("is warm while the cache lives, before the limit, without facts, after a compaction and when asking is off", () => {
    expect(coldVerdict(facts(0.5, 150_000), LIMITS, NOW)).toBe("warm");
    expect(coldVerdict(facts(1.5, 150_000, 2), LIMITS, NOW)).toBe("warm");
    expect(coldVerdict(facts(0.5, 150_000, 1 / 12), LIMITS, NOW)).toBe("warm");
    expect(coldVerdict(facts(3, null), LIMITS, NOW)).toBe("warm");
    expect(coldVerdict({ contextTokens: 20_000, lastTurnAt: null, cacheExpiresAt: null }, LIMITS, NOW)).toBe("warm");
    expect(coldVerdict(facts(3, 150_000), { ...LIMITS, ask: false }, NOW)).toBe("warm");
  });

  it("follows the configured limits: a 5-minute cache with afterMinutes 0 is cold after 5 minutes", () => {
    expect(coldVerdict(facts(0.1, 150_000, 1 / 12), { ...LIMITS, afterMinutes: 0 }, NOW)).not.toBe("warm");
  });

  it("says idle time and size in short words", () => {
    expect([0.2, 45, 180, 4 * 24 * 60].map((minutes) => idleWords(NOW - minutes * 60_000, NOW))).toEqual(["1 min", "45 min", "3 h", "4 d"]);
    expect([950, 150_000, 1_234_567].map(tokenWords)).toEqual(["950", "150k", "1.2M"]);
  });

  it("#381: words idle time, stall minutes and size by the app's rule, from the table the app's tests read too", () => {
    const { elapsed, tokens } = wordsTable.parse(JSON.parse(readFileSync(fixturePath("words", "elapsed-and-tokens.json"), "utf8")));
    for (const row of elapsed) {
      const ms = row.seconds * MS_PER_SECOND;
      expect({ seconds: row.seconds, long: idleWords(NOW - ms, NOW), minutes: wholeMinutes(ms) }).toEqual({ seconds: row.seconds, long: row.long, minutes: row.minutes });
    }
    for (const row of tokens) expect({ count: row.count, words: tokenWords(row.count) }).toEqual(row);
  });
});
