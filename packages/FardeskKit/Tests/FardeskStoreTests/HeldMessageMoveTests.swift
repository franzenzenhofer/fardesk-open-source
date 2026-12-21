import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #246: the owner sent a message to a chat that was idle long; the computer held it and asked; he chose "New
/// conversation". The computer sent the message as the first one of the new chat, but the app kept the bubble in the old
/// chat (and dropped it on Reload), so he sent it again. Now the question's row says where it went, and the app follows.
@MainActor
struct HeldMessageMoveTests {
    private static let text = "Run the tests again."

    /// The computer's cold question in chat `sessionID` about the message `clientID`, `state` and the listed `outcome` JSON.
    private func question(_ state: String, _ outcome: String) throws -> Activity {
        let ts = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(Date())
        let json = #"""
        {"kind":"dialog","id":"req-q1","ts":"\#(ts)","requestId":"q1","dialogKind":"cold_resume_quota",
         "payload":{"askedBy":"fardesk"},"choices":["resume","new_conversation","compact","discard"],"state":"\#(state)",
         "messages":[\#(outcome)]}
        """#
        return try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    /// A message of `old` the computer has and holds for the question's answer.
    private func heldMessage(in model: AppModel, _ old: SessionRef) throws -> (UUID, String) {
        let id = model.outbox.add(OutgoingMessage(text: Self.text), to: old, kind: .reply, at: Date().addingTimeInterval(-2))
        _ = model.outbox.startAttempt(id)
        let clientID = try #require(model.outbox.message(id)?.clientMessageId)
        model.apply(.activity(sessionId: old.sessionID, activity: try question("pending", #"{"clientMessageId":"\#(clientID)","state":"held"}"#)), from: old.machineID)
        #expect(model.outbox.message(id)?.state == .held && model.outbox.message(id)?.ref == old, "before the answer: waiting, where it was typed")
        return (id, clientID)
    }

    private func answered(_ clientID: String, sentTo sessionID: String) throws -> Activity {
        try question("answered", #"{"clientMessageId":"\#(clientID)","state":"sent","sessionId":"\#(sessionID)"}"#)
    }

    @Test("New conversation: the bubble moves to the new chat, the screen on the old chat follows, it arrives there once")
    func newConversationMovesTheBubbleAndTheScreen() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let old = SessionRef(machineID: endpoint.id, sessionID: "chat-before")
            let fresh = SessionRef(machineID: endpoint.id, sessionID: "chat-after")
            let (id, clientID) = try heldMessage(in: model, old)

            model.apply(.activity(sessionId: old.sessionID, activity: try answered(clientID, sentTo: fresh.sessionID)), from: endpoint.id)
            let moved = try #require(model.outbox.message(id))
            #expect(moved.ref == fresh && moved.state == .sent && moved.clientMessageId == clientID)
            #expect(model.outbox.pending(for: old).isEmpty && model.outbox.pending(for: fresh).count == 1)
            #expect(model.continuedChats[old] == fresh, "the screen showing the old chat goes to the new one")
            #expect(!moved.isQueued, "the app does not send it again")

            let row = try Fixtures.userRow(Self.text, id: "first-row", at: Date())
            model.apply(.activity(sessionId: fresh.sessionID, activity: row), from: endpoint.id)
            #expect(model.outbox.message(id) == nil && model.outbox.isDelivered(rowID: "first-row"), "Claude got it, in the new chat")
            model.stop()
        }
    }

    @Test("Resume and the summary: the bubble stays in its chat and the screen stays")
    func sameChatStays() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let chat = SessionRef(machineID: endpoint.id, sessionID: "chat-same")
            let (id, clientID) = try heldMessage(in: model, chat)
            model.apply(.activity(sessionId: chat.sessionID, activity: try answered(clientID, sentTo: chat.sessionID)), from: endpoint.id)
            #expect(model.outbox.message(id)?.ref == chat && model.outbox.message(id)?.state == .sent)
            #expect(model.continuedChats.isEmpty)
            model.stop()
        }
    }

    @Test("The Coordinator: after New conversation its screen shows its chat under the new id, with the bubble in it")
    func coordinatorFollowsItsNewConversation() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            model.setCoordinatorSession("coordinator-before")
            let old = try #require(model.coordinatorRef)
            #expect(old.machineID == endpoint.id)
            let (id, clientID) = try heldMessage(in: model, old)
            model.apply(.activity(sessionId: old.sessionID, activity: try answered(clientID, sentTo: "coordinator-after")), from: endpoint.id)
            let now = try #require(model.coordinatorRef)
            #expect(now.sessionID == "coordinator-after")
            #expect(model.outbox.pending(for: now).map(\.id) == [id])
            #expect(model.coordinatorComposerRef == now)
            model.stop()
        }
    }

    /// A demo model that may act, and one of its running chats.
    private func demoChat() async throws -> (AppModel, SessionRef) {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        model.demoActionsAllowed = true
        await model.start()
        let machine = try #require(model.hubMachineID)
        let chat = try #require(model.state.machines.first { $0.id == machine }?.sessions.first { $0.status != .ended })
        return (model, SessionRef(machineID: machine, sessionID: chat.id))
    }

    @Test("/clear typed into the Coordinator's chat: its screen shows the new id at once")
    func typedClearKeepsTheCoordinator() async throws {
        let (model, chat) = try await demoChat()
        defer { model.endDemo() }
        model.setCoordinatorSession(chat.sessionID)
        let old = try #require(model.coordinatorRef)
        let result = await model.submit(OutgoingMessage(text: "/clear"), to: old)
        guard case .cleared(let fresh) = result else { Issue.record("the clear did not run: \(result)"); return }
        #expect(fresh != old && model.coordinatorRef == fresh)
    }

    @Test("A message typed while a typed /clear runs waits, then goes to the new conversation with its bubble")
    func messageTypedDuringAClearGoesToTheNewConversation() async throws {
        let (model, chat) = try await demoChat()
        defer { model.endDemo() }
        let clearing = Task { await model.submit(OutgoingMessage(text: "/clear"), to: chat) }
        for _ in 0..<1000 where !model.clearingChats.contains(chat) { await Task.yield() }
        #expect(model.clearingChats.contains(chat), "the clear runs")
        _ = await model.submit(OutgoingMessage(text: "Typed while the clear runs."), to: chat)
        let id = try #require(model.outbox.pending(for: chat).first?.id)
        #expect(model.outbox.message(id)?.state == .queued(waitingFor: PendingMessage.clearingChat))
        #expect(model.outbox.message(id)?.statusLabel == "Clearing the chat...")
        guard case .cleared(let fresh) = await clearing.value else { Issue.record("the clear did not run"); return }
        #expect(model.outbox.pending(for: chat).isEmpty, "nothing of it stays in the old chat")
        #expect(model.outbox.message(id).map { $0.ref == fresh } ?? true, "the bubble is in the new conversation (or arrived there)")
    }
}
