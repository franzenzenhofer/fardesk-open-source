import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// M40: Allow from a notification decides a safe request, but a destructive one only opens the chat, where the card asks.
@MainActor
struct NotificationAllowTests {
    private func permission(destructive: Bool) throws -> Activity {
        let json = """
        {"kind":"permission","id":"p","ts":"2027-01-15T08:00:00.000Z","requestId":"p1","tool":"Bash","title":"Run it",
         "summary":"rm -rf build","cwd":"/x","destructive":\(destructive),"state":"pending"}
        """
        return try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func answerAttempts(_ model: AppModel) -> Int {
        model.configuration.telemetry.pending.filter { $0.area == "answer the permission request" }.count
    }

    private func allowFromNotification(destructive: Bool) async throws -> (opened: SessionRef?, attempts: Int, hidden: Bool) {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let ref = SessionRef(machineID: machines[0].id, sessionID: "s1")
            model.apply(.activity(sessionId: "s1", activity: try permission(destructive: destructive)), from: machines[0].id)
            let target = PushTarget(machine: "Studio", sessionID: "s1", requestID: "p1")
            let opened = await model.handle(.decide(.allow, target))
            let result = (opened, answerAttempts(model), model.feeds.feed(for: ref).hasAnsweredRequests)
            model.stop()
            return result
        }
    }

    @Test func allowOnADestructiveRequestOnlyOpensTheChat() async throws {
        let result = try await allowFromNotification(destructive: true)
        #expect(result.opened?.sessionID == "s1", "the chat opens, the card asks there")
        #expect(result.attempts == 0 && !result.hidden, "nothing was sent to the machine and the card stays")
    }

    @Test func holdsForConfirmationNamesOnlyAllowOnADestructiveRequest() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            model.apply(.activity(sessionId: "s1", activity: try permission(destructive: true)), from: machines[0].id)
            let target = PushTarget(machine: "Studio", sessionID: "s1", requestID: "p1")
            #expect(await model.holdsForConfirmation(.decide(.allow, target)))
            #expect(await !model.holdsForConfirmation(.decide(.deny, target)), "Deny always decides")
            #expect(await !model.holdsForConfirmation(.open(target)))
            model.stop()
        }
    }

    @Test func allowOnASafeRequestStillDecidesFromTheNotification() async throws {
        let result = try await allowFromNotification(destructive: false)
        #expect(result.opened?.sessionID == "s1")
        #expect(result.attempts > 0, "the answer was sent (the machine is dead, so it failed: that is the proof it was tried)")
    }
}
