import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Where the facts of a details screen come from (#186): the times the outbox keeps, an answer's steps, the model's read.
@MainActor
struct MessageDetailsFactsTests {
    private let tapped = MessageDetailsTests.tapped
    private let ref = MessageDetailsTests.ref

    private func row(_ fixture: String, id: String, at seconds: TimeInterval) throws -> Activity {
        let ts = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(tapped.addingTimeInterval(seconds))
        return try Fixtures.decode(Activity.self, "Activity", fixture, overriding: ["id": id, "ts": ts])
    }

    @Test func theOutboxKeepsTheFirstMomentTheComputerHadItTheLastAttemptAndTheLastError() {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        _ = outbox.startAttempt(id, at: tapped.addingTimeInterval(1))
        outbox.noteFailure(id, .timeout)
        #expect(outbox.startAttempt(id, at: tapped.addingTimeInterval(9)) == 2)
        outbox.set(id, .sent, at: tapped.addingTimeInterval(10))
        outbox.set(id, .delivered, at: tapped.addingTimeInterval(20))
        let moved = SessionRef(machineID: ref.machineID, sessionID: "t")
        outbox.move(id, to: moved)
        let message = outbox.message(id)
        #expect(message?.computerTookItAt == tapped.addingTimeInterval(10), "the first time it was seen with the computer, kept across a move")
        #expect(message?.lastAttemptAt == tapped.addingTimeInterval(9))
        #expect(message?.lastFailure == .timeout && message?.attempts == 2)
        outbox.noteFailure(UUID(), .timeout)
        outbox.set(UUID(), .sent)
        #expect(outbox.startAttempt(UUID()) == 0, "an unknown message changes nothing")
    }

    @Test func anArrivedMessageLeavesARecordUnderItsRowAndItsMessageID() throws {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        _ = outbox.startAttempt(id, at: tapped)
        outbox.set(id, .sent, at: tapped.addingTimeInterval(2))
        outbox.reconcile(ref, rows: [try Fixtures.userRow("hello there", id: "row", at: tapped.addingTimeInterval(3))])
        let record = try #require(outbox.record(rowID: "row"))
        #expect(record.messageID == id && record.machineID == ref.machineID && record.attempts == 1)
        #expect(record.tappedAt == tapped && record.computerTookItAt == tapped.addingTimeInterval(2) && record.rowTime == tapped.addingTimeInterval(3))
        #expect(outbox.rowID(ofMessage: id) == "row" && outbox.rowID(ofMessage: UUID()) == nil)
        #expect(outbox.record(rowID: "other") == nil)
    }

    @Test func everyMessageRowNamesWhatItsInfoOpensAndNoOtherRowDoes() {
        let render = FeedItems.make(FeedRowFixtures.input(FeedRowFixtures.blocks(3)), style: FeedRowFixtures.style, previous: nil) { _ in [] }
        #expect(render.items[0].detailsSubject == .own(rowID: render.items[0].id, writtenAt: FeedRowFixtures.start))
        #expect(render.items[1].detailsSubject == .answer(rowID: render.items[1].id))
        #expect(render.items[2].detailsSubject == nil, "the steps teaser is not a message")
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello there"), to: ref, kind: .reply, at: tapped)
        #expect(FeedItem(pending: outbox.message(id)!).detailsSubject == .pending(id))
    }

    @Test func anAnswerTakesTheStepsBackToTheMessageBeforeItAndPassesNotesOver() throws {
        let rows = [
            try row("toolOk", id: "old-step", at: 1), try row("user", id: "ask", at: 2), try row("toolOk", id: "ran", at: 3),
            try row("files", id: "edited", at: 4), try row("system", id: "note", at: 5), try row("toolError", id: "failed", at: 6),
            try row("assistant", id: "answer", at: 7),
        ]
        let facts = AnswerFacts(answer: "answer", in: rows, model: "model-a", machine: "Studio")
        #expect(facts.writtenAt == tapped.addingTimeInterval(7))
        #expect(facts.steps.map(\.time) == [3, 4, 6].map { tapped.addingTimeInterval($0) })
        #expect(facts.steps == [2, 3, 5].compactMap { AnswerFacts.Step(rows[$0]) })
        #expect(facts.steps.last?.text == "Failed to edit PaintEngine.swift" && AnswerFacts.Step(rows[1]) == nil)
        let details = MessageDetails(.answer(facts), now: tapped.addingTimeInterval(67))
        #expect(MessageDetailsTests.lines(details).prefix(4) == ["Answered: 1m ago", "Model of the chat: model-a", "Computer: Studio", "Steps: 3"])
        #expect(details.sections.map(\.title) == [nil, "Steps"] && details.sections[1].rows.count == 3)
        #expect(details.sections.flatMap(\.rows).allSatisfy { $0.mark == nil }, "an answer's rows have no mark")
        #expect(details.title == MessageDetails.answerTitle)
    }

    @Test func anAnswerWithoutStepsOrModelOrRowSaysSo() throws {
        let rows = [try row("user", id: "ask", at: 1), try row("assistant", id: "answer", at: 2)]
        let plain = MessageDetails(.answer(AnswerFacts(answer: "answer", in: rows, model: nil, machine: "Studio")), now: tapped)
        #expect(MessageDetailsTests.lines(plain) == ["Answered: just now", "Model of the chat: not known", "Computer: Studio", "Steps: none"])
        let gone = MessageDetails(.answer(AnswerFacts(answer: "elsewhere", in: rows, model: nil, machine: "Studio")), now: tapped)
        #expect(MessageDetailsTests.lines(gone).first == "Answered: not known")
    }

    @Test func aLongTurnListsItsNewestStepsAndCountsTheRest() {
        let steps = (0..<25).map { AnswerFacts.Step(text: "step \($0)", time: tapped.addingTimeInterval(Double($0))) }
        let details = MessageDetails(.answer(AnswerFacts(writtenAt: tapped, model: "model-a", machine: "Studio", steps: steps)), now: tapped)
        let listed = details.sections[1].rows
        #expect(MessageDetailsTests.lines(details)[3] == "Steps: 25")
        #expect(listed.first?.label == "Earlier steps" && listed.first?.value == "5 more")
        #expect(listed.count == 21 && listed[1].label == "step 5" && listed.last?.label == "step 24")
    }

    @Test func theModelReadsEachSubjectFromTheOutboxAndTheFeed() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let chat = SessionRef(machineID: endpoint.id, sessionID: "sess_2c84be")
            let id = model.outbox.add(OutgoingMessage(text: "hello there"), to: chat, kind: .reply, at: tapped)
            guard case .outbox(let own)? = model.messageDetailsFacts(.pending(id), in: nil) else { Issue.record("an outbox message"); return }
            #expect(own.machine == "Studio" && own.tappedAt == tapped)
            model.outbox.set(id, .sent)
            let rows = [try Fixtures.userRow("hello there", id: "row", at: tapped.addingTimeInterval(3)), try row("assistant", id: "answer", at: 4)]
            model.feeds.restore(FeedSnapshot(activities: rows, nextBefore: nil), for: chat)
            model.outbox.reconcile(chat, rows: rows)
            guard case .transcript(_, true, let record?, "Studio")? = model.messageDetailsFacts(.pending(id), in: nil) else {
                Issue.record("a message that arrived while its screen was open follows its row")
                return
            }
            #expect(record.messageID == id)
            let own2 = model.messageDetailsFacts(.own(rowID: "row", writtenAt: tapped), in: chat)
            #expect(own2 == .transcript(writtenAt: tapped, gotIt: true, record: record, machine: "Studio"))
            let typed = model.messageDetailsFacts(.own(rowID: "typed", writtenAt: tapped), in: chat)
            #expect(typed == .transcript(writtenAt: tapped, gotIt: true, record: nil, machine: "Studio"), "every row of the chat reached Claude (#266)")
            #expect(model.messageDetailsFacts(.own(rowID: "typed", writtenAt: tapped), in: nil) == nil, "no chat, no computer")
            guard case .answer(let answer)? = model.messageDetailsFacts(.answer(rowID: "answer"), in: chat) else { Issue.record("an answer"); return }
            #expect(answer.model == model.session(chat)?.model && answer.model != nil && answer.writtenAt == tapped.addingTimeInterval(4))
            #expect(model.messageDetailsFacts(.answer(rowID: "answer"), in: nil) == nil)
            model.discard(id)
            #expect(model.messageDetailsFacts(.pending(UUID()), in: chat) == nil, "a discarded message has no screen")
            #expect(Set([MessageDetailsSubject.pending(id).id, MessageDetailsSubject.own(rowID: "row", writtenAt: tapped).id,
                         MessageDetailsSubject.answer(rowID: "row").id]).count == 3)
            model.stop()
        }
    }
}
