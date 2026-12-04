import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The gate in front of the feed: a render waits while the owner's hand is busy, the newest one wins, it lands on the
/// event that frees the hand, and the owner's own message or a request for him never waits.
struct FeedLandingTests {
    private typealias F = FeedRowFixtures
    private let now = Date(timeIntervalSince1970: 1_000)
    private let menu = FeedHold.menu("bubble")

    private func render(
        _ count: Int, version: Int, load: FeedLoadRequest = .samePlace(), pending: [PendingMessage] = [], requests: FeedRequests = .none
    ) -> FeedRender {
        let input = FeedInput(
            version: version, blocks: F.blocks(count), canLoadMore: true, hasActivities: count > 0,
            outbox: FeedInput.OutboxFacts(placement: PendingPlacement(pending, in: SessionFeed()), delivered: []), requests: requests
        )
        var made = FeedItems.make(input, style: F.style, previous: nil) { _ in [] }
        made.load = load
        return made
    }

    private enum Event {
        case begin(FeedHold)
        case end(FeedHold)
        case offer(FeedRender)
        case due
    }

    private struct Case {
        let name: String
        let events: [Event]
        /// The versions that landed, in order.
        let landed: [Int]
        var holding = false
    }

    @Test func rendersLandWhenTheHandIsFree() throws {
        let shown = render(6, version: 1)
        let sent = try sentMessage()
        let request = try #require(try Fixtures.activities().first { $0.isPendingRequest })
        let asks = FeedRequests(pending: [request], atComputer: [], hasAnswered: false)
        let keyboard = FeedHold.keyboard
        let cases: [Case] = [
            Case(name: "nothing holds", events: [.offer(render(7, version: 2))], landed: [2]),
            Case(name: "a menu holds, its close lands it", events: [.begin(menu), .offer(render(7, version: 2)), .end(menu)], landed: [2]),
            Case(
                name: "the newest held render wins", events: [.begin(menu), .offer(render(7, version: 2)), .offer(render(8, version: 3)), .end(menu)],
                landed: [3]
            ),
            Case(
                name: "it waits for the last reason",
                events: [.begin(menu), .begin(keyboard), .offer(render(7, version: 2)), .end(menu)], landed: [], holding: true
            ),
            Case(
                name: "the last reason lands it",
                events: [.begin(menu), .begin(keyboard), .offer(render(7, version: 2)), .end(menu), .end(keyboard)], landed: [2]
            ),
            Case(name: "an end that comes twice", events: [.begin(menu), .end(menu), .end(menu), .offer(render(7, version: 2))], landed: [2]),
            Case(name: "an end of nothing that began", events: [.end(.drag("row")), .offer(render(7, version: 2))], landed: [2]),
            Case(name: "a hand busy with nothing waiting", events: [.begin(.drag("row")), .end(.drag("row"))], landed: []),
            Case(
                name: "the owner's own message passes, with what waited",
                events: [.begin(keyboard), .offer(render(7, version: 2)), .offer(render(7, version: 2, pending: [sent]))], landed: [2], holding: true
            ),
            Case(name: "a request for him passes", events: [.begin(menu), .offer(render(6, version: 2, requests: asks))], landed: [2], holding: true),
            Case(name: "the longest wait passed", events: [.begin(menu), .offer(render(7, version: 2)), .due], landed: [2]),
            Case(name: "nothing waits at the deadline", events: [.begin(menu), .due], landed: [], holding: true),
        ]
        play(cases, over: shown)
    }

    /// Plays each case's events on a new gate over `shown` (one tenth of a second apart) and checks what landed.
    private func play(_ cases: [Case], over shown: FeedRender) {
        for test in cases {
            var landing = FeedLanding()
            var landed: [Int] = []
            for (step, event) in test.events.enumerated() {
                let at = now.addingTimeInterval(Double(step) * 0.1)
                var free: FeedRender?
                switch event {
                case .begin(let hold): landing.began(hold, at: at)
                case .end(let hold): free = landing.ended(hold)
                case .offer(let new): free = landing.offer(new, over: shown, now: at)
                case .due: free = landing.due()
                }
                if let free { landed.append(free.version) }
            }
            #expect(landed == test.landed, "\(test.name)")
            #expect(landing.isHolding == test.holding, "\(test.name)")
            #expect(landing.held == nil || test.landed.isEmpty, "\(test.name): nothing waits after a landing")
        }
    }

    /// The render that lands answers every load held before it: it is the first to show their rows.
    @Test func theLandingRenderAnswersEveryHeldLoad() throws {
        var landing = FeedLanding()
        landing.began(menu, at: now)
        #expect(landing.offer(render(9, version: 2, load: .older), over: render(6, version: 1), now: now) == nil)
        #expect(landing.offer(render(10, version: 3, load: .samePlace(["u9"])), over: render(6, version: 1), now: now) == nil)
        let free = landing.ended(menu)
        let landed = try #require(free)
        #expect(landed.version == 3 && landed.load == FeedLoadRequest(kind: .older, scroll: .keepPlace, ids: ["u9"]))
    }

    /// At the deadline the reasons that held since before the waiting render are taken as missed; one that began
    /// later holds the next render again.
    @Test func theDeadlineForgetsTheReasonsThatMadeItWait() {
        var landing = FeedLanding()
        landing.began(.keyboard, at: now)
        _ = landing.offer(render(7, version: 2), over: render(6, version: 1), now: now.addingTimeInterval(0.1))
        landing.began(menu, at: now.addingTimeInterval(0.5))
        #expect(landing.due()?.version == 2)
        #expect(landing.holds.keys.map(\.kind) == [.menu], "the keyboard's end was missed; the menu opened later")
        #expect(landing.offer(render(8, version: 3), over: render(7, version: 2), now: now.addingTimeInterval(1.2)) == nil)
        #expect(landing.heldSince == now.addingTimeInterval(1.2))
    }

    /// The owner's scroll holds only older rows above: they land at its rest, never under the finger; rows at the end
    /// land during it as before. A row at the end merged into waiting older rows waits with them.
    @Test func theOwnersScrollHoldsOlderRowsUntilTheFeedRests() {
        let older = { render(9, version: $0, load: .older) }
        let cases: [Case] = [
            Case(name: "older rows wait during the scroll", events: [.begin(.scroll), .offer(older(2))], landed: [], holding: true),
            Case(name: "the rest lands them", events: [.begin(.scroll), .offer(older(2)), .end(.scroll)], landed: [2]),
            Case(name: "a row at the end lands during the scroll", events: [.begin(.scroll), .offer(render(7, version: 2))], landed: [2], holding: true),
            Case(
                name: "a row at the end after waiting older rows waits with them",
                events: [.begin(.scroll), .offer(older(2)), .offer(render(10, version: 3)), .end(.scroll)], landed: [3]
            ),
            Case(name: "the longest wait does not land them under the finger", events: [.begin(.scroll), .offer(older(2)), .due], landed: [], holding: true),
            Case(name: "after the longest wait the rest lands them", events: [.begin(.scroll), .offer(older(2)), .due, .end(.scroll)], landed: [2]),
            Case(
                name: "a menu's end lands nothing while the scroll goes on",
                events: [.begin(menu), .begin(.scroll), .offer(older(2)), .end(menu)], landed: [], holding: true
            ),
            Case(
                name: "the scroll's end lands nothing while a menu is open",
                events: [.begin(menu), .begin(.scroll), .offer(older(2)), .end(.scroll)], landed: [], holding: true
            ),
        ]
        play(cases, over: render(6, version: 1))
        #expect(FeedLoadRequest.older.putsRowsAbove && FeedLoadRequest.newest.merged(with: .older).putsRowsAbove)
        #expect(!FeedLoadRequest.samePlace().putsRowsAbove && !FeedLoadRequest.send.putsRowsAbove)
    }

    @Test func aBlankOrFirstFeedNeverWaits() {
        var landing = FeedLanding()
        landing.began(menu, at: now)
        #expect(landing.offer(render(3, version: 2), over: nil, now: now)?.version == 2)
        #expect(landing.offer(render(3, version: 3), over: render(0, version: 1), now: now)?.version == 3)
        landing.reset()
        #expect(!landing.isHolding && landing.held == nil)
    }

    private func sentMessage() throws -> PendingMessage {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        _ = outbox.add(OutgoingMessage(text: "sent words"), to: ref, kind: .reply, at: now)
        return try #require(outbox.pending(for: ref).first)
    }
}
