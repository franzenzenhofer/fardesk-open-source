@testable import FardeskClient
import FardeskModels
import FardeskTestDaemon
import Foundation
import Testing

struct CoordinatorClientTests {
    /// Holds with every daemon of major 4, whatever id its Coordinator has.
    @Test func whoeverAsksAgainStaysInTheSameChat() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            let before = try await api.coordinatorState()
            #expect(before.sessionId == nil)
            let asked = try await api.askCoordinator(prompt: "What needs me?")
            #expect(!asked.sessionId.isEmpty)
            #expect(try await api.coordinatorState().sessionId == asked.sessionId)
            #expect(try await api.askCoordinator(prompt: "And now?").sessionId == asked.sessionId)
        }
    }

    @Test(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
    func theChatHasOneIdThatTakesAlsoTheFirstMessage() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            _ = try await api.message(sessionID: SessionSummary.coordinatorID, text: "What needs me?", attachments: nil, clientMessageId: nil)
            let listed = try await api.sessions()
            #expect(listed.contains { $0.id == SessionSummary.coordinatorID })
            let asked = try await api.askCoordinator(prompt: "And now?")
            #expect(asked.sessionId == SessionSummary.coordinatorID)
        }
    }

    @Test(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
    func theMemoryIsReadALineIsDeletedAndEverythingIsForgotten() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            let memory = try await api.coordinatorMemory()
            #expect(memory.notes.isEmpty)
            let unknown = try await #require(throws: FardeskAPIError.self) { try await api.forgetCoordinatorNote(id: "n1") }
            #expect(unknown.status == 404)
            try await api.forgetCoordinator()
            let state = try await api.coordinatorState()
            #expect(state.sessionId == SessionSummary.coordinatorID, "the chat itself stays")
        }
    }

    @Test func stateWithoutATokenIsUnauthorized() async throws {
        try await TestDaemon.with { daemon in
            let error = try await #require(throws: FardeskAPIError.self) {
                _ = try await apiFor(daemon, token: nil).coordinatorState()
            }
            #expect(error.status == 401)
        }
    }
}
