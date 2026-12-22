// @ts-check
// Version comparison for release numbers like 4.2.0 or 4.3.0-beta.1 (a pre-release is older than its release).
// A plain Node module with no imports of its own: the daemon and scripts/setup.sh run the same rules.
import { ReleaseRuleError } from "./releaseKeys.mjs";

// The one grammar of a release version, the same in the app (SemanticVersion.swift): test/fixtures/version-cases.json.
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * @param {string} version
 * @returns {{ core: [string, string, string]; pre: string[] }}
 */
function parse(version) {
  const match = VERSION_PATTERN.exec(version);
  if (match === null) throw new ReleaseRuleError("invalid_request", `"${version}" is not a version number like 4.2.0`);
  const [, major = "0", minor = "0", patch = "0", pre] = match;
  return { core: [major, minor, patch], pre: pre === undefined ? [] : pre.split(".") };
}

/**
 * Two texts of digits by their value, exact at any size (a JavaScript number is not above 2^53).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareDigits(a, b) {
  const [left, right] = [a.replace(/^0+/, ""), b.replace(/^0+/, "")];
  if (left.length !== right.length) return Math.sign(left.length - right.length);
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function comparePart(a, b) {
  const numeric = /^\d+$/;
  if (numeric.test(a) && numeric.test(b)) return compareDigits(a, b);
  if (numeric.test(a)) return -1;
  if (numeric.test(b)) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * @param {string[]} a
 * @param {string[]} b
 * @returns {number}
 */
function comparePre(a, b) {
  if (a.length === 0 || b.length === 0) return Math.sign(b.length - a.length);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = comparePart(a[index] ?? "", b[index] ?? "");
    if (order !== 0) return order;
  }
  return Math.sign(a.length - b.length);
}

/**
 * -1 when `a` is older than `b`, 0 when equal, 1 when newer. Throws `invalid_request` for a text that is no version.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareVersions(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < left.core.length; index += 1) {
    const order = compareDigits(left.core[index] ?? "", right.core[index] ?? "");
    if (order !== 0) return order;
  }
  return comparePre(left.pre, right.pre);
}
