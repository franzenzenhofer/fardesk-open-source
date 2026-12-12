import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// R16 (#428): an older reading of the device list never undoes a newer one.
@MainActor
struct DeviceListingTests {
    private let studio = UUID()
    private let laptop = UUID()

    private func machine(_ id: UUID, _ name: String, devices: [String], problem: String? = nil) throws -> MachineDevices {
        MachineDevices(
            machineID: id, machineName: name, devices: try devices.map { try Self.device($0) }, problem: problem
        )
    }

    private static func device(_ id: String) throws -> AuthDevice {
        let json = #"{"id":"\#(id)","name":"Phone \#(id)","createdAt":"2026-11-16T10:42:00.000Z","lastSeenAt":null,"lastIp":null,"revoked":false,"current":false}"#
        return try FardeskJSON.makeDecoder().decode(AuthDevice.self, from: Data(json.utf8))
    }

    private func ids(_ listing: DeviceListing) -> [String] {
        listing.machines.flatMap { $0.devices.map(\.id) }
    }

    @Test func twoRevocationsWhoseReadingsFinishInReverseOrderNeverBringBackTheRevokedDevice() throws {
        var listing = DeviceListing()
        let first = listing.begin()
        let second = listing.begin()

        listing.apply(try machine(studio, "Studio", devices: ["keep"]), generation: second)
        listing.apply(try machine(studio, "Studio", devices: ["keep", "revoked"]), generation: first)

        #expect(ids(listing) == ["keep"], "the older snapshot arrived last and was ignored")
        let olderEnded = listing.finish(generation: first)
        #expect(!olderEnded && listing.isLoading, "the older reading does not end the loading")
        let newerEnded = listing.finish(generation: second)
        #expect(newerEnded)
        #expect(!listing.isLoading)
    }

    @Test func rowsAppearMachineByMachineAndAreSortedByName() throws {
        var listing = DeviceListing()
        let reading = listing.begin()
        listing.apply(try machine(studio, "Studio", devices: ["a"]), generation: reading)
        #expect(listing.isLoading && listing.machines.map(\.machineName) == ["Studio"], "the first answer shows at once")
        listing.apply(try machine(laptop, "Laptop", devices: ["b"]), generation: reading)
        #expect(listing.machines.map(\.machineName) == ["Laptop", "Studio"])
    }

    @Test func aMachineRemovedDuringAReadingLeavesAndItsLateRowsAreIgnored() throws {
        var listing = DeviceListing()
        let reading = listing.begin()
        listing.apply(try machine(laptop, "Laptop", devices: ["b"]), generation: reading)
        listing.prune(to: [studio])
        #expect(listing.machines.isEmpty, "its row leaves at once")

        listing.apply(try machine(laptop, "Laptop", devices: ["b"]), generation: reading)
        listing.apply(try machine(studio, "Studio", devices: ["a"]), generation: reading)

        #expect(listing.machines.map(\.machineName) == ["Studio"], "the late row of the removed machine is ignored")
    }

    @Test func aFailureOfTheCurrentReadingStaysVisibleAndAnOlderAnswerDoesNotHideIt() throws {
        var listing = DeviceListing()
        let first = listing.begin()
        let second = listing.begin()
        listing.apply(try machine(studio, "Studio", devices: [], problem: MachineDevices.unreachableProblem), generation: second)
        listing.apply(try machine(studio, "Studio", devices: ["a"]), generation: first)
        #expect(listing.machines.first?.problem == MachineDevices.unreachableProblem)
        #expect(ids(listing).isEmpty)
    }

    @Test func aSlowMachineDoesNotHoldBackTheOthersAndItsLateAnswerOfTheCurrentReadingCounts() throws {
        var listing = DeviceListing()
        let reading = listing.begin()
        listing.apply(try machine(laptop, "Laptop", devices: ["fast"]), generation: reading)
        #expect(listing.isLoading, "the slow machine is still being read")
        listing.apply(try machine(studio, "Studio", devices: ["slow"]), generation: reading)
        listing.finish(generation: reading)
        #expect(ids(listing).sorted() == ["fast", "slow"] && !listing.isLoading)
    }

    @Test func aCancelledReadingThatNeverFinishesLeavesTheNextOneInCharge() throws {
        var listing = DeviceListing()
        let cancelled = listing.begin()
        listing.apply(try machine(studio, "Studio", devices: ["old"]), generation: cancelled)
        let next = listing.begin()
        listing.finish(generation: cancelled)
        #expect(listing.isLoading, "the cancelled reading cannot end the loading of the next")
        listing.apply(try machine(studio, "Studio", devices: ["new"]), generation: next)
        listing.finish(generation: next)
        #expect(ids(listing) == ["new"] && !listing.isLoading)
    }

    @Test func aDuplicateTapStartsNoSecondRevocation() {
        var removal = OptimisticRemoval<String>()
        let first = removal.begin("device")
        let second = removal.begin("device")
        #expect(first)
        #expect(!second, "the row already left; the second tap does nothing")
    }

    @Test func aRejectedRevocationBringsTheRowBackWithItsLine() {
        var removal = OptimisticRemoval<String>()
        _ = removal.begin("device")
        removal.finish("device", done: false, refusal: "Studio did not sign out the device")
        #expect(!removal.isRemoved("device"))
        #expect(removal.failure?.text == "Studio did not sign out the device")
    }

    @Test func aRealMachineAndAnUnreachableOneShowUpInTheListing() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint, asleep) = try await sandbox.readyModelWithSleepingMachine(daemon)

                var listing = DeviceListing()
                let reading = listing.begin()
                for await machine in model.deviceUpdates() { listing.apply(machine, generation: reading) }
                listing.finish(generation: reading)

                let real = try #require(listing.machines.first { $0.machineID == endpoint.id })
                #expect(real.problem == nil)
                #expect(listing.machines.first { $0.machineID == asleep.id }?.problem == MachineDevices.unreachableProblem)
                #expect(!listing.isLoading)
                model.stop()
            }
        }
    }
}
