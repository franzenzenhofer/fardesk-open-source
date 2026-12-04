import Foundation

/// The details screen of one message (#186, chat feel spec 6.3 rule 5 and 6.4 step 7), decided from its facts and "now".
/// An own message: each step of its way it reached, with its time ("Queued 3m ago", "Sent to the computer 2m ago",
/// "Claude got it 2m ago"), and while it waits or after it failed the reason, the last error, the attempts and whether
/// a retry is queued. A step whose time this app does not have says "not known", never a guess. An answer: its time, the
/// chat's model and the steps before it. The view draws only what this says; the marks are the footer's.
public struct MessageDetails: Equatable, Sendable {
    public struct Row: Equatable, Sendable {
        public let label: String
        public let value: String?
        public let time: Date?
        /// "just now", "3m ago": from the time and the "now" the details were made for.
        public let relative: String?
        /// The footer's mark beside the label; nil: the row has no slot (the rows of an answer).
        public let mark: DeliveryFooter.Mark?
        /// Red, the colour of a failed message.
        public let isFailure: Bool
    }

    public struct Section: Equatable, Sendable {
        public let title: String?
        public let rows: [Row]
    }

    public let title: String
    public let sections: [Section]
    /// A line under the rows that says what is not known and why.
    public let note: String?

    public static let notKnown = "not known"
    public static let ownTitle = "Your message"
    public static let answerTitle = "Answer"
    /// An answer lists at most this many of its steps, the newest; the count says how many there are.
    static let listedSteps = 20
    static let unknownWay = "Typed at the computer, sent from another device or before this app last started: only the time of its row in the chat is known."

    public init(_ facts: MessageDetailsFacts, now: Date) {
        switch facts {
        case .outbox(let own): self = Self.own(own, Rows(now: now, mark: DeliveryFooter.Mark.none))
        case .transcript(let writtenAt, let gotIt, let record, let machine):
            self = Self.transcript(writtenAt: writtenAt, gotIt: gotIt, record: record, machine: machine, Rows(now: now, mark: DeliveryFooter.Mark.none))
        case .answer(let answer): self = Self.answer(answer, Rows(now: now, mark: nil))
        }
    }

    private init(title: String, sections: [Section], note: String? = nil) {
        self.title = title
        self.sections = sections.filter { !$0.rows.isEmpty }
        self.note = note
    }

    /// Builds the rows of one screen: every row of an own message has a slot for the mark, an answer's rows have none.
    struct Rows {
        let now: Date
        let mark: DeliveryFooter.Mark?

        func step(_ label: String, _ time: Date?, _ mark: DeliveryFooter.Mark? = nil) -> Row {
            guard let time else { return words(label, MessageDetails.notKnown, mark) }
            let relative = RelativeTimeFormat.sentence(from: time, to: now)
            return Row(label: label, value: nil, time: time, relative: relative, mark: mark ?? self.mark, isFailure: false)
        }

        func words(_ label: String, _ value: String, _ mark: DeliveryFooter.Mark? = nil) -> Row {
            Row(label: label, value: value, time: nil, relative: nil, mark: mark ?? self.mark, isFailure: false)
        }
    }

    private static func own(_ own: OutboxFacts, _ rows: Rows) -> MessageDetails {
        let footer = DeliveryFooter(.outbox(own.state, sentAt: own.tappedAt))
        let goesOn = own.state == .sent || own.state == .delivered
        // Held for the owner's answer, or not sent on it: the computer had it, and the "Why" says what became of it.
        let reached = goesOn || own.computerTookItAt != nil
        var way = [rows.words("Computer", own.machine), rows.step("Queued", own.tappedAt, .queued)]
        if own.attempts > 0, !reached {
            way.append(footer.mark == .sending ? rows.step("Sending", own.lastAttemptAt, .sending) : rows.step("Last try", own.lastAttemptAt))
        }
        if reached { way.append(rows.step("Sent to the computer", own.computerTookItAt, .computerHasIt)) }
        if footer.isFailed {
            way.append(Row(label: DeliveryFooter.notSent, value: nil, time: nil, relative: nil, mark: .failed, isFailure: true))
        }
        let why = goesOn ? [] : OwnReason(own).rows(rows)
        return MessageDetails(title: ownTitle, sections: [Section(title: nil, rows: way), Section(title: "Why", rows: why)])
    }

    private static func transcript(writtenAt: Date, gotIt: Bool, record: DeliveryRecord?, machine: String, _ rows: Rows) -> MessageDetails {
        let way = [
            rows.words("Computer", machine),
            rows.step("Queued", record?.tappedAt, .queued),
            rows.step("Sent to the computer", record?.computerTookItAt, .computerHasIt),
            gotIt ? rows.step(Outbox.gotItLabel, writtenAt, .claudeGotIt) : rows.step("In the chat", writtenAt),
        ]
        return MessageDetails(title: ownTitle, sections: [Section(title: nil, rows: way)], note: record == nil ? unknownWay : nil)
    }

    private static func answer(_ answer: AnswerFacts, _ rows: Rows) -> MessageDetails {
        let about = [
            rows.step("Answered", answer.writtenAt),
            rows.words("Model of the chat", answer.model ?? notKnown),
            rows.words("Computer", answer.machine),
            rows.words("Steps", answer.steps.isEmpty ? "none" : "\(answer.steps.count)"),
        ]
        let hidden = answer.steps.count - listedSteps
        let earlier = hidden > 0 ? [rows.words("Earlier steps", "\(hidden) more")] : []
        let listed = answer.steps.suffix(listedSteps).map { rows.step($0.text, $0.time) }
        return MessageDetails(title: answerTitle, sections: [Section(title: nil, rows: about), Section(title: "Steps", rows: earlier + listed)])
    }
}
