import FardeskModels
import Foundation

/// A message the user sent: it shows in the feed the moment it is tapped and its state updates in place.
public struct PendingMessage: Identifiable, Sendable {
    public enum Kind: String, Codable, Sendable, Equatable {
        /// A reply to the session.
        case reply
        /// The first message to the coordinator (starts its session).
        case coordinator
    }

    public enum State: Equatable, Sendable {
        /// Accepted by the app, not on its way yet (or waiting for the machine to come back).
        case queued(waitingFor: String?)
        case sending
        /// The computer took it; Claude is busy, so it waits for the current turn (one grey check).
        case sent
        /// The computer put it into the Claude session; it still shows one grey check (no mark in between). "Claude got
        /// it" (two blue checks) comes from the transcript row.
        case delivered
        /// The computer has it and holds it until the owner answers its question in the chat (the chat was idle long,
        /// sending would read it all again, #239). Answered another way than "Don't send", it goes out (`sent`).
        case held
        /// The computer is away and the hub keeps the message until it is back (feature `hub-message-queue`, #261): the
        /// hub's name. The hub's list of kept messages says when the computer took it or refused it.
        case keptOnHub(String)
        case failed(String)
    }

    public let id: UUID
    public internal(set) var ref: SessionRef
    public let message: OutgoingMessage
    public internal(set) var kind: Kind
    public let createdAt: Date
    /// The user rows the feed already had when the message was written: none of them can be this message arriving.
    public let knownRows: Set<String>
    /// Made once when the message is queued and sent with every attempt including resends, so the machine can
    /// recognise a repeat whose first answer was lost on the way back and not give it to Claude twice. A new one only
    /// when the owner sends again a message the computer did not send on the owner's answer (`notSentOnAnswer`).
    public internal(set) var clientMessageId: String
    public internal(set) var state: State
    /// The computer held it for the owner's answer and the answer was not to send it (#239): it failed with the computer's
    /// reason, and a tap sends it as a new message.
    public internal(set) var notSentOnAnswer = false
    /// The coordinator already took the text of this first message as its prompt (it started the session this message
    /// now belongs to): the ask is never repeated, only the files that came with it are left to send.
    public internal(set) var coordinatorAsked = false
    /// How many times the outbox started to send it (1 for the first try): the rule of `SendFailure` reads it.
    public internal(set) var attempts = 0
    /// When the last attempt started, on this device's clock; nil before the first.
    public internal(set) var lastAttemptAt: Date?
    /// When this app learnt that the computer took it (its answer to the send arrived); nil before that.
    public internal(set) var computerTookItAt: Date?
    /// When this app last asked the computer what became of this message at one check (feature `queued-watch`).
    public internal(set) var watchAskedAt: Date?
    /// The computer answered with a state when asked: it watches the message itself, so only the ceiling of `SentWatchdog`
    /// applies and no guess by time.
    public internal(set) var computerWatches = false
    /// How the last attempt that did not get through ended; nil when none failed.
    public internal(set) var lastFailure: SendFailure?
    /// The computer's failure behind "Not sent", for its Report; nil in every other state.
    public internal(set) var failure: FailureContext?
    /// The running attempt uploads pictures or files before the text (set when it starts, ended by `textGoes`): until
    /// then the text has not left this device (#327).
    var attemptUploadsFiles = false
    /// It came back from disk without its pictures and files: whoever sends it again has to add them.
    var filesMissing = false
    /// Restored at one check and not looked at since the restart: not judged by time before its chat was read (#477).
    var awaitsLook = false
    /// Read back from disk with a message of a chat that was still being created; applied once (`restoreNewChats`).
    var start: NewChatStart?

    /// The wait of a message typed into a stopped chat: the chat resumes first, the message goes out after it.
    public static let resumingChat = "Resuming the chat"
    /// The wait of a message typed while a `/clear` of its chat runs (#246): it goes to the new conversation after it.
    public static let clearingChat = "Clearing the chat"

    /// The wait of a message behind an earlier one of the same chat that is still on its way.
    public static let afterEarlier = "the message above"
    /// The wait after a send that did not get through although the machine answers: the link is the problem.
    public static let slowLink = "a better connection"
    /// The wait after the computer or the hub answered with a passing trouble (a 5xx): the outbox tries again.
    public static let tryingAgain = "another try"

    /// The wait of a message its chat refused while it was not ready (at a dialog of its terminal, or just started):
    /// "Queued - waiting for the chat to be ready".
    public static let chatNotReady = "the chat to be ready"

    /// The wait of a message in a new chat whose start runs on its computer: "Starting on Studio" (owner, 2026-12-01:
    /// the first message sat with a ring and no word while the computer started the chat).
    public static func startingChat(on machine: String) -> String { "\(startingPrefix)\(machine)" }
    private static let startingPrefix = "Starting on "

    /// The wait is the start of its new chat (`startingChat(on:)`).
    public static func isStartingChat(_ reason: String) -> Bool { reason.hasPrefix(startingPrefix) }

    public var text: String { message.textToSend }

    /// True while the chat this message was typed into is being resumed, cleared or started: no flush may send it
    /// before that ends.
    var waitsForChat: Bool {
        guard case .queued(let reason?) = state else { return false }
        return reason == Self.resumingChat || reason == Self.clearingChat || Self.isStartingChat(reason)
    }

    /// What the next attempt uploads: the whole message, or after the coordinator's ask only its files.
    var messageToUpload: OutgoingMessage { coordinatorAsked ? message.attachmentsOnly : message }

    /// "Queued", "Sending...", "Sent", "Not sent: <reason>".
    public var statusLabel: String {
        switch state {
        case .queued(Self.resumingChat?): "\(Self.resumingChat)..."
        case .queued(Self.clearingChat?): "\(Self.clearingChat)..."
        case .queued(Self.afterEarlier?): "Queued - goes after the message above"
        case .queued(Self.slowLink?): "Queued - slow connection, trying again"
        case .queued(Self.tryingAgain?): "Queued - the computer had trouble, trying again"
        case .queued(let reason?) where Self.isStartingChat(reason): "\(reason)..."
        case .queued(let machine?): "Queued - waiting for \(machine)"
        case .queued(nil): "Queued"
        case .sending: "Sending..."
        case .sent: "Sent"
        case .delivered: "Delivered"
        case .held: DeliveryFooter.waitWords(AppModel.waitingForAnswer)
        case .keptOnHub(let hub): DeliveryFooter.keptWords(hub)
        case .failed(let reason): "Not sent: \(reason)"
        }
    }

    public var symbolName: String {
        switch state {
        case .queued, .held, .keptOnHub: "clock"
        case .sending: "arrow.up.circle"
        case .sent, .delivered: "checkmark"
        case .failed: "exclamationmark.triangle.fill"
        }
    }

    public var canRetry: Bool {
        if case .failed = state { true } else { false }
    }

    /// Waiting to be sent: not tried yet, or held (for the machine, or for an answer).
    public var isQueued: Bool {
        if case .queued = state { true } else { false }
    }

    public var isInFlight: Bool { state == .sending }

    /// Queued because the machine did not answer (its name is the wait), as opposed to held for an answer (`holdLabel`).
    func isWaitingForMachine(except holdLabel: String) -> Bool {
        guard case .queued(let waiting?) = state else { return false }
        return waiting != holdLabel
    }

    /// The daemon took it, or may have taken it (the call is running): only then can a transcript row be this message.
    /// A queued or failed message never left this device, so a nearby row with the same words is somebody else's.
    var wasHandedToDaemon: Bool {
        switch state {
        case .sending, .sent, .delivered, .held, .keptOnHub: true
        case .queued, .failed: false
        }
    }

    /// A transcript row can be this message arriving: it was handed over, and its text is on the way. While the attempt
    /// still uploads its files the text has not left, so a row with the same words is somebody else's (#327); removed
    /// then, a failed upload would have nothing left to retry.
    var canBeTranscriptRow: Bool {
        wasHandedToDaemon && !(state == .sending && attemptUploadsFiles)
    }
}

extension PendingMessage: Equatable {
    /// The words and files of a message never change after it was written (a move or a resend keeps them), so they are
    /// compared by the text alone: the bytes of a picture are never compared.
    public static func == (lhs: PendingMessage, rhs: PendingMessage) -> Bool {
        lhs.id == rhs.id && lhs.ref == rhs.ref && lhs.kind == rhs.kind && lhs.state == rhs.state
            && lhs.coordinatorAsked == rhs.coordinatorAsked && lhs.createdAt == rhs.createdAt && lhs.text == rhs.text
    }
}

/// Messages on their way and the feed rows that proved a message arrived ("Claude got it").
public struct Outbox: Sendable {
    /// How far before the tap a transcript row may be stamped (clocks of two machines differ).
    public static let clockSkew: TimeInterval = 30
    public static let gotItLabel = "Claude got it"
    /// A text shorter than this is too common ("ok", "yes") to be found inside a row: it must equal the row.
    public static let shortTextLength = 10

    public internal(set) var messages: [PendingMessage] = []
    private var delivered: Set<String> = []
    /// What this app kept of each message's way once its row proved it arrived, by the row's id (the details screen).
    private var records: [String: DeliveryRecord] = [:]

    public init() {}

    /// The transcript rows that proved a message arrived ("Claude got it").
    public var deliveredRows: Set<String> {
        FeedDrawGuard.reading("the outbox")
        return delivered
    }

    public func pending(for ref: SessionRef) -> [PendingMessage] {
        FeedDrawGuard.reading("the outbox")
        return messages.filter { $0.ref == ref }
    }

    public func message(_ id: UUID) -> PendingMessage? {
        FeedDrawGuard.reading("the outbox")
        return messages.first { $0.id == id }
    }

    public func queued(on machineID: UUID) -> [PendingMessage] {
        messages.filter { message in
            if case .queued = message.state { message.ref.machineID == machineID } else { false }
        }
    }

    @discardableResult
    public mutating func add(
        _ message: OutgoingMessage, to ref: SessionRef, kind: PendingMessage.Kind, at date: Date, knownRows: Set<String> = []
    ) -> UUID {
        let pending = PendingMessage(
            id: UUID(), ref: ref, message: message, kind: kind, createdAt: date, knownRows: knownRows,
            clientMessageId: UUID().uuidString, state: .queued(waitingFor: nil)
        )
        messages.append(pending)
        return pending.id
    }

    /// Sets the state; the first time it says the computer has the message, `date` is kept as the moment this app saw it.
    /// `failure`: the computer's failure behind "Not sent" (its Report); any other state drops it.
    public mutating func set(_ id: UUID, _ state: PendingMessage.State, failure: FailureContext? = nil, at date: Date = Date()) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].failure = failure
        messages[index].state = state
        if state == .sent || state == .delivered || state == .held, messages[index].computerTookItAt == nil {
            messages[index].computerTookItAt = date
        }
    }

    /// The message goes out now: it is sending, and this is attempt number (the result) of it.
    mutating func startAttempt(_ id: UUID, at date: Date = Date()) -> Int {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return 0 }
        messages[index].state = .sending
        messages[index].attempts += 1
        messages[index].lastAttemptAt = date
        messages[index].attemptUploadsFiles = !messages[index].messageToUpload.attachments.isEmpty
        return messages[index].attempts
    }

    /// The attempt's files are up and its text goes now: from here on a transcript row can be this message (#327).
    mutating func textGoes(_ id: UUID) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].attemptUploadsFiles = false
    }

    /// An attempt ended without the computer taking the message: kept for its details screen.
    mutating func noteFailure(_ id: UUID, _ failure: SendFailure) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].lastFailure = failure
    }

    /// What this app kept of the way of the message that became this transcript row; nil when it was not sent from here
    /// since the app started.
    public func record(rowID: String) -> DeliveryRecord? { records[rowID] }

    /// The transcript row a message of this outbox became, once it arrived.
    public func rowID(ofMessage id: UUID) -> String? {
        records.first { $0.value.messageID == id }?.key
    }

    /// The restored new chats are the model's now.
    mutating func clearStarts() {
        for index in messages.indices where messages[index].start != nil { messages[index].start = nil }
    }

    public mutating func remove(_ id: UUID) {
        messages.removeAll { $0.id == id }
    }

    /// Forget-machine: the messages meant for that machine go, the ones of other machines stay.
    public mutating func removeAll(on machineID: UUID) {
        messages.removeAll { $0.ref.machineID == machineID }
    }

    /// The messages that waited for their machine to answer again (not the ones held for an answer), oldest first.
    func waitingForMachine(on machineID: UUID, holdLabel: String) -> [PendingMessage] {
        messages.filter { $0.ref.machineID == machineID && $0.isWaitingForMachine(except: holdLabel) }
    }

    /// True when an earlier message of the same chat still waits for its machine: this one must not overtake it.
    /// A message held for an answer is not "waiting for the machine"; the answer hold releases them in order itself.
    func isBehindWaitingMessage(_ id: UUID, holdLabel: String) -> Bool {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return false }
        return messages[..<index].contains { $0.ref == messages[index].ref && $0.isWaitingForMachine(except: holdLabel) }
    }

    /// Moves a message to the session it turned out to belong to (the coordinator's first message, a held message the
    /// computer sent into a new conversation).
    public mutating func move(_ id: UUID, to ref: SessionRef) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        // Changed in place, so no field of the message can be left behind (its failure context once was).
        messages[index].ref = ref
        messages[index].kind = .reply
    }

    /// The coordinator took the first message as its prompt: the message belongs to the session that started, and a
    /// retry sends only what is left of it (its files), never the prompt again.
    mutating func markAsked(_ id: UUID, session: SessionRef) {
        move(id, to: session)
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].coordinatorAsked = true
    }

    /// A user row in the transcript that repeats a message in flight is that message arriving:
    /// the message leaves the outbox (so it is not shown twice) and the row is marked "Claude got it".
    /// Only the rows that are not older than the message (minus the clock skew) can be it, so the scan starts from the
    /// newest row and a long chat costs no more than a short one. The result: the chats that messages of `ref` moved to,
    /// because the computer sent them there (a held message after "New conversation", #246).
    @discardableResult
    public mutating func reconcile(_ ref: SessionRef, rows: [Activity]) -> Set<SessionRef> {
        let moved = applyHeldOutcomes(ref, rows: rows)
        for pending in pending(for: ref) where pending.canBeTranscriptRow {
            let wanted = pending.text.trimmingCharacters(in: .whitespacesAndNewlines)
            let earliest = pending.createdAt.addingTimeInterval(-Self.clockSkew)
            let match = rows[Self.startIndex(of: rows, notBefore: earliest)...].first { row in
                guard case .user(let user) = row, !delivered.contains(user.id), !pending.knownRows.contains(user.id) else { return false }
                return user.ts >= earliest && Self.rowText(user.text, isMessage: wanted)
            }
            guard case .user(let user)? = match else { continue }
            delivered.insert(user.id)
            records[user.id] = DeliveryRecord(pending, rowTime: user.ts)
            remove(pending.id)
        }
        return moved
    }

    /// contains, not hasPrefix: messages sent while Claude is busy are queued, and Claude Code joins the queued ones into
    /// one user turn ("<earlier words>See attached."), so ours may sit anywhere in it. A very short text is the exception:
    /// found inside a longer row it is nearly always somebody else's words, so it must equal the row (the row carries no
    /// client message id to tell better). Line breaks do not count (#266): Claude Code cut a long typed message into a
    /// paste chunk and typed keys inside a word, and a daemon before 4.43.2 showed the row with the wrapper's breaks in it.
    /// The equality leaves out the `Attached ...` lines the row of a message with files ends with (#327).
    private static func rowText(_ row: String, isMessage wanted: String) -> Bool {
        guard wanted.count < shortTextLength else { return withoutLineBreaks(row).contains(withoutLineBreaks(wanted)) }
        return AttachedFiles(parsing: row).words.trimmingCharacters(in: .whitespacesAndNewlines) == wanted
    }

    private static func withoutLineBreaks(_ text: String) -> String {
        String(text.unicodeScalars.filter { !CharacterSet.newlines.contains($0) })
    }

    /// The ids of the user rows that are not older than `time`: the only ones that could be a message written at that
    /// moment arriving (the rows are in time order).
    static func userRowIDs(in rows: [Activity], newerThan time: Date) -> Set<String> {
        Set(rows[startIndex(of: rows, notBefore: time)...].compactMap { row -> String? in
            if case .user(let user) = row { user.id } else { nil }
        })
    }

    /// Where the rows that are not older than  begin, found from the newest row backwards.
    static func startIndex(of rows: [Activity], notBefore time: Date) -> Int {
        var start = rows.endIndex
        while start > rows.startIndex, rows[start - 1].timestamp >= time { start -= 1 }
        return start
    }

    public func isDelivered(rowID: String) -> Bool { deliveredRows.contains(rowID) }
}
