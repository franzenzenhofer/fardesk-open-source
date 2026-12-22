import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #489: the release versions the app and the daemon read alike. The cases are one file, read here and by
/// daemon/fardeskd/src/core/semver.test.ts.
struct VersionCorpusTests {
    private struct Cases: Decodable {
        struct Fleet: Decodable {
            let versions: [String]
            let newest: Int
        }

        let ascending: [[String]]
        let rejected: [String]
        let fleets: [Fleet]
    }

    private static func cases() throws -> Cases {
        try JSONDecoder().decode(Cases.self, from: Data(contentsOf: RepoPaths.fixtures.appending(path: "version-cases.json")))
    }

    @Test func ordersAndComparesEveryPairOfTheListInBothArgumentOrders() throws {
        let ranked = try Self.cases().ascending.enumerated().flatMap { rank, group in group.map { (text: $0, rank: rank) } }
        for a in ranked {
            for b in ranked {
                let left = try #require(SemanticVersion(a.text), "\(a.text)")
                let right = try #require(SemanticVersion(b.text), "\(b.text)")
                #expect((left < right) == (a.rank < b.rank), "\(a.text) < \(b.text)")
                #expect((left == right) == (a.rank == b.rank), "\(a.text) == \(b.text)")
                if a.rank == b.rank { #expect(left.hashValue == right.hashValue, "hash of \(a.text) and \(b.text)") }
            }
        }
    }

    @Test func refusesEveryRejectedText() throws {
        for text in try Self.cases().rejected {
            #expect(SemanticVersion(text) == nil, "\(text.debugDescription)")
        }
    }

    /// The daemon takes the first of the newest holders (`ranked` in update/updateAll.ts); so does the app.
    @Test func picksTheSameSourceOfAMixedFleetAsTheDaemon() throws {
        for fleet in try Self.cases().fleets {
            let machines = try fleet.versions.enumerated().map { index, version in
                var state = MachineState(endpoint: Fixtures.endpoint("M\(index)"))
                state.apply(.hello(machine: try Fixtures.machine(overriding: ["version": version]), sessions: []))
                return state
            }
            #expect(UpdatePlan(machines: machines).source?.id == machines[fleet.newest].id, "\(fleet.versions)")
        }
    }
}
