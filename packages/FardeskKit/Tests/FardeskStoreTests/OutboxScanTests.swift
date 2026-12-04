import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Reconciling a message in flight must look at the newest rows only: a long chat costs no more than a short one.
struct OutboxScanTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s")
    private let sentAt = Date(timeIntervalSince1970: 1_800_000_000)

    /// `count` older user rows, one second apart, ending a minute before the message was sent.
    private func history(_ count: Int) throws -> [Activity] {
        try (0..<count).map { index in
            try Fixtures.userRow("filler \(index)", id: "old-\(index)", at: sentAt.addingTimeInterval(Double(index - count - 60)))
        }
    }

    private func outbox(_ text: String = "hello there") -> (Outbox, UUID) {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: text), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, .sent)
        return (outbox, id)
    }

    @Test func theArrivingRowIsFoundOnAFiveThousandRowFeedAndAnOldRowWithTheSameWordsIsNot() throws {
        var rows = try history(5000)
        rows.insert(try Fixtures.userRow("hello there", id: "same-words-long-ago", at: sentAt.addingTimeInterval(-3600)), at: 100)
        rows.append(try Fixtures.userRow("hello there", id: "arrived", at: sentAt.addingTimeInterval(2)))
        var (outbox, id) = outbox()
        outbox.reconcile(ref, rows: rows)
        #expect(outbox.message(id) == nil)
        #expect(outbox.isDelivered(rowID: "arrived") && !outbox.isDelivered(rowID: "same-words-long-ago"))
    }

    @Test func ofTwoRowsWithTheWordsInsideTheClockSkewTheOlderOneStillWins() throws {
        var rows = try history(3000)
        rows.append(try Fixtures.userRow("hello there", id: "just-before", at: sentAt.addingTimeInterval(-Outbox.clockSkew + 5)))
        rows.append(try Fixtures.userRow("hello there", id: "after", at: sentAt.addingTimeInterval(3)))
        var (outbox, _) = outbox()
        outbox.reconcile(ref, rows: rows)
        #expect(outbox.isDelivered(rowID: "just-before") && !outbox.isDelivered(rowID: "after"))
    }

    /// Median seconds of a reconcile that finds nothing, on a feed of `count` rows.
    private func reconcileCost(onFeedOf count: Int) throws -> Double {
        let rows = try history(count)
        let times = (0..<25).map { _ -> Double in
            var (outbox, _) = outbox("no row says this")
            return SessionFeedCostTests.seconds { outbox.reconcile(ref, rows: rows) }
        }
        return times.sorted()[times.count / 2]
    }

    @Test func aMessageInFlightCostsTheSameOnALongFeedAsOnAShortOne() throws {
        let short = try reconcileCost(onFeedOf: 200)
        let long = try reconcileCost(onFeedOf: 5000)
        print("OUTBOX-MEASURE reconcile: 200 rows \(short * 1e6) us, 5000 rows \(long * 1e6) us, ratio \(long / short)")
        #expect(long < max(short * 4, 0.00005), "25 times the rows must not cost more than 4 times as much")
    }

    @Test func theKnownUserRowsAreOnlyTheOnesThatCouldBeTheMessage() throws {
        let rows = try history(500) + [try Fixtures.userRow("recent", id: "recent", at: sentAt.addingTimeInterval(-10))]
        let known = Outbox.userRowIDs(in: rows, newerThan: sentAt.addingTimeInterval(-Outbox.clockSkew))
        #expect(known == ["recent"], "an older row cannot be this message arriving, so it need not be remembered")
    }
}
