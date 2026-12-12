import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// SAM-11: a pause that some machines did not take says which ones, so a machine that keeps pushing is no surprise.
@MainActor
struct PauseNotificationsTests {
    @Test func aPauseNamesTheMachinesThatDidNotTakeIt() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint, _) = try await sandbox.readyModelWithSleepingMachine(daemon)

                #expect(await model.pauseNotifications(minutes: 60), "the answering machine took it")
                #expect(try model.state.machine(id: endpoint.id).pausedUntil != nil)
                let notice = try #require(model.notices[.list])
                #expect(notice.state == .failed)
                #expect(notice.text == "Could not change the notifications on Laptop")
                model.stop()
            }
        }
    }
}
