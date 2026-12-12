import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Settings > This device, "Paired since": one row per machine, also when two machines carry the same name.
struct PairedSinceTests {
    private func machine(_ name: String, id: UUID, pairedOn day: Int) throws -> MachineDevices {
        let device = #"{"id":"d","name":"Laptop","createdAt":"2026-12-\#(String(format: "%02d", day))T08:00:00.000Z","lastSeenAt":null,"lastIp":null,"revoked":false,"current":true}"#
        let list = try FardeskJSON.makeDecoder().decode(AuthDeviceList.self, from: Data(#"{"devices":[\#(device)]}"#.utf8))
        return MachineDevices(machineID: id, machineName: name, devices: list.devices, problem: nil)
    }

    @Test func twoMachinesWithTheSameNameKeepTwoRows() throws {
        var paired = PairedSince()
        paired.apply(try machine("Studio", id: UUID(), pairedOn: 1))
        paired.apply(try machine("Studio", id: UUID(), pairedOn: 2))
        #expect(paired.rows.count == 2, "a second machine called Studio must not replace the first")
        #expect(Set(paired.rows.map(\.id)).count == 2, "each row has its own id")
    }

    @Test func aMachineThatAnswersAgainReplacesItsOwnRow() throws {
        var paired = PairedSince()
        let id = UUID()
        paired.apply(try machine("Studio", id: id, pairedOn: 1))
        paired.apply(try machine("Laptop", id: UUID(), pairedOn: 3))
        paired.apply(try machine("Studio", id: id, pairedOn: 2))
        #expect(paired.rows.map(\.machine) == ["Laptop", "Studio"], "sorted by name, one row per machine")
    }
}
