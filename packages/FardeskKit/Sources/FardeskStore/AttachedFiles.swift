import CoreGraphics
import FardeskModels
import Foundation

/// A file the daemon named at the end of a user message: `Attached image: /abs/path.png`.
public struct AttachedFile: Equatable, Sendable, Identifiable {
    public enum Kind: String, Equatable, Sendable {
        case image, audio, file
    }

    public let kind: Kind
    public let path: String
    /// A picture's size in pixels and its blur, when its machine measured it (feature "picture-preview"); nil from an
    /// older daemon and for every other kind. A row that measures itself ahead reads `pixelSize`.
    public let picture: PictureFacts?

    public var id: String { path }

    /// The picture's size in pixels, upright; nil when it is unknown.
    public var pixelSize: CGSize? { picture.map { CGSize(width: $0.width, height: $0.height) } }

    /// The name shown on a chip: the stored name without its time stamp prefix.
    public var displayName: String {
        let name = (path as NSString).lastPathComponent
        guard let dash = name.firstIndex(of: "-"), name[..<dash].hasSuffix("Z"), name[..<dash].count == 19 else { return name }
        return String(name[name.index(after: dash)...])
    }

    public init(kind: Kind, path: String, picture: PictureFacts? = nil) {
        self.kind = kind
        self.path = path
        self.picture = kind == .image ? picture : nil
    }
}

/// A user message split into the words the person wrote and the files the daemon appended to them.
public struct AttachedFiles: Equatable, Sendable {
    private static let prefix = "Attached "
    /// What the transcript shows for the picture block Claude Code adds when it reads an attached image (the daemon's
    /// `IMAGE_MARKER`): it follows the `Attached image:` lines, so it is part of the attachments, not of the words.
    private static let imageMarker = "[image]"

    public let words: String
    public let files: [AttachedFile]

    /// `pictures`: what the machine measured of the pictures the text names (the row's `pictures`), matched by path.
    public init(parsing wrapped: String, pictures: [PictureFacts] = []) {
        let text = Self.withoutPasteWrapper(wrapped)
        var lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var found: [AttachedFile] = []
        var markers = 0
        while let last = lines.last {
            if last.trimmingCharacters(in: .whitespaces) == Self.imageMarker {
                markers += 1
            } else if let file = Self.file(in: last, pictures: pictures) {
                found.append(file)
            } else {
                break
            }
            lines.removeLast()
        }
        if found.isEmpty, markers > 0 {
            // Only markers and no named file: the words end with them; keep the text as it was.
            files = []
            words = text
            return
        }
        files = found.reversed()
        words = found.isEmpty ? text : lines.joined(separator: "\n")
    }

    /// Claude Code wraps a long pasted message in `<pasted_content id="x">` and `</pasted_content id="x">`. A daemon
    /// from 4.15.2 on takes the two tags out itself; rows cached on the phone and older daemons still carry them. The
    /// words inside are the message, so only the tag lines go (they hid the picture and showed as text, 2026-11-26).
    static func withoutPasteWrapper(_ text: String) -> String {
        guard text.contains("<pasted_content") else { return text }
        return text.split(separator: "\n", omittingEmptySubsequences: false)
            .filter { line in
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                return !((trimmed.hasPrefix("<pasted_content") || trimmed.hasPrefix("</pasted_content")) && trimmed.hasSuffix(">"))
            }
            .joined(separator: "\n")
    }

    private static func file(in line: String, pictures: [PictureFacts]) -> AttachedFile? {
        guard line.hasPrefix(prefix), let colon = line.firstIndex(of: ":") else { return nil }
        let label = line[line.index(line.startIndex, offsetBy: prefix.count)..<colon]
        let path = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        guard let kind = AttachedFile.Kind(rawValue: String(label)), path.hasPrefix("/") else { return nil }
        return AttachedFile(kind: kind, path: path, picture: pictures.first { $0.path == path })
    }
}
