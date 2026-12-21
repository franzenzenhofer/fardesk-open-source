import Foundation

/// The persistent line under a composer whose draft the size limit shortened (#532): the field still sends these
/// pictures, files and recordings now, but they are not kept with the draft, so they must be added again later.
public enum DraftSizeWords {
    private static let megabyte = 1_000_000

    /// What was left out, named as the draft holds it: a file by its name, pictures and recordings counted. Nil when
    /// the draft fits.
    public static func omitted(_ dropped: [DraftFileRecord], limit: Int) -> String? {
        guard !dropped.isEmpty else { return nil }
        return "Not kept with this draft: \(listing(dropped))."
            + " All drafts hold \(megabytes(limit)) together; add again from Photos or Files."
    }

    /// "report.pdf, 1 picture and 1 voice recording": a file by its name, the others counted.
    private static func listing(_ dropped: [DraftFileRecord]) -> String {
        let names = dropped.filter { $0.kind == .file }.map(\.name)
        let pictures = dropped.filter { $0.kind == .picture }.count
        let recordings = dropped.filter { $0.kind == .audio }.count
        let counted = [(pictures, "picture"), (recordings, "voice recording")]
            .filter { $0.0 > 0 }
            .map { Plural.count($0.0, $0.1) }
        return sentenceList(names + counted)
    }

    /// "a", "a and b", "a, b and c": how a sentence names its items.
    private static func sentenceList(_ items: [String]) -> String {
        guard let last = items.last else { return "" }
        guard items.count > 1 else { return last }
        return items.dropLast().joined(separator: ", ") + " and " + last
    }

    /// "64 MB", "0.5 MB": the budget in the unit a person reads it in.
    private static func megabytes(_ limit: Int) -> String {
        let value = Double(limit) / Double(megabyte)
        guard value != value.rounded() else { return "\(Int(value)) MB" }
        return String(format: "%.1f MB", value)
    }
}
