import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #221: an ended Coordinator showed "Your turn" and refused every message. The hub's `GET /v1/coordinator` now says
/// the status; the screen shows the chat as stopped and a message goes through the Coordinator, which continues it.
@MainActor
struct CoordinatorEndTests {
    private static let coordinatorID = "coord"
    private static let lastChange = Date(timeIntervalSince1970: 1_800_000_000)

    private static func idle(updatedAt: Date = lastChange) throws -> SessionSummary {
        var session = try Fixtures.session("idleAuto", overriding: ["id": coordinatorID])
        session.updatedAt = updatedAt
        return session
    }

    @Test("A summary is marked ended only when the hub said so after its last change")
    func summaryRules() throws {
        let idle = try Self.idle()
        #expect(CoordinatorEnd.summary(idle, endedSeenAt: nil) == idle, "not known to have ended: unchanged")
        let ended = try #require(CoordinatorEnd.summary(idle, endedSeenAt: Self.lastChange.addingTimeInterval(60)))
        #expect(ended.status == .ended && ended.id == idle.id && ended.label == idle.label)
        #expect(SessionPresentation(session: ended, now: Self.lastChange).statusLabel != SessionPresentation.yourTurn)
        #expect(ComposerMode(session: ended) == .resume(label: "Resume to reply"))
        let runningAgain = try Self.idle(updatedAt: Self.lastChange.addingTimeInterval(3600))
        #expect(CoordinatorEnd.summary(runningAgain, endedSeenAt: Self.lastChange) == runningAgain, "a later change means it runs again")
        #expect(CoordinatorEnd.summary(nil, endedSeenAt: Self.lastChange) == nil)
    }

    @Test("The hub's answer is read tolerantly: no status from an older daemon, an unknown one stays unknown")
    func decode() throws {
        let decoder = FardeskJSON.makeDecoder()
        let older = try decoder.decode(CoordinatorState.self, from: Data(#"{"sessionId":"coord"}"#.utf8))
        #expect(older == CoordinatorState(sessionId: "coord") && older.status == nil)
        let ended = try decoder.decode(CoordinatorState.self, from: Data(#"{"sessionId":"coord","status":"ended"}"#.utf8))
        #expect(ended.status == .ended)
        let newer = try decoder.decode(CoordinatorState.self, from: Data(#"{"sessionId":"coord","status":"dreaming","more":1}"#.utf8))
        #expect(newer.status == .unknown)
        let none = try decoder.decode(CoordinatorState.self, from: Data(#"{"sessionId":null}"#.utf8))
        #expect(none.sessionId == nil && none.status == nil)
    }

    @Test("A failed send to the Coordinator says what happened in one short line, without the session id")
    func notSentLine() {
        let refused = FardeskAPIError.server(status: 409, response: ErrorResponse(error: ErrorBody(
            code: .conflict, message: "session 0b5c1a2e-0000-4000-8000-000000000000 cannot take messages from Fardesk (resume)")))
        #expect(CoordinatorEnd.notSentLine(for: refused) == CoordinatorEnd.hadStopped)
        let other = FardeskAPIError.server(status: 500, response: ErrorResponse(error: ErrorBody(code: .internal, message: "boom")))
        #expect(CoordinatorEnd.notSentLine(for: other) == CoordinatorEnd.couldNotTake)
        #expect(!CoordinatorEnd.hadStopped.contains("session") && !CoordinatorEnd.couldNotTake.contains("session"))
    }

    @Test("The Coordinator's screen shows it stopped once the hub says it ended, and runs again once it is asked")
    func modelFollowsTheHub() async throws {
        try await StoreSandbox.with { sandbox in
            let model = sandbox.hubModel(listing: [HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
            model.setCoordinatorSession(Self.coordinatorID)
            let ref = try #require(model.coordinatorRef)
            model.browsed[ref] = try Self.idle()
            #expect(model.sessionOrBrowsed(ref)?.status == .idle && !model.coordinatorHasEnded(ref))

            model.noteCoordinator(CoordinatorState(sessionId: Self.coordinatorID), at: Self.lastChange.addingTimeInterval(60))
            #expect(!model.coordinatorHasEnded(ref), "an older hub sends no status: nothing changes")

            model.noteCoordinator(CoordinatorState(sessionId: Self.coordinatorID, status: .ended), at: Self.lastChange.addingTimeInterval(60))
            #expect(model.sessionOrBrowsed(ref)?.status == .ended && model.coordinatorHasEnded(ref))
            let other = SessionRef(machineID: ref.machineID, sessionID: "other")
            #expect(!model.coordinatorHasEnded(other) && !model.isCoordinator(other))

            model.noteCoordinatorStarted(Self.coordinatorID)
            #expect(model.sessionOrBrowsed(ref)?.status == .idle && !model.coordinatorHasEnded(ref))

            model.noteCoordinator(CoordinatorState(sessionId: Self.coordinatorID, status: .ended))
            model.noteCoordinator(CoordinatorState(sessionId: Self.coordinatorID, status: .working))
            #expect(!model.coordinatorHasEnded(ref), "the hub says it runs again")
            model.stop()
        }
    }
}
