import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

@Suite("The footer under the user's own messages: time, then one slot for the mark")
struct DeliveryFooterTests {
    private static let tapped = Date(timeIntervalSince1970: 1_800_000_000)
    private static let rowTime = Date(timeIntervalSince1970: 1_800_000_042)

    /// Every state an own message can be in, and what its footer shows.
    private static let table: [(facts: DeliveryFooter.Facts, mark: DeliveryFooter.Mark, caption: DeliveryFooter.Caption)] = [
        // Waits for the computer: still ring, the wait in words instead of the time.
        (.outbox(.queued(waitingFor: "Studio"), sentAt: tapped), .queued, .words("Waiting for Studio")),
        // Behind a message above it that waits for its computer.
        (.outbox(.queued(waitingFor: PendingMessage.afterEarlier), sentAt: tapped), .queued, .words("After the message above")),
        // Typed into a stopped chat that is being resumed.
        (.outbox(.queued(waitingFor: PendingMessage.resumingChat), sentAt: tapped), .queued, .words("Resuming the chat...")),
        // Held while the chat waits on an answer the phone can give.
        (.outbox(.queued(waitingFor: "your answer"), sentAt: tapped), .queued, .words("Waiting for your answer")),
        // The blink between tap and send, or in line behind the send of the message above: going out.
        (.outbox(.queued(waitingFor: nil), sentAt: tapped), .sending, .time(tapped)),
        // A temporary error while the computer answers: it goes again by itself and stays "sending".
        (.outbox(.queued(waitingFor: PendingMessage.slowLink), sentAt: tapped), .sending, .time(tapped)),
        // The computer had a passing trouble (a 5xx): it goes again by itself, so it is still going out.
        (.outbox(.queued(waitingFor: PendingMessage.tryingAgain), sentAt: tapped), .sending, .time(tapped)),
        (.outbox(.sending, sentAt: tapped), .sending, .time(tapped)),
        // The computer has it, Claude has not read it yet (busy, or in the session but no transcript row yet).
        (.outbox(.sent, sentAt: tapped), .computerHasIt, .time(tapped)),
        (.outbox(.delivered, sentAt: tapped), .computerHasIt, .time(tapped)),
        // The computer holds it until the owner answers its question in the chat (#239): a wait in words, not a failure.
        (.outbox(.held, sentAt: tapped), .held, .words("Waiting for your answer")),
        // The computer is away and the hub keeps it until it is back (#261): a still ring and where it is, in short words.
        (.outbox(.keptOnHub("Linux"), sentAt: tapped), .kept, .words("Kept on Linux")),
        // Failed for good: "Not sent" where the time was; the reason is in the menu and the VoiceOver words.
        (.outbox(.failed("no route"), sentAt: tapped), .failed, .words("Not sent")),
        // The transcript row this app's message became: Claude got it, at the row's own time.
        (.transcript(sentAt: rowTime, gotIt: true), .claudeGotIt, .time(rowTime)),
        // A user row nobody proved from here (typed at the computer, or sent before the app started): time, empty slot.
        (.transcript(sentAt: rowTime, gotIt: false), .none, .time(rowTime)),
    ]

    @Test("Every state has exactly one footer", arguments: table.indices)
    func everyState(_ index: Int) {
        let row = Self.table[index]
        let footer = DeliveryFooter(row.facts)
        #expect(footer.mark == row.mark)
        #expect(footer.caption == row.caption)
        #expect(footer.turns == (row.mark == .sending), "only a message going out turns its ring")
    }

    /// What may be done with the message in each state (spec 6.3 rules 7 and 8): the gestures and the menu ask only this.
    @Test("Quote and details only once the computer has it; Discard only before it surely left; a tap retries only when failed")
    func actions() {
        let rows: [(mark: DeliveryFooter.Mark, quoteAndDetails: Bool, discard: Bool, failed: Bool)] = [
            (.none, true, false, false),
            (.queued, false, true, false),
            (.sending, false, false, false),
            (.computerHasIt, true, false, false),
            (.held, false, false, false),
            // Kept on the hub (#261): safe there, so no Discard here and nothing to quote yet.
            (.kept, false, false, false),
            (.claudeGotIt, true, false, false),
            (.failed, false, true, true),
        ]
        for facts in Self.table.map(\.facts) {
            let footer = DeliveryFooter(facts)
            let row = rows.first { $0.mark == footer.mark }
            #expect(row != nil)
            #expect(footer.allowsQuoteAndDetails == row?.quoteAndDetails, "\(footer.mark)")
            #expect(footer.offersDiscard == row?.discard, "\(footer.mark)")
            #expect(footer.isFailed == row?.failed, "\(footer.mark)")
        }
        #expect(Set(Self.table.map { DeliveryFooter($0.facts).mark }).count == rows.count, "the table has every mark")
    }

    @Test("A pending message reads its footer from its own state and tap time")
    func pendingMessageFooter() {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let id = outbox.add(OutgoingMessage(text: "hello"), to: ref, kind: .reply, at: Self.tapped)
        outbox.set(id, .sent)
        #expect(outbox.message(id)?.deliveryFooter == DeliveryFooter(.outbox(.sent, sentAt: Self.tapped)))
    }

    @Test("Each mark speaks its state; the empty slot says nothing")
    func accessibilityLabels() {
        let labels: [DeliveryFooter.Mark: String] = [
            .none: "", .queued: "Queued", .sending: "Sending", .computerHasIt: "Sent", .held: "Waiting for your answer",
            .kept: "Kept on the hub", .claudeGotIt: "Claude got it", .failed: "Not sent",
        ]
        for (mark, label) in labels { #expect(mark.accessibilityLabel == label) }
    }

    @Test("A transcript user row carries its time into the block")
    func userBlockCarriesTheRowTime() throws {
        let json = #"{"id":"u1","ts":"2026-11-17T10:00:00.000Z","text":"hello"}"#
        let user = try FardeskJSON.makeDecoder().decode(UserActivity.self, from: Data(json.utf8))
        let block = try #require(FeedBlock.group([.user(user)]).first)
        #expect(block == .user(id: "u1", text: "hello", files: [], sentAt: user.ts))
    }
}
