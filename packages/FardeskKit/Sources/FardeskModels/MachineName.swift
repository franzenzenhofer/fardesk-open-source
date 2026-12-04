import Foundation

/// Body of `POST /v1/machine/name` (feature `machineDisplayName`): `name` nil or empty goes back to the configured name.
/// The key is always sent: the daemon wants `{ "name": null }`, not an empty object.
public struct MachineNameRequest: Codable, Sendable, Hashable {
    public let name: String?

    public init(name: String?) {
        self.name = name
    }

    private enum CodingKeys: String, CodingKey { case name }

    public init(from decoder: any Decoder) throws {
        name = try decoder.container(keyedBy: CodingKeys.self).decode(String?.self, forKey: .name)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
    }
}

/// The longest display name a daemon takes.
public enum MachineDisplayName {
    public static let maxLength = 40

    /// The text the user typed as the daemon will store it: trimmed, nil when nothing is left. Never cut: a name that
    /// is too long is refused with the machine's own words, not silently shortened.
    public static func clean(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// True when the daemon would refuse the name: it counts UTF-16 units, not Characters.
    public static func exceedsLimit(_ name: String) -> Bool {
        name.utf16.count > maxLength
    }

    /// The name cut to the daemon's limit, for a field that limits what is typed (never used to rewrite a sent name).
    public static func limited(_ text: String) -> String {
        UTF16Limit.cut(text, to: maxLength)
    }
}
