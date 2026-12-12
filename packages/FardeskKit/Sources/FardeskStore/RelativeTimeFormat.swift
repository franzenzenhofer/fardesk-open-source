import Foundation

/// Every elapsed time of the app in words, from one unit table: whole units are cut, never rounded (the daemon follows
/// the same rule, daemon/fardeskd/test/fixtures/words/elapsed-and-tokens.json). Short: "Now", "12s", "2m", "1h", "3d"
/// as in mockup 01. Long: "1 min", "5 min", "3 h", "2 d", never under a minute.
public enum RelativeTimeFormat {
    static let nowWord = "Now"
    private static let nowBelowSeconds = 10
    private static let secondsPerMinute = 60

    /// The largest unit first; the first one that fits names the time.
    private static let units: [(seconds: Int, short: String, long: String)] = [
        (86_400, "d", " d"), (3_600, "h", " h"), (secondsPerMinute, "m", " min"),
    ]

    private static func seconds(from start: Date, to end: Date) -> Int {
        SafeInt.clamped(end.timeIntervalSince(start))
    }

    public static func short(from start: Date, to end: Date) -> String {
        let seconds = seconds(from: start, to: end)
        if seconds < nowBelowSeconds { return nowWord }
        guard let unit = units.first(where: { seconds >= $0.seconds }) else { return "\(seconds)s" }
        return "\(seconds / unit.seconds)\(unit.short)"
    }

    /// "5 min", "3 h", "2 d": anything under two minutes reads "1 min".
    public static func long(from start: Date, to end: Date) -> String {
        let seconds = max(secondsPerMinute, seconds(from: start, to: end))
        let unit = units.first { seconds >= $0.seconds } ?? units[units.count - 1]
        return "\(seconds / unit.seconds)\(unit.long)"
    }

    /// Whole minutes since `start`, at least 1.
    public static func minutes(from start: Date, to end: Date) -> Int {
        max(1, seconds(from: start, to: end) / secondsPerMinute)
    }
}

extension RelativeTimeFormat {
    /// "since 5m", "since just now": the short form after "since", never "since Now".
    public static func since(from start: Date, to end: Date) -> String {
        let short = Self.short(from: start, to: end)
        return short == nowWord ? "since just now" : "since \(short)"
    }
}

/// `/Users/<x>/dev/app` and `/home/<x>/dev/app` become `~/dev/app`. `/Users/Shared` is the Mac's folder for all
/// users, nobody's home, so it keeps its full path (SSR-13).
public enum FolderLabel {
    private static let homeRoots: Set<Substring> = ["Users", "home"]

    public static func shortened(_ cwd: String) -> String {
        let parts = cwd.split(separator: "/")
        guard cwd.hasPrefix("/"), parts.count >= 2, homeRoots.contains(parts[0]), !(parts[0] == "Users" && parts[1] == "Shared") else { return cwd }
        let rest = parts.dropFirst(2)
        return rest.isEmpty ? "~" : "~/" + rest.joined(separator: "/")
    }
}
