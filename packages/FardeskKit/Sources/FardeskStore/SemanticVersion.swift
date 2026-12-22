/// A release number like `4.2.0`, compared number by number (`4.10.0` is newer than `4.9.0`). A pre-release after `-`
/// is older than its release and ordered like SemVer, a build tag after `+` is ignored. The same grammar and order as the
/// daemon's `compareVersions` (`update/releaseVersion.mjs`), so the app and the daemon agree on which machine is older;
/// both read the cases of `daemon/fardeskd/test/fixtures/version-cases.json`.
public struct SemanticVersion: Comparable, Hashable, Sendable {
    /// Major, minor and patch as digits without leading zeros: a number of any size compares exactly.
    private let core: [String]
    /// The dot-separated parts after `-`, numbers without leading zeros; empty for a release.
    private let preRelease: [String]

    /// Nil unless the text is exactly three whole numbers, with an optional pre-release and build tag.
    public init?(_ text: String) {
        let grammar = #/([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([0-9A-Za-z.\-]+))?(?:\+[0-9A-Za-z.\-]+)?/#
        guard let match = text.wholeMatch(of: grammar.matchingSemantics(.unicodeScalar)) else { return nil }
        core = [match.1, match.2, match.3].map { Self.normalised(String($0)) }
        preRelease = match.4?.split(separator: ".", omittingEmptySubsequences: false).map { Self.normalised(String($0)) } ?? []
    }

    public static func < (lhs: SemanticVersion, rhs: SemanticVersion) -> Bool {
        for (left, right) in zip(lhs.core, rhs.core) where left != right { return isSmaller(left, than: right) }
        return preReleaseOrder(lhs.preRelease, rhs.preRelease) < 0
    }

    private static func isNumber(_ part: String) -> Bool {
        !part.isEmpty && part.utf8.allSatisfy { (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0) }
    }

    /// One spelling per value, so equal versions are equal texts and hash alike.
    private static func normalised(_ part: String) -> String {
        guard isNumber(part) else { return part }
        let digits = part.drop { $0 == "0" }
        return digits.isEmpty ? "0" : String(digits)
    }

    /// Two numbers without leading zeros: the longer one is larger.
    private static func isSmaller(_ left: String, than right: String) -> Bool {
        left.count == right.count ? left < right : left.count < right.count
    }

    /// SemVer item 11: no pre-release is newer than any; parts compare numerically when both are numbers, a number is
    /// older than a word, words compare as text, and a shorter list that matches so far is older.
    private static func preReleaseOrder(_ lhs: [String], _ rhs: [String]) -> Int {
        if lhs.isEmpty || rhs.isEmpty { return (rhs.count - lhs.count).signum() }
        for (left, right) in zip(lhs, rhs) where left != right {
            switch (isNumber(left), isNumber(right)) {
            case (true, true): return isSmaller(left, than: right) ? -1 : 1
            case (true, false): return -1
            case (false, true): return 1
            case (false, false): return left < right ? -1 : 1
            }
        }
        return (lhs.count - rhs.count).signum()
    }
}
