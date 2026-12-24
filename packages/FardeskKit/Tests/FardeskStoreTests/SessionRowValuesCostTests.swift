import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The cost of one list pass over 50 rows (what a section's body does on a tick or on another chat's change): with the
/// values kept it must cost a fraction of building them. Measured like every cost test (`CostMeasure`).
@MainActor
struct SessionRowValuesCostTests {
    private func rows() throws -> [(SessionRef, SessionSummary)] {
        let machine = UUID()
        let fixtures = SessionRowValuesTests.fixtureNames
        return try (0..<50).map { index in
            var session = try Fixtures.session(fixtures[index % fixtures.count], overriding: ["id": "chat-\(index)"])
            session.updatedAt = SessionRowValuesTests.now.addingTimeInterval(-Double(index) * 600 - 2)
            return (SessionRef(machineID: machine, sessionID: session.id), session)
        }
    }

    /// Seconds of one pass over `rows` on `values`.
    private func pass(_ rows: [(SessionRef, SessionSummary)], on values: SessionRowValues) -> Double {
        CostMeasure.seconds {
            for (ref, session) in rows {
                _ = values.value(for: ref, SessionRowInputs(session: session, look: SessionRowValuesTests.look, now: SessionRowValuesTests.now))
            }
        }
    }

    @Test func aPassOverKeptRowsCostsAFractionOfBuildingThem() throws {
        let rows = try rows()
        let warm = SessionRowValues()
        _ = pass(rows, on: warm)
        let (built, kept) = CostMeasure.fastest({ _ in pass(rows, on: SessionRowValues()) }, { _ in pass(rows, on: warm) })
        print("ROW-MEASURE a pass over 50 rows: built \(built * 1e6) us, kept \(kept * 1e6) us, ratio \(kept / built)")
        #expect(warm.builds == 50, "the kept passes built nothing")
        #expect(kept < built * 0.6, "a pass over kept rows must cost well under building them")
    }
}
