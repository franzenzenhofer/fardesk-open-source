import Foundation

/// The accessible names of the composer's attachments and their Remove buttons (#420): each says which item it is, by
/// position and, for a file, by name, so a VoiceOver user tells "Remove file notes.txt, 1 of 2" from "..., 2 of 2".
/// Positions count from 1 and are those of the item's own kind. The identifiers are for the UI tests.
public enum ComposerAttachmentLabels {
    public enum Kind: Sendable {
        case picture
        case file(name: String)
        case recording

        var noun: String {
            switch self {
            case .picture: "picture"
            case .file: "file"
            case .recording: "voice recording"
            }
        }

        var slug: String {
            switch self {
            case .picture: "picture"
            case .file: "file"
            case .recording: "recording"
            }
        }
    }

    /// "Picture 2 of 3", "File report.pdf, 1 of 2", "Voice recording 1 of 1".
    public static func item(_ kind: Kind, position: Int, of count: Int) -> String {
        let text = phrase(kind, position: position, of: count)
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    /// "Remove picture 2 of 3", "Remove file report.pdf, 1 of 2", "Remove voice recording 1 of 1".
    public static func remove(_ kind: Kind, position: Int, of count: Int) -> String {
        "Remove " + phrase(kind, position: position, of: count)
    }

    /// "remove-picture-2", "remove-file-1", "remove-recording-1".
    public static func removeIdentifier(_ kind: Kind, position: Int) -> String {
        "remove-\(kind.slug)-\(position)"
    }

    private static func phrase(_ kind: Kind, position: Int, of count: Int) -> String {
        let place = "\(position) of \(count)"
        if case .file(let name) = kind, !name.trimmingCharacters(in: .whitespaces).isEmpty {
            return "\(kind.noun) \(name), \(place)"
        }
        return "\(kind.noun) \(place)"
    }
}
