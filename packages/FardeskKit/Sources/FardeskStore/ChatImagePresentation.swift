import FardeskModels

/// What the picture editor offers for a chat's current picture. A generated picture (`imageSource == .auto`) is not the
/// user's own, so there is nothing of theirs to remove; they choose their own or ask the coordinator for another.
public struct ChatImagePresentation: Equatable, Sendable {
    public static let generatedLine = "Generated picture. Choose your own, or ask the coordinator for one."

    public let hasImage: Bool
    public let isGenerated: Bool

    public init(label: SessionLabel) {
        hasImage = label.image != nil
        isGenerated = label.image != nil && label.imageSource == .auto
    }

    /// Remove only for a picture the user chose.
    public var offersRemove: Bool { hasImage && !isGenerated }

    /// The line in the footer that says the picture is generated; nil for the user's own or none.
    public var generatedNote: String? { isGenerated ? Self.generatedLine : nil }
}
