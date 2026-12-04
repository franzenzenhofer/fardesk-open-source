import FardeskModels
import Foundation
import Testing

/// SEC-04 (row 1.2 of round 16): the device list names who opened each device's pairing window (`pairedBy`), and a revoke
/// says how many devices went through the pairing chain (`chained`). An older daemon sends neither; an older app reads
/// both answers as before.
struct PairingChainContractTests {
    private func fixture(_ path: String) throws -> Data {
        try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: path))
    }

    private struct OlderRevokeResult: Decodable, Equatable {
        let revoked: Int
    }

    @Test func theListNamesWhoOpenedEachWindowAndLeavesTheUnknownEmpty() throws {
        let list = try FardeskJSON.makeDecoder().decode(AuthDeviceList.self, from: fixture("AuthDeviceList/withPairedBy.json"))
        #expect(list.devices.map(\.pairedBy) == ["master", nil, "dev_01"])
    }

    @Test func anOlderDaemonsListHasNoOpener() throws {
        let list = try FardeskJSON.makeDecoder().decode(AuthDeviceList.self, from: fixture("AuthDeviceList/mixed.json"))
        #expect(list.devices.allSatisfy { $0.pairedBy == nil })
    }

    @Test func aRevokeSaysHowManyWentThroughTheChainAndAnOlderDaemonsDoesNot() throws {
        let decoder = FardeskJSON.makeDecoder()
        let chain = try decoder.decode(RevokeResult.self, from: fixture("RevokeResult/withChain.json"))
        #expect(chain.revoked == 3 && chain.chained == 2)
        let older = try decoder.decode(RevokeResult.self, from: fixture("RevokeResult/two.json"))
        #expect(older.revoked == 2 && older.chained == nil)
    }

    @Test func anOlderAppReadsTheRevokeAsBefore() throws {
        let older = try JSONDecoder().decode(OlderRevokeResult.self, from: fixture("RevokeResult/withChain.json"))
        #expect(older == OlderRevokeResult(revoked: 3))
    }

    @Test func aValueThisBuildCannotReadIsNoneAndNeverFailsTheAnswer() throws {
        let result = try JSONDecoder().decode(RevokeResult.self, from: Data(#"{"revoked":1,"chained":"two"}"#.utf8))
        #expect(result.revoked == 1 && result.chained == nil)
        let device = #"{"id":"d","name":"n","createdAt":"2026-12-01T08:00:00.000Z","lastSeenAt":null,"lastIp":null,"revoked":false,"current":false,"pairedBy":7}"#
        let list = try FardeskJSON.makeDecoder().decode(AuthDeviceList.self, from: Data(#"{"devices":[\#(device)]}"#.utf8))
        #expect(list.devices.first?.pairedBy == nil)
    }
}
