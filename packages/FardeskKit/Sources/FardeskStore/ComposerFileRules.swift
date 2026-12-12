import Foundation

/// What a message accepts as an attachment, in the app's composer and in the CLI (`fardesk reply --attach`): any file
/// of 1 byte up to 20 MB, sent with its own media type, at most ten pictures and files per message.
public enum ComposerFileRules {
    /// Same limit as the daemon (`MAX_ATTACHMENT_BYTES` in daemon/fardeskd/src/attachments/store.ts; a test compares them).
    public static let maxBytes = 20_000_000
    public static let fallbackMediaType = "application/octet-stream"
    /// Files and pictures together that one message may carry.
    public static let maxAttachments = 10

    /// The size policy: the daemon refuses an empty upload and one over `maxBytes`, and with it the whole message.
    public static func check(byteCount: Int) -> AttachmentSize {
        if byteCount <= 0 { return .empty }
        return byteCount > maxBytes ? .tooLarge : .ok
    }

    public static func fits(byteCount: Int) -> Bool { check(byteCount: byteCount) == .ok }

    /// The line that says why a file is refused, naming it; nil when it may go.
    public static func rejection(name: String, byteCount: Int) -> String? {
        switch check(byteCount: byteCount) {
        case .ok: nil
        case .empty: "\(name) is empty."
        case .tooLarge: tooLargeMessage(name: name, byteCount: byteCount)
        }
    }

    /// The media type to upload with: the system's preferred type for the file, else a generic binary type.
    public static func mediaType(preferred: String?) -> String {
        guard let preferred, !preferred.trimmingCharacters(in: .whitespaces).isEmpty else { return fallbackMediaType }
        return preferred
    }

    /// The inline error for a file that is too large, e.g. "Report.pdf is 25.3 MB; the limit is 20 MB."
    public static func tooLargeMessage(name: String, byteCount: Int) -> String {
        let megabytes = Double(byteCount) / 1_000_000
        return "\(name) is \(String(format: "%.1f", megabytes)) MB; the limit is \(maxBytes / 1_000_000) MB."
    }

    /// For a read cut off at the limit, when the real size is not known: "Report.pdf is over the limit of 20 MB."
    public static func overLimitMessage(name: String) -> String {
        "\(name) is over the limit of \(maxBytes / 1_000_000) MB."
    }

    public static func remainingSlots(images: Int, files: Int) -> Int { max(0, maxAttachments - images - files) }

    /// The ten-item budget, decided when content is put into the composer (not when its import started): of `incoming`,
    /// what fits next to `heldCount` items already there, in order, and how many did not fit.
    public static func admit<Item>(_ incoming: [Item], heldCount: Int) -> (accepted: [Item], dropped: Int) {
        let room = max(0, maxAttachments - heldCount)
        return (Array(incoming.prefix(room)), max(0, incoming.count - room))
    }

    /// The composer's line for items the budget turned away, never dropped without a word; nil when all came.
    /// "2 files were not added: at most 10 pictures and files per message."
    public static func droppedMessage(count: Int, noun: String) -> String? {
        guard count > 0 else { return nil }
        let what = count == 1 ? "1 \(noun) was" : "\(count) \(noun)s were"
        return "\(what) not added: at most \(maxAttachments) pictures and files per message."
    }

    /// After a failed send whose items came back first (`ComposerAttachments.restoreFailed`): the newer ones that no
    /// longer fit are still in Photos or Files. Nil when all stayed.
    public static func notKeptMessage(count: Int) -> String? {
        guard count > 0 else { return nil }
        let what = count == 1 ? "1 newer picture or file was" : "\(count) newer pictures and files were"
        return "\(what) not kept: the failed message came back first, at most \(maxAttachments) fit. Add again from Photos or Files."
    }
}

/// Whether an attachment's byte count may be sent (`ComposerFileRules.check`).
public enum AttachmentSize: Equatable, Sendable {
    case ok
    case empty
    case tooLarge
}
