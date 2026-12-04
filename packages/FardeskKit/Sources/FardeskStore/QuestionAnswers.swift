import FardeskModels

/// What a machine lets the card do with a question. Decided by the machine's features, never by its version.
public enum QuestionSupport: Sendable, Equatable {
    /// An older daemon: one question with options is answered by a tap on an option.
    case plain
    /// "question-parts": several questions and multi-select, one button sends all answers.
    case parts
    /// "question-notes": on top of parts, an own answer instead of an option, notes on a choice, "Chat about this".
    case partsAndNotes

    public var offersOwnAnswerAndNotes: Bool { self == .partsAndNotes }
}

/// The choices made on a request that asks several questions, a multi-select one, or (on a machine with
/// "question-notes") any question with options. Pure: the card only shows it.
/// A question with options is answered by picking (one, or several for multi-select); one without is free text.
/// With "question-notes" a question with options also takes one own text ("Other") and a note on the choice.
public struct QuestionAnswers: Equatable, Sendable {
    public static let separator = ", "

    public let parts: [QuestionPart]
    public let support: QuestionSupport
    private var picked: [Set<String>]
    private var typed: [String]
    private var ownChosen: [Bool]
    private var noted: [String]

    public init(parts: [QuestionPart], support: QuestionSupport = .parts) {
        self.parts = parts
        self.support = support
        picked = parts.map { _ in [] }
        typed = parts.map { _ in "" }
        ownChosen = parts.map { _ in false }
        noted = parts.map { _ in "" }
    }

    /// The parts of a question the card must show as one card, or nil when it behaves as before: the machine lacks
    /// "question-parts", the activity has no `questions`, or it is one single-select question on a machine without
    /// "question-notes" (there a tap on an option answers at once).
    public init?(question: QuestionActivity, support: QuestionSupport) {
        guard support != .plain, let parts = question.questions, !parts.isEmpty else { return nil }
        let isOneTapQuestion = parts.count == 1 && !parts[0].multiSelect
        guard !isOneTapQuestion || support.offersOwnAnswerAndNotes else { return nil }
        self.init(parts: parts, support: support)
    }

    /// A question without options is always typed; one with options is typed only after "Other" was chosen.
    public func isFreeText(_ index: Int) -> Bool { parts[index].options.isEmpty }

    public func showsOwnText(_ index: Int) -> Bool { isFreeText(index) || ownChosen[index] }

    public func isOwnChosen(_ index: Int) -> Bool { ownChosen[index] }

    public func isPicked(_ option: String, in index: Int) -> Bool { picked[index].contains(option) }

    public func text(of index: Int) -> String { typed[index] }

    public func note(of index: Int) -> String { noted[index] }

    /// Single-select replaces the pick (a second tap on it clears it) and drops "Other"; multi-select toggles the option.
    public mutating func toggle(_ option: String, in index: Int) {
        if picked[index].contains(option) {
            picked[index].remove(option)
        } else if parts[index].multiSelect {
            picked[index].insert(option)
        } else {
            picked[index] = [option]
            ownChosen[index] = false
        }
    }

    /// "Other": single-select swaps the pick for the own text; multi-select adds the own text to the picked labels.
    public mutating func toggleOwn(in index: Int) {
        guard support.offersOwnAnswerAndNotes, !isFreeText(index) else { return }
        ownChosen[index].toggle()
        if ownChosen[index], !parts[index].multiSelect { picked[index] = [] }
    }

    public mutating func setText(_ text: String, of index: Int) {
        typed[index] = text
    }

    public mutating func setNote(_ text: String, of index: Int) {
        guard support.offersOwnAnswerAndNotes else { return }
        noted[index] = text
    }

    /// One answer per question in order; a multi-select answer is the chosen labels in option order, then the own
    /// text, joined with ", ".
    public var answers: [String] {
        parts.indices.map { index in
            if isFreeText(index) { return Self.trimmed(typed[index]) }
            let labels = parts[index].options.filter { picked[index].contains($0) }
            let own = ownChosen[index] ? Self.trimmed(typed[index]) : ""
            return (labels + (own.isEmpty ? [] : [own])).joined(separator: Self.separator)
        }
    }

    /// One note per question, nil where there is none; nil as a whole when no question has a note.
    public var notes: [String?]? {
        let found = noted.map { Self.trimmed($0) }.map { $0.isEmpty ? nil : $0 }
        return found.contains { $0 != nil } ? found : nil
    }

    /// True once every question has an answer.
    public var isComplete: Bool { answers.allSatisfy { !$0.isEmpty } }

    /// The first answer: what `option` carries next to `answers`.
    public var firstAnswer: String { answers.first ?? "" }

    /// The body to send: `answers` only when the daemon needs them (several questions, multi-select, or notes, which
    /// are matched to the questions by position), so a single plain choice has exactly the shape of the old tap.
    public var request: AnswerRequest {
        let isOneTapShape = parts.count == 1 && !parts[0].multiSelect && notes == nil
        return AnswerRequest(option: firstAnswer, answers: isOneTapShape ? nil : answers, notes: notes)
    }

    private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}
