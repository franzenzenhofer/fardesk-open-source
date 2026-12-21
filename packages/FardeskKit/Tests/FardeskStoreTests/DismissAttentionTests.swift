import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #260: a wait at the computer the owner dismissed from the phone needs nobody. It leaves the count, the filter
/// "Only chats that need you" and the orange badge; the row says it quietly. Dismiss is offered only for a wait at the
/// computer that has an id, on a computer that knows the feature; it shows at once and is put back on a refusal.
@MainActor
struct DismissAttentionTests {
    private let now = Date(timeIntervalSince1970: 1_795_000_000)

    private func waiting() throws -> SessionSummary { try Fixtures.session("waitingTerminal") }
    private func dismissed() throws -> SessionSummary { try Fixtures.session("waitingTerminalDismissed") }

    @Test func theTwoFieldsReadTolerantly() throws {
        let odd = try Fixtures.session("waitingTerminal", overriding: ["attentionId": 5, "attentionDismissed": "yes"])
        #expect(odd.attentionId == nil && !odd.attentionDismissed, "an odd value is no id and no dismissal, never a failed list")
        let older = try Fixtures.session("waitingPermission")
        #expect(older.attentionId == nil && !older.attentionDismissed)
    }

    @Test func aDismissedWaitNeedsNobody() throws {
        let chat = try dismissed()
        #expect(chat.attentionDismissed && chat.attentionId != nil)
        #expect(!chat.needsYou)
        #expect(SessionBadge(session: chat) == .dismissed && SessionBadge.dismissed.tone == .inactive)
        #expect(!ListScope.needsYou.keeps(chat))
        #expect(SessionRowGlyph(session: chat).tint == .inactive)
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        machine.apply(.session(try waiting()))
        machine.apply(.session(chat))
        #expect(machine.needsYouSessions.map(\.id) == [try waiting().id], "only the wait that still needs the owner counts")
    }

    @Test func theRowOfADismissedWaitSaysItQuietlyAndOffersNoDismiss() throws {
        let row = SessionRowModel(session: try dismissed(), clock: RowClockWords(session: try dismissed(), now: now), dismissable: true)
        #expect(row.preview.hasPrefix(CardWords.waitingAtComputer))
        #expect(!row.preview.contains(CardWords.needsYouAtComputer))
        #expect(!row.offersDismiss)
        #expect(row.time != nil, "a live chat shows its time")
    }

    @Test func aWaitAtTheComputerOffersDismissOnlyWhereTheComputerKnowsIt() throws {
        let chat = try waiting()
        let clock = RowClockWords(session: chat, now: now)
        #expect(SessionRowModel(session: chat, clock: clock, dismissable: true).offersDismiss)
        #expect(!SessionRowModel(session: chat, clock: clock, dismissable: false).offersDismiss, "an older computer: no Dismiss")
        let permission = try Fixtures.session("waitingPermission")
        #expect(!SessionRowModel(session: permission, clock: RowClockWords(session: permission, now: now), dismissable: true).offersDismiss,
                "a request the phone answers is answered, not dismissed")
        let noID = try Fixtures.session("waitingTerminal", overriding: ["attentionId": NSNull()])
        #expect(!SessionRowModel(session: noID, clock: RowClockWords(session: noID, now: now), dismissable: true).offersDismiss,
                "a wait without an id cannot be named to the computer")
    }

    @Test func theChatsCardOffersDismissLastAndAQuietHeaderOnceDismissed() throws {
        let chat = try waiting()
        let card = try #require(AttentionCard.resolve(session: chat, feedShowsRequest: false))
        let offered = CardFace.attention(card, session: chat, dismissable: true)
        #expect(offered.buttons.last?.kind == .dismiss && offered.buttons.last?.identifier == "attention-dismiss")
        #expect(offered.buttons.last?.title == CardWords.dismiss && offered.buttons.last?.role == .secondary)
        #expect(!CardFace.attention(card, session: chat).buttons.contains { $0.kind == .dismiss }, "not offered: no button")
        #expect(CardFace.attention(card, session: chat, dismissable: true).header.tone == .needsYou)

        let gone = try dismissed()
        let quiet = CardFace.attention(try #require(AttentionCard.resolve(session: gone, feedShowsRequest: false)), session: gone, dismissable: true)
        #expect(quiet.header.title == CardWords.waitingAtComputer && quiet.header.tone == .inactive)
        #expect(!quiet.buttons.contains { $0.kind == .dismiss })
        #expect(CardButton.Kind.dismiss.lock == nil && !CardButton.Kind.dismiss.answersTheRequest, "nothing reaches the dialog")
    }

    @Test func aDismissShowsAtOnceAndIsPutBack() throws {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        let chat = try waiting()
        machine.apply(.session(chat))
        let shown = machine.showNow(\.attentionDismissed, true, id: chat.id)
        let undo = try #require(shown, "answers how to undo it")
        #expect(machine.needsYouSessions.isEmpty, "out of the count before any answer")
        undo(&machine)
        #expect(machine.needsYouSessions.map(\.id) == [chat.id])
        #expect(machine.showNow(\.attentionDismissed, true, id: "nope") == nil)
    }

    @Test func theDemoAnswersADismissAndRefusesAStaleOne() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        let machine = try #require(model.state.machines.first { $0.sessions.contains { $0.title == "Pick the model" } })
        let chat = try #require(machine.sessions.first { $0.title == "Pick the model" })
        let ref = SessionRef(machineID: machine.id, sessionID: chat.id)
        @MainActor func row() -> SessionSummary? { model.state.machines.first { $0.id == ref.machineID }?.sessions.first { $0.id == ref.sessionID } }
        #expect(model.offersDismiss(chat, on: ref.machineID))
        #expect(model.state.needsYouSessions.contains { $0.session.id == chat.id })

        // A wait that is over by the time the computer hears of it: refused, put back, said in plain words.
        try model.state.act(on: ref.machineID) { $0.apply(.session(Self.with(chat, attentionId: "an-older-wait"))) }
        #expect(await !model.dismissAttention(ref))
        #expect(row()?.attentionDismissed == false, "the refused dismiss is put back")
        #expect(model.notices.values.contains { $0.text.contains("waits anew") })

        try model.state.act(on: ref.machineID) { $0.apply(.session(chat)) }
        #expect(await model.dismissAttention(ref))
        #expect(row()?.attentionDismissed == true)
        #expect(!model.state.needsYouSessions.contains { $0.session.id == chat.id }, "out of the count")
        #expect(!model.offersDismiss(try #require(row()), on: ref.machineID), "dismissed once, no second Dismiss")
    }

    private static func with(_ chat: SessionSummary, attentionId: String) -> SessionSummary {
        var copy = chat
        copy.attentionId = attentionId
        return copy
    }
}
