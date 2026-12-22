import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

/// #455: one catch-up read per chat at a time, and at most one more for the triggers that came while it ran.
@MainActor
struct CatchUpOnceTests {
    private static let chat = "s1"

    /// A computer whose chat is empty at the first read and holds rows from the second read on.
    private static func computer() throws -> LateAnswerServer {
        let rows = try Fixtures.data("ActivityPage", "everyActivityKind")
        return try LateAnswerServer.machine(sessions: Data("[]".utf8)) { request in
            request.path.contains("/activity") ? LateAnswerServer.json(rows) : nil
        }
    }

    private static let emptyPage = LateAnswerServer.json(#"{"items":[],"nextBefore":null}"#)

    private func reads(_ server: LateAnswerServer) -> Int {
        server.requests.filter { $0.path.contains("/activity") }.count
    }

    /// Runs `body` with a chat that is open and whose first catch-up read waits for `server.release()`.
    private func withHeldCatchUp(
        _ answer: LocalHTTPResponse, _ body: (AppModel, SessionRef, LateAnswerServer) async throws -> Void
    ) async throws {
        let server = try Self.computer()
        try await server.asStudio { model, endpoint in
            let ref = SessionRef(machineID: endpoint.id, sessionID: Self.chat)
            model.feeds.markOpened(ref)
            server.hold({ $0.path.contains("/activity") }, answering: answer)
            model.catchUpOpenChats(on: endpoint.id)
            #expect(try await server.waitUntilHeld(), "the catch-up read reached the computer")
            try await body(model, ref, server)
        }
    }

    private func settle() async throws {
        try await Task.sleep(for: .milliseconds(150))
    }

    @Test func aBurstOfTriggersKeepsOneReadOutAndAddsOneFollowUp() async throws {
        try await withHeldCatchUp(Self.emptyPage) { model, ref, server in
            for _ in 0..<5 { model.catchUpOpenChats(on: ref.machineID) }
            try await settle()
            #expect(reads(server) == 1, "only one read is on its way")
            server.release()
            try await eventually("the rows of the follow-up", timeout: .seconds(5), every: .milliseconds(5)) {
                !model.feeds.feed(for: ref).activities.isEmpty
            }
            try await settle()
            #expect(reads(server) == 2, "one follow-up for the whole burst")
            let ids = model.feeds.feed(for: ref).activities.map(\.id)
            #expect(Set(ids).count == ids.count, "each row once")
        }
    }

    @Test func aFailedReadFreesTheChatForTheNextTrigger() async throws {
        let failure = LateAnswerServer.json(#"{"error":{"code":"internal","message":"no"}}"#, status: "500 Internal Server Error")
        try await withHeldCatchUp(failure) { model, ref, server in
            server.release()
            try await settle()
            #expect(reads(server) == 1, "a failure alone asks for nothing more")
            model.catchUpOpenChats(on: ref.machineID)
            try await eventually("the rows of the next read", timeout: .seconds(5), every: .milliseconds(5)) {
                !model.feeds.feed(for: ref).activities.isEmpty
            }
            #expect(reads(server) == 2)
        }
    }

    @Test func aComputerForgottenDuringTheReadGetsNoFollowUp() async throws {
        try await withHeldCatchUp(Self.emptyPage) { model, ref, server in
            model.catchUpOpenChats(on: ref.machineID)
            model.removeMachine(id: ref.machineID)
            server.release()
            try await settle()
            #expect(reads(server) == 1 && model.feeds.boxCount == 0)
        }
    }
}
