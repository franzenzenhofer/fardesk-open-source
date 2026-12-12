import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// R17 (#429): the bell is computed from the machines that are listed now, never from a value kept from an older answer.
@MainActor
struct PauseBellTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    /// What the toolbar and its accessibility label show at `now`.
    private func bell(_ model: AppModel, at time: Date) -> String? {
        PausePresentation.label(in: model.state, now: time, calendar: calendar)
    }

    private func twoMachineHubModel(_ sandbox: StoreSandbox) -> (AppModel, UUID, UUID) {
        let model = sandbox.hubModel(
            listing: [HubMachine(name: "Aaa", online: true), HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed"
        )
        return (model, HubIdentity.machineID(name: "Aaa"), HubIdentity.machineID(name: "Zed"))
    }

    private func hubWithout(_ names: [String]) -> HubState {
        HubState(hub: "Zed", checkedAt: Date(), machines: names.map { HubMachine(name: $0, online: true, hub: $0 == "Zed") })
    }

    @Test func removingTheOnlyPausedMachineDirectlyShowsAnUnpausedBellAtOnce() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, paused, _) = try await sandbox.readyModelWithSleepingMachine(daemon)
                #expect(await model.pauseNotifications(minutes: 60))
                #expect(bell(model, at: Date()) != nil, "the answering machine took the pause")

                model.removeMachine(id: paused.id)

                #expect(bell(model, at: Date()) == nil, "the one machine left was never paused")
                model.stop()
            }
        }
    }

    @Test func aHubMembershipChangeThatDropsThePausedMachineShowsAnUnpausedBellAtOnce() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, leaving, _) = twoMachineHubModel(sandbox)
            model.setPause(now.addingTimeInterval(3_600), on: leaving)
            #expect(bell(model, at: now) == "Paused until 09:00")

            model.applyHub(hubWithout(["Zed"]))

            #expect(bell(model, at: now) == nil)
            model.stop()
        }
    }

    /// Two paused machines (the earlier on Zed, the later on Aaa), then the hub lists Zed only: the later one left.
    private func afterTheLaterOfTwoPausesLeft(_ sandbox: StoreSandbox) -> (model: AppModel, early: UUID) {
        let (model, late, early) = twoMachineHubModel(sandbox)
        model.setPause(now.addingTimeInterval(1_800), on: early)
        model.setPause(now.addingTimeInterval(7_200), on: late)
        model.applyHub(hubWithout(["Zed"]))
        return (model, early)
    }

    @Test func removingTheLaterOfTwoPausesShowsTheEarlierDeadlineAndItEndsWithoutAnAnswer() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _) = afterTheLaterOfTwoPausesLeft(sandbox)
            #expect(bell(model, at: now) == "Paused until 08:30", "only the earlier deadline is left")
            #expect(bell(model, at: now.addingTimeInterval(1_801)) == nil, "it ends by the clock, no new answer needed")
            model.stop()
        }
    }

    @Test func anUnchangedAnswerFromARemainingMachineLeavesTheBellAsItIs() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, early) = afterTheLaterOfTwoPausesLeft(sandbox)
            model.setPause(now.addingTimeInterval(1_800), on: early)
            #expect(bell(model, at: now) == "Paused until 08:30")
            model.stop()
        }
    }

    @Test func anEmptyFleetAndALogoutShowNoPause() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, early, _) = twoMachineHubModel(sandbox)
            model.setPause(now.addingTimeInterval(1_800), on: early)
            model.applyHub(hubWithout([]))
            #expect(bell(model, at: now) == nil, "an empty fleet")

            let (second, other, _) = twoMachineHubModel(sandbox)
            second.setPause(now.addingTimeInterval(1_800), on: other)
            second.wipeEverything(reason: nil)
            #expect(bell(second, at: now) == nil, "after the logout wipe")
            model.stop()
            second.stop()
        }
    }

    @Test func theLabelFollowsTheVisibleState() {
        let paused = now.addingTimeInterval(3_600)
        #expect(PausePresentation.label(pausedUntil: paused, now: now, calendar: calendar) == "Paused until 09:00")
        #expect(PausePresentation.label(pausedUntil: paused, now: paused, calendar: calendar) == nil, "at the deadline it is over")
        #expect(PausePresentation.label(pausedUntil: nil, now: now, calendar: calendar) == nil)
    }
}
