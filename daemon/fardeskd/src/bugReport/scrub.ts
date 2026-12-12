// The scrubber of a bug report (feature "bug-reports", #219): the last check before the owner sees a report and long
// before anything is posted. It knows what this daemon knows at run time (known.ts: the computer's names, addresses,
// user, home, paired devices, peers, Claude homes and chat folders) plus the shapes of private values (tailnet and
// network addresses, home paths, mail addresses, tokens and keys, ids). On a hit it REFUSES the text and names the line
// and the kind of value, never the value: the text goes back to be rewritten in general words, nothing is replaced and
// sent. The same idea as the text check the project runs on its own tickets and commits, built into the daemon.
//
// The rule for names: a name that is a common word (commonWords.ts) is never a hit. Any other name of four or more
// characters is a hit anywhere, also inside a longer word; a name of two or three characters only as a whole word. A
// part of a folder path (a chat's folder, a Claude home) is a hit only as a whole word (#267).
import { FIELD_SEPARATOR, LONG_HEX_SOURCE, LONG_RUN_SOURCE, SECRET_FIELD_NAMES, SLASHED_RUN_SOURCE, VALUE_CHAR, secretShaped, slashedSecret } from "../failures/redact.js";
import { isCommonWord } from "./commonWords.js";

/** What the scrubber knows of this computer. Every list may be empty. */
export type KnownValues = {
  /** This computer: its configured name, its display name, its host names. */
  computerNames: string[];
  /** Its addresses: Tailscale and local network. */
  addresses: string[];
  userNames: string[];
  homePaths: string[];
  /** The names of the devices paired with it. */
  deviceNames: string[];
  /** The other computers it knows: names, display names, host names. */
  peerNames: string[];
  /** Paths and names of its Claude (and Codex) homes. */
  claudeHomes: string[];
  /** The folders of its chats. */
  folders: string[];
};

export const NO_KNOWN_VALUES: KnownValues = { computerNames: [], addresses: [], userNames: [], homePaths: [], deviceNames: [], peerNames: [], claudeHomes: [], folders: [] };

/** One line with one kind of private value on it (`line` counts from 1). */
/** `column` and `length`: where the first such value on the line starts (1-based) and how long it is; absent for a value
 * split over two lines. They let the text be rewritten in one try without the refusal repeating the value (#267). */
export type ScrubHit = { line: number; what: string; column?: number; length?: number };
export type ScrubResult = { clean: true } | { clean: false; hits: ScrubHit[] };

/** One kind of private value: what the refusal calls it, the general words the builder puts in its place, how it is found. */
export type Rule = { what: string; replacement: string; pattern: RegExp; allowed?: (match: RegExpExecArray) => boolean };
export type Span = { start: number; end: number; rule: Rule };

const REDACTED = "[redacted]";
const NOT_REDACTED = String.raw`(?!\[redacted\])`;
/** Account names of a home path that are the neutral forms of the documents (the export gate accepts the same). */
const NEUTRAL_ACCOUNTS = new Set(["dev", "someone", "runner", "user", "username", "you", "your", "yourname", "name", "shared"]);
const NEUTRAL_MAIL_DOMAINS = new Set(["example.com", "example.org", "example.net"]);
const PUBLIC_MAIL = new Set(["git@github.com"]);
const NOT_ADDRESSES = new Set(["127.0.0.1", "0.0.0.0", "::1", "::", "localhost"]);
const MAX_OCTET = 255;
/** A plain number shorter than this is a count or a port, not a name. */
const MIN_NUMBER_DIGITS = 6;
/** A name of this many characters or fewer is a hit only as a whole word. */
const SHORT_NAME_CHARS = 3;
const MIN_TERM_CHARS = 2;

const WORD_BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const WORD_AFTER = String.raw`(?![\p{L}\p{N}])`;
const PATH_BEFORE = String.raw`(?<![\p{L}\p{N}_.\-])`;
const PATH_AFTER = String.raw`(?![\p{L}\p{N}_\-]|\.[\p{L}\p{N}])`;
const ADDRESS_BEFORE = String.raw`(?<![\p{L}\p{N}.:])`;
const ADDRESS_AFTER = String.raw`(?![\p{N}a-fA-F]|[.:][a-fA-F]|\.\p{N})`;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const regex = (source: string, flags = "giu"): RegExp => new RegExp(source, flags);

const isTailnetIPv4 = (octets: number[]): boolean => octets[0] === 100 && (octets[1] ?? 0) >= 64 && (octets[1] ?? 0) <= 127;
const isAddressShape = (match: RegExpExecArray): boolean => {
  const octets = match[0].split(".").map(Number);
  return octets.every((octet) => octet <= MAX_OCTET) && !isTailnetIPv4(octets) && !NOT_ADDRESSES.has(match[0]);
};

/** The shapes of private values, found without knowing the computer. */
const SHAPES: readonly Rule[] = [
  { what: "a tailnet address", replacement: "an address", pattern: regex(String.raw`(?<![\d.])100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?!\d)`) },
  { what: "a tailnet address", replacement: "an address", pattern: regex(String.raw`\bfd7a:115c:a1e0:[0-9a-f:]*`) },
  { what: "a tailnet name", replacement: "a computer", pattern: regex(String.raw`\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b`) },
  { what: "a network address", replacement: "an address", pattern: regex(String.raw`(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)`), allowed: (match) => !isAddressShape(match) },
  { what: "a home path", replacement: "a project folder", pattern: regex(String.raw`(?:\/(?:Users|home)\/|\b[A-Za-z]:\\Users\\)([A-Za-z0-9._\-]+)`), allowed: (match) => NEUTRAL_ACCOUNTS.has((match[1] ?? "").toLowerCase()) },
  { what: "an email address", replacement: "an email address", pattern: regex(String.raw`[A-Za-z0-9._%+\-]+@([A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,})`), allowed: (match) => NEUTRAL_MAIL_DOMAINS.has((match[1] ?? "").toLowerCase()) || PUBLIC_MAIL.has(match[0].toLowerCase()) },
  { what: "a token or key", replacement: REDACTED, pattern: regex(String.raw`\bbearer\s+${NOT_REDACTED}[^\s"',;}]+`) },
  { what: "a token or key", replacement: REDACTED, pattern: regex(String.raw`\b(?:${SECRET_FIELD_NAMES})${FIELD_SEPARATOR}${NOT_REDACTED}(${VALUE_CHAR}{8,})`), allowed: (match) => !/\d/u.test(match[1] ?? "") },
  { what: "a token or key", replacement: REDACTED, pattern: regex(String.raw`\b(?:gh[pousr]_|github_pat_|sk-ant-|sk-|xox[abprs]-|AKIA)[A-Za-z0-9_\-]{8,}`, "gu") },
  { what: "a token or key", replacement: REDACTED, pattern: regex(LONG_HEX_SOURCE) },
  { what: "a token or key", replacement: REDACTED, pattern: regex(LONG_RUN_SOURCE, "gu"), allowed: (match) => !secretShaped(match[0]) },
  { what: "a token or key", replacement: REDACTED, pattern: regex(SLASHED_RUN_SOURCE, "gu"), allowed: (match) => !slashedSecret(match[0]) },
  { what: "a token or key", replacement: REDACTED, pattern: regex(String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----`, "gu") },
  { what: "a pairing link", replacement: "a pairing link", pattern: regex(String.raw`fardesk:\/\/pair\?\S*`) },
  { what: "an id", replacement: "an id", pattern: regex(String.raw`\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`) },
];

type Kind = Pick<Rule, "what" | "replacement">;
const KINDS = {
  computer: { what: "this computer's name", replacement: "a computer" },
  address: { what: "an address of this computer", replacement: "an address" },
  user: { what: "the user name", replacement: "the user" },
  home: { what: "a home path", replacement: "a project folder" },
  device: { what: "a paired device's name", replacement: "a paired device" },
  peer: { what: "a peer's name", replacement: "a computer" },
  claudeHome: { what: "a Claude home", replacement: "a Claude home" },
  folder: { what: "a chat's folder", replacement: "a project folder" },
} satisfies Record<string, Kind>;

const isShortNumber = (term: string): boolean => /^\d+$/u.test(term) && term.length < MIN_NUMBER_DIGITS;
/** A folder like ".claude" counts as its word: a leading dot does not make a common word private. */
const usableTerm = (term: string): boolean => term.length >= MIN_TERM_CHARS && !isCommonWord(term.replace(/^\.+/u, "")) && !isShortNumber(term);

/** A name's own terms: each of its words, and the whole name when it has more than one word and not all of them are common. */
function nameTerms(name: string): { term: string; whole: boolean }[] {
  const trimmed = name.trim();
  const words = trimmed.split(/[^\p{L}\p{N}]+/u).filter(usableTerm);
  const terms = words.map((word) => ({ term: word, whole: word.length <= SHORT_NAME_CHARS }));
  return words.length > 0 && trimmed.length >= MIN_TERM_CHARS && !/^[\p{L}\p{N}]+$/u.test(trimmed) ? [...terms, { term: trimmed, whole: true }] : terms;
}

const nameRule = (kind: Kind, { term, whole }: { term: string; whole: boolean }): Rule => {
  const body = escape(term).replace(/\s+/gu, String.raw`\s+`);
  return { ...kind, pattern: regex(whole ? `${WORD_BEFORE}${body}${WORD_AFTER}` : body) };
};

const pathRule = (kind: Kind, path: string): Rule => ({ ...kind, pattern: regex(`${PATH_BEFORE}${escape(path)}${PATH_AFTER}`) });

const addressRule = (address: string): Rule => ({ ...KINDS.address, pattern: regex(`${ADDRESS_BEFORE}${escape(address)}${ADDRESS_AFTER}`) });

const trimPath = (path: string): string => path.trim().replace(/\/+$/u, "");

/** The folder names of a path that can name a project: below the home (or below the first level), not common words. */
function pathParts(path: string, homes: readonly string[]): string[] {
  const home = homes.find((candidate) => candidate.length > 1 && path.toLowerCase().startsWith(`${candidate.toLowerCase()}/`));
  const rest = home === undefined ? path.split("/").filter(Boolean).slice(1) : path.slice(home.length).split("/").filter(Boolean);
  return rest.filter(usableTerm);
}

function namesRules(kind: Kind, names: readonly string[]): Rule[] {
  return names.flatMap(nameTerms).map((term) => nameRule(kind, term));
}

function pathsRules(kind: Kind, values: readonly string[], homes: readonly string[]): Rule[] {
  const paths = values.map(trimPath).filter((value) => value.includes("/") && value.length >= MIN_TERM_CHARS);
  const names = values.filter((value) => !value.includes("/"));
  const parts = paths.flatMap((path) => pathParts(path, homes)).map((part) => nameRule(kind, { term: part, whole: true }));
  return [...paths.map((path) => pathRule(kind, path)), ...parts, ...namesRules(kind, names)];
}

/** Every rule for this computer: the shapes first, then its known values. */
export function rulesFor(known: KnownValues): Rule[] {
  const homes = known.homePaths.map(trimPath);
  const addresses = known.addresses.map((value) => value.trim()).filter((value) => value.length >= MIN_TERM_CHARS && !NOT_ADDRESSES.has(value.toLowerCase()));
  return [
    ...SHAPES,
    ...namesRules(KINDS.computer, known.computerNames),
    ...addresses.map(addressRule),
    ...namesRules(KINDS.user, known.userNames),
    ...homes.filter((home) => home.includes("/")).map((home) => pathRule(KINDS.home, home)),
    ...namesRules(KINDS.device, known.deviceNames),
    ...namesRules(KINDS.peer, known.peerNames),
    ...pathsRules(KINDS.claudeHome, known.claudeHomes, homes),
    ...pathsRules(KINDS.folder, known.folders, homes),
  ];
}

/** Where each rule finds a value in `text` (spans may overlap). */
export function spansIn(text: string, rules: readonly Rule[]): Span[] {
  const spans: Span[] = [];
  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      if (match[0].length === 0) pattern.lastIndex += 1;
      else if (rule.allowed?.(match) !== true) spans.push({ start: match.index, end: match.index + match[0].length, rule });
    }
  }
  return spans.toSorted((a, b) => a.start - b.start || b.end - a.end);
}

/** How many values of each kind a text holds. */
function countsIn(text: string, rules: readonly Rule[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const span of spansIn(text, rules)) counts.set(span.rule.what, (counts.get(span.rule.what) ?? 0) + 1);
  return counts;
}

/** The kinds a value split over the end of line `a` and the start of line `b` adds: found in the joined lines, not in either alone. */
function splitKinds(a: string, b: string, rules: readonly Rule[]): string[] {
  const alone = countsIn(a, rules);
  for (const [what, count] of countsIn(b, rules)) alone.set(what, (alone.get(what) ?? 0) + count);
  const found = new Set<string>();
  for (const joined of [`${a.trimEnd()}${b.trimStart()}`, `${a.trimEnd()} ${b.trimStart()}`]) {
    for (const [what, count] of countsIn(joined, rules)) if (count > (alone.get(what) ?? 0)) found.add(what);
  }
  return [...found];
}

/** Checks a text: clean, or every line with the kinds of private value on it. */
export function scrub(text: string, known: KnownValues): ScrubResult {
  const rules = rulesFor(known);
  const lines = text.split("\n");
  const hits = new Map<string, ScrubHit>();
  const add = (line: number, what: string, span?: Span): void => {
    const key = `${String(line)}|${what}`;
    if (hits.has(key)) return;
    hits.set(key, span === undefined ? { line, what } : { line, what, column: span.start + 1, length: span.end - span.start });
  };
  lines.forEach((line, index) => {
    for (const span of spansIn(line, rules)) add(index + 1, span.rule.what, span);
  });
  for (let index = 0; index + 1 < lines.length; index += 1) {
    for (const what of splitKinds(lines[index] ?? "", lines[index + 1] ?? "", rules)) {
      add(index + 1, what);
      add(index + 2, what);
    }
  }
  const sorted = [...hits.values()].toSorted((a, b) => a.line - b.line);
  return sorted.length === 0 ? { clean: true } : { clean: false, hits: sorted };
}

const placeOf = (hit: ScrubHit): string =>
  hit.column === undefined || hit.length === undefined ? hit.what : `${hit.what} (column ${String(hit.column)}, ${String(hit.length)} characters)`;

/** The refusal: each line and the kinds of value on it with where the first one starts and its length, never the value. */
export function refusalText(hits: readonly ScrubHit[]): string {
  const byLine = new Map<number, string[]>();
  for (const hit of hits) byLine.set(hit.line, [...(byLine.get(hit.line) ?? []), placeOf(hit)]);
  const lines = [...byLine.entries()].toSorted((a, b) => a[0] - b[0]).map(([line, kinds]) => `line ${String(line)}: ${[...new Set(kinds)].join(", ")}`);
  return `The text holds private values and was not taken (${lines.join("; ")}). Rewrite these lines in general words (a computer, a project folder, the phone, an address) and try again; the values are not repeated here.`;
}
