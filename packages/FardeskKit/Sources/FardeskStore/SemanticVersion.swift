/// A release number like `4.2.0`, compared number by number (`4.10.0` is newer than `4.9.0`). A pre-release after `-`
/// is older than its release and ordered like SemVer, a build tag after `+` is ignored: the same order as the daemon's
/// `compareVersions` (`update/releaseVersion.mjs`), so the app and the daemon agree on which machine is older.
public struct SemanticVersion: Comparable, Hashable, Sendable {
    public let numbers: [Int]
    /// The dot-separated parts after `-`; empty for a release.
    public let preRelease: [String]

    /// Nil unless the text starts with dot-separated whole numbers.
    public init?(_ text: String) {
        let withoutBuild = text.split(separator: "+", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        let halves = withoutBuild.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        let parts = (halves.first ?? "").split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        guard !parts.isEmpty, !parts.contains(nil) else { return nil }
        numbers = parts.compactMap { $0 }
        preRelease = halves.count > 1 ? halves[1].split(separator: ".", omittingEmptySubsequences: false).map(String.init) : []
    }

    public static func < (lhs: SemanticVersion, rhs: SemanticVersion) -> Bool {
        let count = max(lhs.numbers.count, rhs.numbers.count)
        for index in 0..<count {
            let (left, right) = (lhs.number(at: index), rhs.number(at: index))
            if left != right { return left < right }
        }
        return preReleaseOrder(lhs.preRelease, rhs.preRelease) < 0
    }

    public static func == (lhs: SemanticVersion, rhs: SemanticVersion) -> Bool {
        !(lhs < rhs) && !(rhs < lhs)
    }

    public func hash(into hasher: inout Hasher) {
        var trimmed = numbers
        while trimmed.last == 0 { trimmed.removeLast() }
        hasher.combine(trimmed)
        hasher.combine(preRelease)
    }

    private func number(at index: Int) -> Int {
        index < numbers.count ? numbers[index] : 0
    }

    /// SemVer item 11: no pre-release is newer than any; parts compare numerically when both are numbers, a number is
    /// older than a word, words compare as text, and a shorter list that matches so far is older.
    private static func preReleaseOrder(_ lhs: [String], _ rhs: [String]) -> Int {
        if lhs.isEmpty || rhs.isEmpty { return (rhs.count - lhs.count).signum() }
        for (left, right) in zip(lhs, rhs) where left != right {
            switch (Int(left), Int(right)) {
            case let (.some(a), .some(b)): return a < b ? -1 : 1
            case (.some, .none): return -1
            case (.none, .some): return 1
            case (.none, .none): return left < right ? -1 : 1
            }
        }
        return (lhs.count - rhs.count).signum()
    }
}
