import Foundation

/// Text for the elapsed-time label while recording.
public enum ElapsedLabel {
    /// "0:07", "12:03", "1:02:09".
    public static func text(seconds: Double) -> String {
        let whole = max(0, Int(seconds.rounded(.down)))
        let hours = whole / 3600
        let minutes = (whole % 3600) / 60
        let rest = whole % 60
        if hours > 0 { return String(format: "%d:%02d:%02d", hours, minutes, rest) }
        return String(format: "%d:%02d", minutes, rest)
    }
}

/// The recording meter (owner, 2026-11-24, Codex direction B): the last 30 levels as wide bars across the full width,
/// newest on the right and deepest green, each a little smoothed so speech peaks show without flicker.
public struct LevelHistory: Equatable, Sendable {
    public static let count = 30
    /// Older bars fade to this share of the colour; the newest is full.
    public static let oldestOpacity = 0.4
    public static let sampleSeconds = 0.04
    public static let minHeight = 3.0
    public static let maxHeight = 22.0
    static let floorDecibels = -55.0
    static let fullDecibels = -12.0
    static let attackSeconds = 0.04
    static let releaseSeconds = 0.12
    static let curve = 0.75

    /// Oldest first, each 0...1.
    public private(set) var levels = Array(repeating: 0.0, count: count)
    private var envelope = 0.0

    public init() {}

    /// A buffer's loudness (root-mean-square, 0...1) as 0...1: -55 dBFS is silence, -12 dBFS is a full bar.
    public static func level(rms: Float) -> Double {
        guard rms > 0 else { return 0 }
        let decibels = 20 * log10(Double(rms))
        return min(1, max(0, (decibels - floorDecibels) / (fullDecibels - floorDecibels)))
    }

    /// One step of 40 ms: the envelope moves towards `level` (fast up, slower down) and enters on the right.
    public mutating func sample(_ level: Double) {
        let seconds = level > envelope ? Self.attackSeconds : Self.releaseSeconds
        envelope += (level - envelope) * (1 - exp(-Self.sampleSeconds / seconds))
        levels.removeFirst()
        levels.append(envelope)
    }

    /// How strong the bar at `index` (0 = oldest) is drawn: the newest is full, older ones lighter.
    public static func opacity(at index: Int) -> Double {
        oldestOpacity + (1 - oldestOpacity) * Double(min(max(index, 0), count - 1)) / Double(count - 1)
    }

    /// The bar height in points for a level.
    public static func height(_ level: Double) -> Double {
        minHeight + (maxHeight - minHeight) * pow(min(1, max(0, level)), curve)
    }
}

/// Size and format decisions for pictures attached in the composer.
public enum ComposerImageSizing {
    public static let maxSide = 2048
    public static let jpegQuality = 0.85

    /// The pixel size to ship: the longest side is at most `maxSide`, never upscaled, aspect kept.
    public static func fittedSize(width: Int, height: Int, maxSide: Int = maxSide) -> (width: Int, height: Int) {
        guard width > 0, height > 0, maxSide > 0 else { return (0, 0) }
        let longest = max(width, height)
        guard longest > maxSide else { return (width, height) }
        let scale = Double(maxSide) / Double(longest)
        return (max(1, Int((Double(width) * scale).rounded())), max(1, Int((Double(height) * scale).rounded())))
    }

    /// Only a PNG source (a screenshot) may stay PNG; everything else becomes JPEG.
    public static func keepsPNG(sourceTypeIdentifier: String?) -> Bool {
        sourceTypeIdentifier == "public.png"
    }

    /// A PNG source is sent as PNG only when that is the smaller file. A phone screenshot is about 3 MB as PNG and a
    /// tenth of that as JPEG; on a weak mobile link the PNG took minutes and several tries to send (owner, 2026-11-26:
    /// "why stuck in sending?!"), and the agent reads the JPEG just as well.
    public static func pngIsSmaller(pngBytes: Int, jpegBytes: Int) -> Bool {
        pngBytes <= jpegBytes
    }

    /// The composer's line for chosen pictures that could not be loaded or decoded (an iCloud original with no
    /// connection, a broken file): never dropped without a word, like the files (#344). Nil when all came.
    public static func unreadableMessage(count: Int) -> String? {
        guard count > 0 else { return nil }
        return count == 1
            ? "1 picture could not be read and was not attached."
            : "\(count) pictures could not be read and were not attached."
    }
}

/// When the composer's send button is live.
public enum ComposerSendRule {
    /// One rule for the Send button, Return and Stop and send (#413): something to send (text, a picture, a file or a
    /// usable voice recording) and the draft's files all back (`ready`, #414).
    public static func canSend(text: String, attachmentCount: Int, hasAudio: Bool = false, ready: Bool = true) -> Bool {
        let hasContent = attachmentCount > 0 || hasAudio || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return ready && hasContent
    }

    /// The field after a sent message: the keyboard can put the sent text back when Send is tapped during an open
    /// autocorrect suggestion (the field is cleared, then the suggestion is committed with the old text). What it puts
    /// back is not always the whole sent text (`isSentTextBack`); all of it goes, anything typed since stays.
    public static func fieldAfterSend(current: String, sent: String) -> String {
        isSentTextBack(current: current, sent: sent) ? "" : current
    }

    /// How long after a send the field still watches for the keyboard bringing the sent text back: the keyboard commits
    /// its suggestion whenever it likes, also after the send finished (seen on the owner's phone, 2026-11-24).
    public static let returnWindow: TimeInterval = 3

    /// True when the field holds the sent text again, or what the keyboard makes of it when it commits its open
    /// suggestion: the sent text cut short (without its last words, seen on the owner's phone 2026-11-29), or the sent
    /// text with its last word changed (the suggestion applied). Spaces and line breaks at the ends are ignored: the
    /// commit can add one. A one-word message counts only exactly or cut short: another single word right after it,
    /// tapped from the suggestions, is new typing.
    public static func isSentTextBack(current: String, sent: String) -> Bool {
        let field = current.trimmingCharacters(in: .whitespacesAndNewlines)
        let message = sent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !field.isEmpty, !message.isEmpty else { return false }
        return message.hasPrefix(field) || isLastWordChanged(field, of: message)
    }

    /// The same words in the same order, only the last one different, in a message of at least two words.
    private static func isLastWordChanged(_ field: String, of message: String) -> Bool {
        let fieldWords = field.split(whereSeparator: \.isWhitespace)
        let messageWords = message.split(whereSeparator: \.isWhitespace)
        return messageWords.count > 1 && fieldWords.count == messageWords.count
            && fieldWords.dropLast() == messageWords.dropLast()
    }

    /// The field after a send that failed: the failed text goes back into an empty field; next to text typed since, both
    /// stay, the failed text first (#328). Nothing the owner typed is overwritten.
    public static func textAfterFailedSend(current: String, failed: String) -> String {
        let typed = current.trimmingCharacters(in: .whitespacesAndNewlines)
        let lost = failed.trimmingCharacters(in: .whitespacesAndNewlines)
        if typed.isEmpty { return failed }
        if lost.isEmpty { return current }
        return failed + "\n" + current
    }
}

/// What the composer remembers of its last send, to tell the keyboard putting the sent text back from new typing.
/// The keyboard puts it back in one edit into the emptied field (from empty to more than one character); typing comes
/// one character at a time and is never taken for it, also when it is the start of the sent text (#328). The watch is
/// open while the send is on its way and for `ComposerSendRule.returnWindow` after the tap and after the send ended.
public struct SentTextEcho: Equatable, Sendable {
    private var text: String?
    private var since: Date?
    private var sending = false

    public init() {}

    /// Send was tapped with `text` in the field.
    public mutating func sent(_ text: String, at now: Date) {
        self.text = text
        since = now
        sending = true
    }

    /// The send was accepted: the keyboard may still commit its suggestion, the window starts again.
    public mutating func delivered(at now: Date) {
        sending = false
        since = now
    }

    /// The send failed and its text goes back into the field: that is no echo to remove.
    public mutating func failed() {
        text = nil
        since = nil
        sending = false
    }

    /// The field after its text changed from `old` to `new`: emptied only when the keyboard put the sent text (or what
    /// it makes of it, `ComposerSendRule.isSentTextBack`) back in one jump while the watch is open.
    public func field(old: String, new: String, now: Date) -> String {
        guard let text, let since, sending || now.timeIntervalSince(since) <= ComposerSendRule.returnWindow else {
            return new
        }
        let isJump = old.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && new.trimmingCharacters(in: .whitespacesAndNewlines).count > 1
        return isJump && ComposerSendRule.isSentTextBack(current: new, sent: text) ? "" : new
    }
}
