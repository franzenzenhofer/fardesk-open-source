import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Observation
import Testing

/// The cost of one streamed row through the `FeedStore` (what the app really calls): it must not grow with the feed,
/// and a row that changes nothing must wake nobody. Measured like every cost test (`CostMeasure`).
@MainActor
struct FeedStoreCostTests {
    private func store(holding count: Int, ref: SessionRef) throws -> FeedStore {
        let store = FeedStore()
        let snapshot = try SessionFeedCostTests.feed(of: count).snapshot(limit: count)
        store.restore(snapshot, for: ref)
        return store
    }

    /// Puts one new newest row per sample into a store that holds `count` rows; gives the seconds of each.
    private func oneMoreRow(onFeedOf count: Int) throws -> (_ sample: Int) -> Double {
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let store = try store(holding: count, ref: ref)
        let fresh = try SessionFeedCostTests.rows(CostMeasure.samples, from: count)
        return { sample in CostMeasure.seconds { store.upsert(fresh[sample], for: ref) } }
    }

    @Test func oneStreamedRowCostsTheSameThroughTheStoreOnALongFeedAsOnAShortOne() throws {
        let (short, long) = CostMeasure.fastest(try oneMoreRow(onFeedOf: 200), try oneMoreRow(onFeedOf: 2000))
        print("STORE-MEASURE one streamed row: 200 rows \(short * 1e6) us, 2000 rows \(long * 1e6) us, ratio \(long / short)")
        #expect(long < short * 4, "10 times the rows must not cost more than 4 times as much")
    }

    @Test func aRowThatChangesNothingWakesNobodyAndANewRowWakesTheOpenScreenOnce() throws {
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let store = try store(holding: 50, ref: ref)
        let same = try #require(store.feed(for: ref).activities.last)
        let woken = ChangeCounter()
        withObservationTracking { _ = store.box(for: ref).feed } onChange: { woken.bump() }
        #expect(!store.upsert(same, for: ref))
        #expect(woken.value == 0, "an unchanged row wakes nobody")
        let fresh = try SessionFeedCostTests.rows(1, from: 50)[0]
        #expect(store.upsert(fresh, for: ref))
        #expect(woken.value == 1)
        #expect(store.feed(for: ref).activities.last?.id == fresh.id)
    }
}
