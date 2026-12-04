import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #112: a request notification leaves the screen when the request is resolved, whether the daemon's quiet "resolved"
/// push or the chat's own live stream says so; tapping a push opens the chat of its request. The notification center
/// itself is the app target's (`DeliveredNotifications`); the decisions are these pure functions.
struct PushWithdrawalTests {
    private let target = ["machine": "m1", "sessionId": "s1", "requestId": "r1"]

    @Test func aResolvedPayloadNamesTheRequestItWithdraws() {
        #expect(PushWithdrawal.requestID(resolvedPush: target.merging(["kind": "resolved"]) { $1 }) == "r1")
        #expect(PushWithdrawal.requestID(resolvedPush: target.merging(["kind": "request"]) { $1 }) == nil)
        #expect(PushWithdrawal.requestID(resolvedPush: ["kind": "resolved"]) == nil, "a withdrawal without a request id withdraws nothing")
        #expect(PushWithdrawal.requestID(resolvedPush: target) == nil)
    }

    @Test func aStreamRowThatResolvesARequestWithdrawsItAndAWaitingRowDoesNot() throws {
        for resolved in ["permissionAllowed", "permissionExpired", "permissionDeniedDestructive", "questionAnswered", "questionExpired"] {
            let activity = try Fixtures.activity(resolved)
            #expect(PushWithdrawal.requestID(resolvedBy: activity) == activity.requestID && activity.requestID != nil, "\(resolved)")
        }
        for waiting in ["permissionPending", "questionPending", "permissionAtComputerTypable", "permissionAtComputerOnly", "questionAtComputerTypable", "questionAtComputerOnly", "assistant"] {
            #expect(PushWithdrawal.requestID(resolvedBy: try Fixtures.activity(waiting)) == nil, "\(waiting)")
        }
    }

    @Test func onlyTheDeliveredNotificationsOfThatRequestGoAndTheWithdrawalItselfStays() {
        let delivered = [
            PushWithdrawal.Delivered(identifier: "n1", requestID: "r1"),
            PushWithdrawal.Delivered(identifier: "n2", requestID: "r2"),
            PushWithdrawal.Delivered(identifier: "n3", requestID: "r1"),
            PushWithdrawal.Delivered(identifier: "n4", requestID: nil),
        ]
        #expect(PushWithdrawal.staleIdentifiers(of: "r1", in: delivered) == ["n1", "n3"])
        #expect(PushWithdrawal.staleIdentifiers(of: "r1", in: delivered, keeping: "n3") == ["n1"])
        #expect(PushWithdrawal.staleIdentifiers(of: "r9", in: delivered).isEmpty)
    }

    @Test func tappingAPushOpensTheChatOfItsRequest() {
        let tapped = PushAction.parse(actionIdentifier: PushAction.defaultActionIdentifier, userInfo: target, text: nil)
        #expect(tapped == .open(PushTarget(machine: "m1", sessionID: "s1", requestID: "r1")))
        let done = PushAction.parse(actionIdentifier: PushAction.defaultActionIdentifier, userInfo: ["machine": "m1", "sessionId": "s1"], text: nil)
        #expect(done == .open(PushTarget(machine: "m1", sessionID: "s1", requestID: nil)), "a done or ended push has no card: the chat opens at its end")
    }

    @MainActor
    @Test func theModelReportsEveryLiveRowThatResolvesARequest() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            var resolved: [String] = []
            model.onRequestResolved = { resolved.append($0) }
            let ref = SessionRef(machineID: endpoint.id, sessionID: "sess_7f3a91")
            let pending = try Fixtures.activity("permissionPending")
            let allowed = try Fixtures.activity("permissionAllowed")
            model.apply(.activity(sessionId: ref.sessionID, activity: pending), from: endpoint.id)
            #expect(resolved.isEmpty, "a request that waits is not resolved")
            model.apply(.activity(sessionId: ref.sessionID, activity: allowed), from: endpoint.id)
            #expect(resolved == [try #require(allowed.requestID)])
        }
    }
}
