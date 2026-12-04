import FardeskModels
import Foundation

/// What this app kept of an own message's way once its transcript row proved that Claude got it (#186). Kept in memory
/// only, like the outbox: after the app starts again the row has no record and its earlier steps are not known.
public struct DeliveryRecord: Equatable, Sendable {
    /// The outbox message the row was.
    public let messageID: UUID
    public let machineID: UUID
    /// The tap on Send, on this device's clock.
    public let tappedAt: Date
    /// When this app learnt that the computer took it; nil when that answer never arrived (the row came first).
    public let computerTookItAt: Date?
    public let attempts: Int
    /// The time of the transcript row, on the computer's clock: when Claude got it.
    public let rowTime: Date

    init(_ message: PendingMessage, rowTime: Date) {
        messageID = message.id
        machineID = message.ref.machineID
        tappedAt = message.createdAt
        computerTookItAt = message.computerTookItAt
        attempts = message.attempts
        self.rowTime = rowTime
    }
}

/// Which message a details screen is about: the feed row's own words, no storage read (a row may not read while it draws).
public enum MessageDetailsSubject: Hashable, Identifiable, Sendable {
    /// A message of this app's outbox, before the transcript has it.
    case pending(UUID)
    /// A user row of the transcript, with its time.
    case own(rowID: String, writtenAt: Date)
    case answer(rowID: String)

    public var id: String {
        switch self {
        case .pending(let id): "pending-\(id.uuidString)"
        case .own(let rowID, _): "own-\(rowID)"
        case .answer(let rowID): "answer-\(rowID)"
        }
    }
}

extension FeedItem {
    /// What "Info" on this row opens; nil for a row that is not a message.
    public var detailsSubject: MessageDetailsSubject? {
        switch (content, block) {
        case (.pending(let message), _): .pending(message.id)
        case (_, .user(let id, _, _, let sentAt)?): .own(rowID: id, writtenAt: sentAt)
        case (_, .assistant(let id, _)?): .answer(rowID: id)
        default: nil
        }
    }
}

/// Everything a details screen is decided from (`MessageDetails`).
public enum MessageDetailsFacts: Equatable, Sendable {
    /// A message of this app's outbox.
    case outbox(OutboxFacts)
    /// A user row of the transcript; `record`: what this app kept of its way, nil when it was not sent from here since
    /// the app started.
    case transcript(writtenAt: Date, gotIt: Bool, record: DeliveryRecord?, machine: String)
    case answer(AnswerFacts)
}

/// An outbox message as its details screen needs it.
public struct OutboxFacts: Equatable, Sendable {
    public let state: PendingMessage.State
    public let tappedAt: Date
    public let lastAttemptAt: Date?
    public let computerTookItAt: Date?
    public let attempts: Int
    public let lastFailure: SendFailure?
    public let machine: String

    public init(_ message: PendingMessage, machine: String) {
        state = message.state
        tappedAt = message.createdAt
        lastAttemptAt = message.lastAttemptAt
        computerTookItAt = message.computerTookItAt
        attempts = message.attempts
        lastFailure = message.lastFailure
        self.machine = machine
    }
}

/// An answer as its details screen needs it: only what the app already receives.
public struct AnswerFacts: Equatable, Sendable {
    /// One step of the work before the answer, in the words of the feed.
    public struct Step: Equatable, Sendable {
        public let text: String
        public let time: Date
    }

    /// The time of the answer's row; nil when the row is not in the loaded feed.
    public let writtenAt: Date?
    /// The chat's model as the computer lists it now: the app gets no model per answer.
    public let model: String?
    public let machine: String
    /// The steps between the message before it and the answer, oldest first.
    public let steps: [Step]

    public init(writtenAt: Date?, model: String?, machine: String, steps: [Step]) {
        self.writtenAt = writtenAt
        self.model = model
        self.machine = machine
        self.steps = steps
    }

    /// The answer `rowID` of `activities`, with the tool and file rows right before it (back to the message or answer
    /// before it; notes in between are passed over).
    public init(answer rowID: String, in activities: [Activity], model: String?, machine: String) {
        guard let index = activities.firstIndex(where: { $0.id == rowID }) else {
            self.init(writtenAt: nil, model: model, machine: machine, steps: [])
            return
        }
        let before = activities[..<index].reversed()
        let turn = before.prefix { !$0.isMessage }
        self.init(writtenAt: activities[index].timestamp, model: model, machine: machine, steps: turn.compactMap(Step.init).reversed())
    }
}

extension AnswerFacts.Step {
    /// A tool or file row of the feed as one step; nil for every other row.
    init?(_ activity: Activity) {
        switch activity {
        case .tool(let tool): self.init(text: FeedToolRow(tool: tool).line, time: tool.ts)
        case .files(let files): self.init(text: FeedToolRow(files: files).line, time: files.ts)
        default: return nil
        }
    }
}

private extension Activity {
    /// A message of the owner or an answer: where the steps of an answer begin.
    var isMessage: Bool {
        switch self {
        case .user, .assistant: true
        default: false
        }
    }
}
