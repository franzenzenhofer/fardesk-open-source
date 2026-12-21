import FardeskModels
import Foundation

/// How a dialog Claude Code asks is shown: its own title and words, one button per choice it offers. The app only
/// words it; it never decides which choice is right.
public struct DialogPresentation: Equatable, Sendable {
    public struct Button: Equatable, Sendable, Identifiable {
        /// The choice sent back to the daemon.
        public let answer: String
        public let title: String
        public let isFocused: Bool

        public var id: String { answer }
    }

    public static let coldResumeKind = "cold_resume_quota"
    static let unknownKindText = "Claude Code asks something this app cannot show. Tap Fix it, or update the app."

    public let title: String
    public let text: String
    public let buttons: [Button]
    /// False for a dialog kind this app version cannot word.
    public let isKnownKind: Bool
    /// The messages the daemon's own cold question still holds, in order (L-6), each as the preview pattern shows it
    /// (#531): the whole received text, selectable, folded only where the pattern folds and that fold opens. Empty for
    /// every other dialog, and from a daemon that sends no words.
    public let heldPreviews: [QuestionDetails.Preview]

    /// The words of the held messages, in order: what an answer sends.
    public var heldTexts: [String] { heldPreviews.map(\.text) }

    /// A button that really answers the dialog ("Not now" of an unknown kind only closes the card).
    public var hasAnswerControl: Bool { isKnownKind && !buttons.isEmpty }
    /// Every dialog card offers Fix it (owner, 2026-12-15, #443), under its answers when it has some.
    public var offersFixIt: Bool { true }

    public init(_ dialog: DialogActivity, now: Date) {
        isKnownKind = dialog.dialogKind == Self.coldResumeKind
        heldPreviews = (dialog.messages ?? []).compactMap { outcome in
            guard outcome.state == .held, let text = outcome.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
            return QuestionDetails.Preview(text)
        }
        if isKnownKind {
            title = "Resume this conversation?"
            text = Self.coldResumeText(dialog.payload, now: now)
            let focused = dialog.payload["focusedAction"]?.string
            buttons = dialog.choices.map { Button(answer: $0, title: Self.buttonTitle($0), isFocused: $0 == focused) }
        } else {
            title = "Claude Code asks"
            text = Self.unknownKindText
            buttons = dialog.choices.filter { $0 == Self.dismiss }.map { Button(answer: $0, title: Self.buttonTitle($0), isFocused: false) }
        }
    }

    /// "Not now": it closes the card and answers nothing.
    static let dismiss = "dismiss"

    static func buttonTitle(_ choice: String) -> String {
        switch choice {
        case "resume": "Resume"
        case "new_conversation": "Start a new conversation"
        case "compact": "Resume from summary"
        case dismiss: "Not now"
        case "discard": "Don't send"
        default: choice
        }
    }

    /// "This chat was idle for 3 h and holds 426k tokens. Resuming uses about 12% of your
    /// 5-hour usage limit." Each half is left out when the payload does not carry its numbers. When the daemon asks itself
    /// (`askedBy` "fardesk", #237) a message waits: the text says so, or says what failed when it asks again (`problem`).
    static func coldResumeText(_ payload: [String: JSONValue], now: Date) -> String {
        var sentences: [String] = []
        if let since = payload["inactiveSince"]?.number, let tokens = payload["contextTokens"]?.number {
            let idle = UsageLabels.idle(since: Date(timeIntervalSince1970: since / 1_000), now: now)
            sentences.append("This chat was idle for \(idle) and holds \(UsageLabels.tokens(SafeInt.clamped(tokens))) tokens.")
        }
        if let percent = payload["percentOfFiveHourLimit"]?.number {
            sentences.append("Resuming uses about \(SafeInt.clamped(percent.rounded()))% of your 5-hour usage limit.")
        }
        if let problem = payload["problem"]?.string {
            sentences.append(problem)
        } else if payload["askedBy"]?.string == askedByDaemon {
            sentences.append(waitingLine)
        }
        return sentences.joined(separator: " ")
    }

    static let askedByDaemon = "fardesk"
    static let waitingLine = "Your message waits until you choose."
}
