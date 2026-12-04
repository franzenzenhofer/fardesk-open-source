import FardeskModels

/// What the card shows for one question of Claude Code: the header, the question, and per option its description and
/// preview. Pure: the three cards (pending, several questions, handed off) share it, so the owner reads the same thing
/// the terminal shows (for example the whole email behind "Send this email now?").
/// Without `optionDetails` (an older daemon) it is the question and its options, exactly as before.
public struct QuestionDetails: Equatable, Sendable {
    /// One option: its label, and what Claude Code shows with it.
    public struct Option: Equatable, Sendable, Identifiable {
        public let label: String
        public let description: String?
        /// The option's own preview, shown under it. Nil when the preview is shown once above all options (`sharedPreview`).
        public let preview: Preview?
        public var id: String { label }
    }

    /// A preview as lines, so the collapsed form is exact.
    public struct Preview: Equatable, Sendable {
        public static let collapsedLineCount = 8
        /// Above this many lines the box is capped in height and scrolls inside, so the buttons stay reachable.
        public static let scrollingLineCount = 16

        public enum Expansion: Sendable { case collapsed, full }

        public let text: String
        public let lines: [String]

        /// Also the words of a dialog read from the terminal's screen (#255): the same box shows them.
        public init(_ text: String) {
            self.text = text
            lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        }

        public var isCollapsible: Bool { lines.count > Self.collapsedLineCount }
        public var needsScrolling: Bool { lines.count > Self.scrollingLineCount }

        /// The text to show; the collapsed form is the first lines only, `hiddenLineCount` says what "Show all" reveals.
        public func shown(_ expansion: Expansion) -> String {
            guard expansion == .collapsed, isCollapsible else { return text }
            return lines.prefix(Self.collapsedLineCount).joined(separator: "\n")
        }

        public func hiddenLineCount(_ expansion: Expansion) -> Int {
            expansion == .collapsed && isCollapsible ? lines.count - Self.collapsedLineCount : 0
        }
    }

    public let header: String?
    public let text: String
    public let options: [Option]
    /// The preview of the only option that has one: shown once, in full, above the option buttons.
    public let sharedPreview: Preview?

    /// True when anything beyond the question and its option labels is shown.
    public var hasDetails: Bool {
        header != nil || sharedPreview != nil || options.contains { $0.description != nil || $0.preview != nil }
    }

    public init(part: QuestionPart) {
        header = Self.clean(part.header)
        text = part.text
        let details = Self.details(of: part)
        let previews = details.map { Self.clean($0?.preview).map(Preview.init) }
        let present = previews.compactMap { $0 }
        let shareOne = present.count == 1
        sharedPreview = shareOne ? present.first : nil
        options = part.options.enumerated().map { index, label in
            Option(
                label: label,
                description: Self.clean(details[index]?.description),
                preview: shareOne ? nil : previews[index]
            )
        }
    }

    /// The details of a question activity: its first question, or, from a daemon without `questions`, the plain
    /// text and options (then `hasDetails` is false).
    public init(question: QuestionActivity) {
        self.init(part: question.questions?.first ?? QuestionPart(text: question.text, options: question.options, multiSelect: false))
    }

    /// Per option in the order of `options`, matched by label; nil where the daemon sent nothing.
    private static func details(of part: QuestionPart) -> [OptionDetail?] {
        let given = part.optionDetails ?? []
        return part.options.map { label in given.first { $0.label == label } }
    }

    private static func clean(_ text: String?) -> String? {
        guard let text, !text.allSatisfy(\.isWhitespace) else { return nil }
        return text
    }
}
