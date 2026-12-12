import Foundation

/// The footer under the user's own message: the time it was sent, then one slot of fixed width for the mark, so the
/// footer never moves when the state changes. The marks follow one order and each step adds weight (owner, 2026-11-26:
/// "we still have blue checkmarks, so use our colour scheme"): a grey dotted ring, still while the message waits (on this
/// device, or on the computer for the owner's answer to its question, #239) and
/// turning while it goes out; one grey check when the computer has it (Claude reads it at its next step); two blue checks
/// when Claude got it (it is a row of the chat). There is no mark in between. Red is only for a failed message.
/// Colours: docs/design/COLOUR-CODING.md. This type decides; the views only draw what it says.
public struct DeliveryFooter: Equatable, Sendable {
    /// What stands in the slot.
    public enum Mark: Equatable, Sendable {
        /// Nothing is known about this row's way (typed at the computer, or sent before the app last started): the slot
        /// stays, empty.
        case none
        /// Grey dotted ring, still: waits for the computer or for a message above it.
        case queued
        /// Grey dotted ring, one turn a second: on its way.
        case sending
        /// One grey check: the computer has it.
        case computerHasIt
        /// Grey dotted ring, still, and "Waiting for your answer": the computer has it and holds it until the owner
        /// answers its question in the chat (#239). A wait, not a failure; nothing to discard on this device.
        case held
        /// Grey dotted ring, still, and "Kept on <hub>": the computer is away and the hub keeps the message until it is
        /// back (#261). Safe, and nothing to do on this device.
        case kept
        /// Two blue checks: Claude got it.
        case claudeGotIt
        /// Not sent, and it will not go by itself: the slot stays empty, red "Not sent" stands where the time was and a red
        /// "!" beside the bubble; a tap on the bubble tries again, Discard is in its long-press menu.
        case failed

        /// The mark in words for VoiceOver; the glyph has no words of its own.
        public var accessibilityLabel: String {
            switch self {
            case .none: ""
            case .queued: "Queued"
            case .sending: "Sending"
            case .computerHasIt: "Sent"
            case .held: DeliveryFooter.waitWords(AppModel.waitingForAnswer)
            case .kept: "Kept on the hub"
            case .claudeGotIt: Outbox.gotItLabel
            case .failed: "Not sent"
            }
        }
    }

    /// What stands before the slot: the time, or words that replace it while the message waits or failed.
    public enum Caption: Equatable, Sendable {
        case time(Date)
        case words(String)
    }

    /// What the footer is decided from.
    public enum Facts: Equatable, Sendable {
        /// A message of this app's outbox, shown before the transcript has it; `sentAt` is when it was tapped.
        case outbox(PendingMessage.State, sentAt: Date)
        /// A user row of the transcript; `gotIt`: this app sent it and the row proves that Claude has it.
        case transcript(sentAt: Date, gotIt: Bool)
    }

    public let mark: Mark
    public let caption: Caption

    /// The ring turns only while the message goes out; a waiting ring stands still.
    public var turns: Bool { mark == .sending }

    /// Failed for good: red words instead of the time, the red "!" beside the bubble, and a tap on the bubble (links in it
    /// off) tries again (spec 6.3 rules 8 and 10).
    public var isFailed: Bool { mark == .failed }

    /// May the message be quoted (swipe right) or opened in its details (swipe left)? Not while it waits, goes out or
    /// failed: only a message the computer has (spec 6.3 rule 7). The gestures ask this and nothing else; Info in the
    /// long-press menu stays in every state, since a message that waits or failed needs its reason most (#186).
    public var allowsQuoteAndDetails: Bool {
        switch mark {
        case .none, .computerHasIt, .claudeGotIt: true
        case .queued, .sending, .held, .kept, .failed: false
        }
    }

    /// Discard in the long-press menu: only for a message that surely never reached the computer (it waits, or failed).
    /// One that is going out may already be there.
    public var offersDiscard: Bool { mark == .queued || mark == .failed }

    public init(_ facts: Facts) {
        switch facts {
        case .transcript(let sentAt, let gotIt):
            (mark, caption) = (gotIt ? .claudeGotIt : .none, .time(sentAt))
        case .outbox(let state, let sentAt):
            (mark, caption) = Self.decide(state, sentAt: sentAt)
        }
    }

    private static func decide(_ state: PendingMessage.State, sentAt: Date) -> (Mark, Caption) {
        switch state {
        // Not on its way only for the blink between the tap and the send, or behind a message of the same chat that
        // is being sent: it is in the line, so it shows as going out instead of flashing "Queued" on every send.
        case .queued(nil), .sending: (.sending, .time(sentAt))
        // A send that did not get through although the computer answers goes again by itself: a temporary error stays
        // "sending", it never flashes as a failure.
        case .queued(PendingMessage.slowLink?), .queued(PendingMessage.tryingAgain?): (.sending, .time(sentAt))
        // The chat is being started on its computer: under way, and said in words, never a ring alone.
        case .queued(let reason?) where PendingMessage.isStartingChat(reason): (.sending, .words(waitWords(reason)))
        case .queued(let reason?): (.queued, .words(waitWords(reason)))
        case .sent, .delivered: (.computerHasIt, .time(sentAt))
        case .held: (.held, .words(waitWords(AppModel.waitingForAnswer)))
        case .keptOnHub(let hub): (.kept, .words(keptWords(hub)))
        // The reason is on the details screen (Info) and in the row's VoiceOver words; the footer keeps one short line.
        case .failed: (.failed, .words(Self.notSent))
        }
    }

    /// The words of a failed message where its time was.
    public static let notSent = "Not sent"

    /// Where a message the hub keeps waits, in two words and the hub's name: fits beside the slot on a 320 pt screen.
    static func keptWords(_ hub: String) -> String { "Kept on \(hub)" }

    /// The wait in a few words, short enough for one line beside the slot on a 320 pt screen.
    static func waitWords(_ reason: String) -> String {
        switch reason {
        case PendingMessage.resumingChat, PendingMessage.clearingChat: "\(reason)..."
        case PendingMessage.afterEarlier: "After the message above"
        case _ where PendingMessage.isStartingChat(reason): "\(reason)..."
        default: "Waiting for \(reason)"
        }
    }
}

extension PendingMessage {
    public var deliveryFooter: DeliveryFooter { DeliveryFooter(.outbox(state, sentAt: createdAt)) }
}
