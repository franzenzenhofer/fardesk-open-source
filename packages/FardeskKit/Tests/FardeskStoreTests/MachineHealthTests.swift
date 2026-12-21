import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct MachineHealthTests {
    @Test func noHealthOrNoProblemsShowsNothing() {
        #expect(MachineHealthPresentation(nil) == nil)
        #expect(MachineHealthPresentation(MachineHealth(homesWithoutHooks: [], unreadableSessions: 0)) == nil)
    }

    @Test func homesWithoutHooksAreNamedAndOfferRepair() throws {
        let shown = try #require(MachineHealthPresentation(MachineHealth(homesWithoutHooks: [".claude", "team"], unreadableSessions: 0)))
        #expect(shown.hooksLine == "Approvals from .claude, team do not reach this phone.")
        #expect(shown.unreadableLine == nil && shown.offersRepair)
    }

    @Test func unreadableSessionsOfferRepairToo() throws {
        let shown = try #require(MachineHealthPresentation(MachineHealth(homesWithoutHooks: [], unreadableSessions: 1)))
        #expect(shown.offersRepair, "unreadable sessions can be repaired through the Fix it route")
    }

    @Test func unreadableSessionsUseTheRightNumber() throws {
        let one = try #require(MachineHealthPresentation(MachineHealth(homesWithoutHooks: [], unreadableSessions: 1)))
        #expect(one.unreadableLine == "1 chat could not be read.")
        let many = try #require(MachineHealthPresentation(MachineHealth(homesWithoutHooks: [], unreadableSessions: 3)))
        #expect(many.unreadableLine == "3 chats could not be read.")
    }

    @Test func aRepairAnswerReplacesTheMachinesHealth() throws {
        let machine = try Fixtures.machine("hooksMissing")
        #expect(machine.health?.homesWithoutHooks == ["team"])
        let repaired = machine.withHealth(MachineHealth(homesWithoutHooks: [], unreadableSessions: 2))
        #expect(repaired.health?.homesWithoutHooks == [] && repaired.name == machine.name && repaired.features == machine.features)
    }
}
