import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Claude Code asks whether to trust a folder before the chat exists. The computer lists that wait under an id of its own;
/// once the owner answered it on the phone, the same process runs the real chat, and the open screen follows it there.
@MainActor
struct AnsweredStartTests {
    private static let pid = 4711

    private func hello(_ sessions: [SessionSummary]) throws -> StreamEvent {
        .hello(machine: try Fixtures.machine("withAgents"), sessions: sessions)
    }

    private func session(_ id: String, pid: Int) throws -> SessionSummary {
        try Fixtures.session("waitingTerminal", overriding: ["id": id, "pid": pid])
    }

    /// A model whose computer lists the wait "the-wait" of the process.
    private func waiting(_ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint, SessionRef) {
        let (model, endpoint) = try await sandbox.startedModelWithSessions()
        model.apply(try hello([try session("the-wait", pid: Self.pid)]), from: endpoint.id)
        return (model, endpoint, SessionRef(machineID: endpoint.id, sessionID: "the-wait"))
    }

    @Test("The screen of an answered start goes to the chat of the same process once the wait left the list")
    func theScreenFollowsTheProcess() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint, wait) = try await waiting(sandbox)
            model.answeredProcesses[wait] = Self.pid

            model.apply(try hello([try session("the-wait", pid: Self.pid), try session("the-chat", pid: Self.pid)]), from: endpoint.id)
            #expect(model.continuedChats.isEmpty, "still listed: the screen stays")
            model.apply(try hello([try session("another", pid: 1)]), from: endpoint.id)
            #expect(model.continuedChats.isEmpty, "the wait left, the chat is not listed yet")
            model.apply(try hello([try session("another", pid: 1), try session("the-chat", pid: Self.pid)]), from: endpoint.id)
            #expect(model.continuedChats == [wait: SessionRef(machineID: endpoint.id, sessionID: "the-chat")])
            #expect(model.answeredProcesses.isEmpty)
            model.stop()
        }
    }

    @Test("A refused answer follows nothing, and an answer notes the process of the chat it was for")
    func aRefusedAnswerIsForgotten() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _, wait) = try await waiting(sandbox)
            #expect(await model.answerScreenDialog(wait, dialogID: "gone", digit: "2") != nil, "no computer answers here")
            #expect(model.answeredProcesses.isEmpty)
            model.stop()
        }
    }
}
