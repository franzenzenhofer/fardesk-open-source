@testable import FardeskStore
import Foundation
import Testing

/// The row being read: which row is taken before a render lands, and where the screen goes after its layout.
/// Rows are 100 pt tall and 16 pt apart (u0 at 16, a1 at 132, s2 at 248, u3 at 364, a4 at 480, s5 at 596).
struct FeedAnchorTests {
    private typealias A = FeedAnchorFixtures
    private typealias F = FeedRowFixtures

    private struct Case {
        let name: String
        let new: [FeedBlock]
        var load = FeedLoadRequest.samePlace()
        var screen = (top: 200.0, bottom: 500.0)
        /// The heights of rows that are not 100 pt after the new layout.
        var heights: [String: Double] = [:]
        var framesBefore = A.frames(of: A.base)
        /// The row taken, and the screen's top after the new layout; nil for no row.
        let anchor: String?
        var offset: Double?
    }

    @Test func theRowBeingReadStaysWhereItIs() throws {
        let rows = F.blocks(6)
        let cases: [Case] = [
            Case(name: "older rows above: the first row on screen, moved down by three rows", new: F.blocks(3, from: 90) + rows, load: .older, anchor: "a1", offset: 548),
            Case(name: "a row above the anchor grows: the last row on screen, moved down by the growth", new: A.changing("a1", in: rows), heights: ["a1": 150], anchor: "a4", offset: 250),
            Case(name: "a row above is removed: the screen goes up by one row", new: Array(rows.dropFirst()), anchor: "a4", offset: 84),
            Case(name: "the last row on screen is removed: the one above it", new: rows.filter { $0.id != "a4" }, anchor: "u3", offset: 200),
            Case(name: "the last row on screen changed, the one above did not: that one", new: A.changing("a4", in: rows), heights: ["a4": 300], anchor: "u3", offset: 200),
            Case(name: "the anchor itself grows: its top stays", new: A.changing("a4", in: rows), screen: (500, 560), heights: ["a4": 300], anchor: "a4", offset: 500),
            Case(name: "a new row at the end moves nothing", new: rows + F.blocks(1, from: 6), anchor: "a4", offset: 200),
            Case(name: "no row on screen has a frame", new: rows, framesBefore: [:], anchor: nil),
            Case(name: "the screen shows no row (the cards below them)", new: rows, screen: (700, 900), anchor: nil),
        ]
        for test in cases {
            let new = A.render(test.new, load: test.load, over: A.base)
            let edge = try #require(FeedAnchor.edge(for: test.load))
            let anchor = FeedAnchor.choose(
                from: edge, shown: A.base.items, frames: test.framesBefore, screenTop: test.screen.top, screenBottom: test.screen.bottom, new: new
            )
            #expect(anchor?.id == test.anchor, "\(test.name)")
            guard let anchor, let after = A.frames(of: new, heights: test.heights)[anchor.id] else { continue }
            #expect(anchor.offset(rowTop: after.top) == test.offset, "\(test.name)")
        }
    }

    /// Older rows anchor from the top, everything else from the bottom; a load that goes somewhere takes no row.
    @Test func theLoadSaysTheEdge() {
        let cases: [(FeedLoadRequest, FeedAnchor.Edge?)] = [
            (.older, .top), (.samePlace(), .bottom), (.newest, .bottom), (.send, nil), (.open, nil), (.jump(to: "a1"), nil),
            (FeedLoadRequest.older.merged(with: .samePlace(["x"])), .top), (FeedLoadRequest(kind: .older), .top),
        ]
        for (load, edge) in cases { #expect(FeedAnchor.edge(for: load) == edge, "\(load)") }
    }

    /// A message in flight is never the anchor: the row above it is taken.
    @Test func aMessageInFlightIsNoAnchor() throws {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        _ = outbox.add(OutgoingMessage(text: "sent words"), to: ref, kind: .reply, at: F.start)
        let placement = PendingPlacement(outbox.pending(for: ref), in: SessionFeed())
        let shown = FeedItems.make(F.input(F.blocks(6), placement: placement), style: F.style, previous: nil) { _ in [] }
        let bubble = try #require(shown.items.last)
        #expect(bubble.pendingMessage != nil)
        let new = A.render(F.blocks(6), over: shown)
        let frames = A.frames(of: shown)
        let screen = try #require(frames[bubble.id])
        let anchor = FeedAnchor.choose(from: .bottom, shown: shown.items, frames: frames, screenTop: screen.top - 50, screenBottom: screen.bottom, new: new)
        #expect(anchor?.id == "s5")
    }
}
