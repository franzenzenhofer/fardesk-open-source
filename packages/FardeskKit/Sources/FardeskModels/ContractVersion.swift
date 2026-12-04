/// The contract version (`contractVersion` / `v`): the major of the release line. Any number decodes; a machine
/// of another major is shown as such and only its lifeline (machine info and update) is used (docs/VERSIONING.md).
public struct ContractVersion: Codable, Sendable, Hashable {
    /// The major this build speaks.
    public static let current = 4

    public let value: Int

    public init(_ value: Int = ContractVersion.current) {
        self.value = value
    }

    public init(from decoder: any Decoder) throws {
        value = try decoder.singleValueContainer().decode(Int.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(value)
    }

    /// True when the machine speaks the same major as this build.
    public var isCurrent: Bool { value == Self.current }

    /// Whether the machine speaks an older major, the same one, or a newer one than this build.
    public enum Relation: Equatable, Sendable {
        case older, same, newer
    }

    public var relation: Relation {
        if value < Self.current { return .older }
        return value > Self.current ? .newer : .same
    }
}

/// The plain line for a machine of an older major: it is the computer that has to be updated.
public let machineTooOldText = "This computer runs an older Fardesk. Update this computer."

/// The plain line for a machine of a newer major: it is the app that has to be updated.
public let machineTooNewText = "This computer runs a newer Fardesk. Update the app."

extension ContractVersion {
    /// The line to show for a machine of this contract, or nil when it speaks the same major as this build.
    public var mismatchText: String? {
        switch relation {
        case .older: machineTooOldText
        case .newer: machineTooNewText
        case .same: nil
        }
    }
}
