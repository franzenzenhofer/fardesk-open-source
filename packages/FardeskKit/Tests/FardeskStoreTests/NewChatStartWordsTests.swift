import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The owner, 2026-12-01: "creating new chats did not work at all! ... the new chats must show up!" A new chat showed
/// his first message with a dotted ring and nothing else, and was missing in the list. Three cases on the demo's Studio:
/// a start that takes long says in words that it starts on which computer; a start that fails keeps its card and shows
/// in the list as "Could not start" with its first message; a computer that does not answer keeps the message waiting
/// for it, and the chat starts when it is back.
@MainActor
struct NewChatStartWordsTests {
    private static let folder = "/Users/dev/code/weather-dashboard"
    private static let look = SessionRowLook(automaticColours: false, pictureStyle: .emoji)

    private func studio(_ change: (inout DemoTrouble) -> Void = { _ in }) async throws -> (AppModel, UUID) {
        var trouble = DemoTrouble()
        trouble.manyAgents = true
        change(&trouble)
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), trouble: trouble))
        await model.start()
        let studio = try #require(model.state.machines.first { $0.endpoint.name == "Studio" })
        return (model, studio.id)
    }

    private func create(_ agent: String, _ model: AppModel, on machine: UUID) -> SessionRef {
        var draft = NewSessionDraft()
        draft.machineID = machine
        draft.pick(folder: Self.folder)
        draft.choose(agent: agent)
        return model.createChat(draft.request(homeChoices: [], agents: model.newChatAgents(on: machine)), on: machine, draft: draft)
    }

    private func first(_ model: AppModel, _ ref: SessionRef) -> PendingMessage? {
        model.outbox.pending(for: ref).first
    }

    /// The list row of the chat on its computer, as the list draws it; nil when the list does not show it.
    private func listRow(_ model: AppModel, _ ref: SessionRef) -> SessionRowModel? {
        guard let machine = try? model.state.machine(id: ref.machineID),
              let session = machine.listedSessions.first(where: { $0.id == ref.sessionID }) else { return nil }
        return SessionRowValue(SessionRowInputs(session: session, on: machine, look: Self.look, now: Date())).model
    }

    // MARK: (a) the start takes long

    @Test func aSlowStartWithTheFirstMessageSaysItStartsOnTheStudio() async throws {
        let (model, studio) = try await studio { $0.startSeconds = 2 }
        defer { model.endDemo() }
        let ref = create("pi", model, on: studio)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await eventually("the start runs") { model.newChats[ref] == .creating }
        let footer = try #require(first(model, ref)?.deliveryFooter)
        #expect(footer.caption == .words("Starting on Studio..."), "words, not only a ring")
        #expect(footer.turns, "the ring turns: the start is under way")
        #expect(listRow(model, ref)?.preview == "Starting on Studio · Add a footer", "the new chat is in the list")
    }

    @Test func aSlowEmptyStartSaysItStartsOnTheStudioUnderTheFirstMessage() async throws {
        let (model, studio) = try await studio { $0.startSeconds = 2 }
        defer { model.endDemo() }
        let ref = create("claude", model, on: studio)
        #expect(listRow(model, ref)?.preview == "Starting on Studio", "listed while it starts")
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await eventually("the message waits for the start") { first(model, ref)?.deliveryFooter.caption == .words("Starting on Studio...") }
        try await eventually("the message goes once the chat is there") { first(model, ref).map { $0.state == .sent || $0.state == .delivered } ?? true }
    }

    // MARK: (b) the start fails

    @Test func aFailedStartIsInTheListWithItsFirstMessageAndKeepsItsCard() async throws {
        let (model, studio) = try await studio { $0.failFirstStart = true }
        defer { model.endDemo() }
        let ref = create("pi", model, on: studio)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await eventually("the failed start") { model.newChatFailure(ref) != nil }
        let row = try #require(listRow(model, ref), "the chat that could not start is in the list")
        #expect(row.preview == "Could not start · Add a footer")
        #expect(row.badge == .needsYou)
        let other = try #require(model.state.machine(id: studio).listedSessions.first { $0.id != ref.sessionID })
        await model.openSession(SessionRef(machineID: studio, sessionID: other.id))
        await model.openSession(ref)
        #expect(model.newChatFailure(ref)?.reason == DemoTrouble.startRefusal, "back in the chat, the card is there at once")
        model.closeNewChat(ref)
        #expect(listRow(model, ref) == nil, "Close takes it out of the list")
    }

    // MARK: (c) the computer does not answer

    @Test func aStartTheComputerDidNotAnswerWaitsForItAndGoesWhenItIsBack() async throws {
        let (model, studio) = try await studio { $0.offlineStarts = 1 }
        defer { model.endDemo() }
        let ref = create("pi", model, on: studio)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await eventually("the message waits for the Studio") { first(model, ref)?.state == .queued(waitingFor: "Studio") }
        #expect(model.newChatFailure(ref) == nil, "no failure: the computer did not answer, nothing was refused")
        #expect(first(model, ref)?.deliveryFooter.caption == .words("Waiting for Studio"))
        #expect(listRow(model, ref)?.preview == "Waiting for Studio · Add a footer")
        await model.flushOutbox(on: studio)
        try await eventually("the chat started with the message") { model.startedSessions[ref] != nil }
        let real = try #require(model.startedSessions[ref])
        #expect(model.newChats[real] == .created)
    }

    @Test func anEmptyStartTheComputerDidNotAnswerStartsWithTheFirstMessage() async throws {
        let (model, studio) = try await studio { $0.offlineStarts = 1 }
        defer { model.endDemo() }
        let ref = create("claude", model, on: studio)
        try await eventually("the start came back unanswered") { model.newChats[ref] != .creating }
        #expect(model.newChatFailure(ref) == nil, "no failure card for a computer that did not answer")
        #expect(model.newChats[ref] == .waitingForFirstMessage)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await eventually("the chat started with the message") { model.startedSessions[ref] != nil || model.newChats[ref] == .created }
    }

    // MARK: (d) a message discarded while the chat starts (#323)

    @Test func aMessageDiscardedWhileItsChatStartsIsNeverSent() async throws {
        let (model, studio) = try await studio { $0.startSeconds = 1 }
        defer { model.endDemo() }
        let ref = create("claude", model, on: studio)
        #expect(model.newChats[ref] == .creating)
        _ = await model.submit(OutgoingMessage(text: "Not this one"), to: ref)
        let id = try #require(first(model, ref)?.id)
        try await eventually("the send waits for the start") { first(model, ref)?.state == .queued(waitingFor: PendingMessage.startingChat(on: "Studio")) }
        model.discard(id)
        try await eventually("the chat exists") { model.newChats[ref] == .created }
        await model.deliveryChains[ref]?.value
        let page = try await model.service(forMachine: studio).activity(sessionID: ref.sessionID, before: nil, limit: nil)
        let sent = page.items.contains { if case .user(let user) = $0 { user.text == "Not this one" } else { false } }
        #expect(!sent, "the owner discarded it before the chat existed: it never reaches the computer")
        #expect(first(model, ref) == nil)
    }
}
