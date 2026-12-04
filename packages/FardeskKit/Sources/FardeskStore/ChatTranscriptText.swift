/// The chat as plain text for copy and paste: "Copy" of one message, "Copy Chat" and "Select Chat Text" of the whole loaded
/// chat. One builder for all of them, so what is copied is what is read.
public enum ChatTranscriptText {
    public static let youPrefix = "You: "
    public static let claudePrefix = "Claude: "

    /// The words of one message, without a prefix; nil for a block that is no message (steps, notes).
    public static func message(_ block: FeedBlock) -> String? {
        switch block {
        case .user(_, let text, _, _): text.isEmpty ? nil : text
        case .assistant(_, let text): text
        case .steps, .note: nil
        }
    }

    /// One block as it reads in the whole chat: "You: ...", "Claude: ...", a steps teaser or a note as one line.
    public static func entry(_ block: FeedBlock) -> String {
        switch block {
        case .user(_, let text, let files, _):
            let attached = files.isEmpty ? nil : "Attached: " + files.map(\.displayName).joined(separator: ", ")
            return ([text.isEmpty ? nil : youPrefix + text, attached].compactMap(\.self)).joined(separator: "\n")
        case .assistant(_, let text): return claudePrefix + text
        case .steps(_, let steps): return steps.text
        case .note(_, _, let text): return text
        }
    }

    /// The whole loaded chat, oldest first, one blank line between entries.
    public static func chat(_ blocks: [FeedBlock]) -> String {
        blocks.map(entry).filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}
