import FardeskDemo
import FardeskModels
@testable import FardeskStore
import Foundation
import Synchronization
import Testing

/// #216 and #217 on the demo: every agent opens its chat at once, an agent without an empty start is created with the
/// first message sent in the chat, and a start that fails keeps everything and offers a way on.
@MainActor
struct NewChatFlowTests {
    private static let folder = "/Users/dev/code/weather-dashboard"

    /// The calls the demo counted ("new", "name").
    final class Calls: Sendable {
        let names = Mutex<[String]>([])
        func count(_ name: String) -> Int { names.withLock { $0.filter { $0 == name }.count } }
    }

    func studio(failFirstStart: Bool = false) async throws -> (AppModel, UUID, Calls) {
        let calls = Calls()
        var trouble = DemoTrouble()
        trouble.manyAgents = true
        trouble.failFirstStart = failFirstStart
        trouble.onCall = { name in calls.names.withLock { $0.append(name) } }
        let model = AppModel.makeDemo(world: try DemoWorld(replyDelay: .milliseconds(20), trouble: trouble))
        await model.start()
        let studio = try #require(model.state.machines.first { $0.endpoint.name == "Studio" })
        return (model, studio.id, calls)
    }

    func waitFor(_ what: String, _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(10)
        while !condition() {
            guard Date() < deadline else { throw FlowError.timeout(what) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private func draft(_ agent: String, on machine: UUID) -> NewSessionDraft {
        var draft = NewSessionDraft()
        draft.machineID = machine
        draft.pick(folder: Self.folder)
        draft.choose(agent: agent)
        return draft
    }

    private func create(_ agent: String, _ model: AppModel, on machine: UUID) -> SessionRef {
        let draft = draft(agent, on: machine)
        return model.createChat(draft.request(homeChoices: [], agents: model.newChatAgents(on: machine)), on: machine, draft: draft)
    }

    @Test func piOpensAtOnceAndIsCreatedWithTheFirstMessageSentInTheChat() async throws {
        let (model, studio, calls) = try await studio()
        defer { model.endDemo() }
        #expect(model.newChatAgents(on: studio).isAsked)
        #expect(model.startsEmptyChat(on: studio, agent: "claude") && !model.startsEmptyChat(on: studio, agent: "pi"))
        let ref = create("pi", model, on: studio)
        #expect(model.newChats[ref] == .waitingForFirstMessage)
        #expect(model.newChatHint(ref)?.contains("starts with your first message") == true)
        await model.openSession(ref)
        #expect(calls.count("new") == 0, "nothing is created before the first message")
        #expect(await model.submit(OutgoingMessage(text: "Add a footer"), to: ref) == .sent)
        try await waitFor("the chat moved to the computer's id") { model.startedSessions[ref] != nil }
        let real = try #require(model.startedSessions[ref])
        #expect(real.sessionID != ref.sessionID && model.newChats[ref] == nil && model.newChats[real] == .created)
        #expect(calls.count("new") == 1)
        #expect(model.sessionOrBrowsed(real)?.agentID == "pi")
        try await waitFor("the first message in the chat") {
            model.feeds.feed(for: real).activities.contains { if case .user(let user) = $0 { user.text == "Add a footer" } else { false } }
        }
    }

    @Test func aChatLeftWithoutAMessageLeavesNothingBehind() async throws {
        let (model, studio, calls) = try await studio()
        defer { model.endDemo() }
        let ref = create("codex", model, on: studio)
        model.closeNewChat(ref)
        #expect(model.newChats[ref] == nil && model.sessionOrBrowsed(ref) == nil && model.outbox.pending(for: ref).isEmpty)
        #expect(calls.count("new") == 0)
    }

    @Test func aFailedStartKeepsEverythingAndTryAgainStartsIt() async throws {
        let (model, studio, calls) = try await studio(failFirstStart: true)
        defer { model.endDemo() }
        let ref = create("pi", model, on: studio)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: ref)
        try await waitFor("the failed start") { model.newChatFailure(ref) != nil }
        let failure = try #require(model.newChatFailure(ref))
        #expect(failure.reason == DemoTrouble.startRefusal && failure.headline == "Pi could not start on Studio.")
        #expect(failure.actions == [
            .tryAgain, .changeSomething, .startWith(agentID: "claude", name: "Claude"), .startWith(agentID: "codex", name: "Codex"), .close,
        ])
        #expect(model.newChatDraft(ref) == draft("pi", on: studio), "Change something opens the sheet as it was")
        #expect(model.outbox.pending(for: ref).first?.text == "Add a footer", "the first message stays in the chat")
        model.drafts.keep(ComposerDraft(text: "and a header"), for: DraftKey(ref))
        model.retryNewChat(ref)
        try await waitFor("the second start") { model.startedSessions[ref] != nil }
        let real = try #require(model.startedSessions[ref])
        #expect(calls.count("new") == 2)
        #expect(model.drafts.text(DraftKey(real)) == "and a header", "the text in the composer goes along")
        #expect(model.outbox.pending(for: ref).isEmpty)
    }

    @Test func aFailedEmptyStartGoesAgainUnderANewID() async throws {
        let (model, studio, _) = try await studio(failFirstStart: true)
        defer { model.endDemo() }
        let ref = create("claude", model, on: studio)
        #expect(model.newChats[ref] == .creating)
        try await waitFor("the failed start") { model.newChatFailure(ref) != nil }
        #expect(model.newChatFailure(ref)?.actions.contains(.startWith(agentID: "pi", name: "Pi")) == true)
        model.retryNewChat(ref)
        #expect(model.newChats[ref] == .creating)
        try await waitFor("the chat under its new id") { model.startedSessions[ref] != nil }
        let real = try #require(model.startedSessions[ref])
        #expect(real.sessionID != ref.sessionID, "never the id of the start that failed")
        #expect(model.newChats[real] == .created)
    }

    @Test func changeSomethingAndAnotherAgentCarryTheMessageToTheNewChat() async throws {
        let (model, studio, _) = try await studio(failFirstStart: true)
        defer { model.endDemo() }
        let failed = create("pi", model, on: studio)
        _ = await model.submit(OutgoingMessage(text: "Add a footer"), to: failed)
        try await waitFor("the failed start") { model.newChatFailure(failed) != nil }
        model.drafts.keep(ComposerDraft(text: "typed"), for: DraftKey(failed))
        let claude = try #require(model.startNewChat(replacing: failed, withAgent: "claude"))
        #expect(model.newChats[failed] == nil && model.sessionOrBrowsed(failed) == nil, "the chat that failed goes")
        #expect(model.newChatOrigins[claude]?.request.agent == "claude")
        #expect(model.drafts.text(DraftKey(claude)) == "typed")
        try await waitFor("the message delivered to the Claude chat") {
            model.feeds.feed(for: claude).activities.contains { if case .user(let user) = $0 { user.text == "Add a footer" } else { false } }
                || model.outbox.pending(for: claude).contains { $0.state == .delivered || $0.state == .sent }
        }
        let changed = try #require(model.newChatDraft(claude))
        let again = model.createChat(changed.request(homeChoices: []), on: studio, draft: changed, replacing: claude)
        #expect(model.newChats[claude] == nil && model.drafts.text(DraftKey(again)) == "typed")
    }
}

private enum FlowError: Error { case timeout(String) }
