import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// STATES.md rule 1: every session that counts as "needs you" opens on exactly one card with at least one button that
/// does something, and "N needs you" is the number of chats that show such a card (#113).
struct AttentionInvariantTests {
    private static let reasons: [(name: String, value: any Sendable)] = [
        ("permission", "permission"), ("question", "question"), ("dialog", "dialog"), ("terminal", "terminal"),
        ("unknown", "from-the-future"), ("nil", NSNull()),
    ]

    /// What the broker (or the terminal hand-off) put into the feed of the chat; the "no request" case is nil.
    private static let feeds: [(name: String, activity: String?)] = [
        ("no request", nil), ("pending permission", "permissionPending"), ("pending question", "questionPending"),
        ("pending plan", "planPending"), ("pending dialog", "dialogColdResumePending"),
        ("terminal permission, typable", "permissionAtComputerTypable"), ("terminal permission, not typable", "permissionAtComputerOnly"),
        ("terminal question, typable", "questionAtComputerTypable"), ("terminal question, not typable", "questionAtComputerOnly"),
    ]

    /// One card of the chat and the buttons that can be tapped on it.
    private struct Card: Equatable {
        let source: String
        let buttons: Int
    }

    private static func pendingCard(_ activity: Activity) -> Card? {
        switch activity {
        case .permission: return Card(source: "permission", buttons: 2)
        case .question(let question): return Card(source: "question", buttons: question.options.count)
        case .dialog(let dialog):
            let shown = DialogPresentation(dialog, now: .now)
            return Card(source: "dialog", buttons: shown.buttons.count + (shown.offersFixIt ? 1 : 0))
        default: return nil
        }
    }

    /// The cards the chat draws for a session and its feed, the way the app does (`FeedView`, `RequestCard`,
    /// `AttentionCardView`): one per open request, plus the attention card when the feed holds none.
    private static func cards(_ session: SessionSummary, feed: SessionFeed) -> [Card] {
        var cards: [Card] = feed.pendingRequests.compactMap(pendingCard)
        cards += feed.terminalRequests.compactMap { activity in
            guard let shown = TerminalRequestPresentation(activity) else { return nil }
            return Card(source: "terminal", buttons: shown.choices.count + (shown.offersFixIt(for: session) ? 1 : 0) + (shown.offersTakeover(for: session) ? 1 : 0))
        }
        let showsRequest = !feed.pendingRequests.isEmpty || !feed.terminalRequests.isEmpty || feed.hasAnsweredRequests
        if let card = AttentionCard.resolve(session: session, feedShowsRequest: showsRequest) {
            cards.append(Card(source: "attention", buttons: (card.hasAnswerControl ? 1 : 0) + (card.offersFixIt(for: session) ? 1 : 0) + (card.offersTakeover(for: session) ? 1 : 0)))
        }
        return cards
    }

    private static func feed(_ activity: String?) throws -> SessionFeed {
        guard let activity else { return SessionFeed() }
        return SessionFeed(page: try Fixtures.page(items: [try Fixtures.activity(activity)], nextBefore: nil))
    }

    private static func waiting(_ reason: any Sendable, id: String = "s1") throws -> SessionSummary {
        try Fixtures.session("waitingPermission", overriding: ["waitingFor": reason, "id": id])
    }

    @Test func everyWaitingSessionOpensOnExactlyOneCardWithAButton() throws {
        var combinations = 0
        for reason in Self.reasons {
            for feed in Self.feeds {
                let session = try Self.waiting(reason.value)
                let shown = Self.cards(session, feed: try Self.feed(feed.activity))
                let label = "waitingFor \(reason.name), feed: \(feed.name): \(shown)"
                #expect(shown.count == 1, "\(label)")
                #expect(shown.allSatisfy { $0.buttons >= 1 }, "\(label)")
                combinations += 1
            }
        }
        #expect(combinations == Self.reasons.count * Self.feeds.count)
    }

    @Test func aRequestAnsweredHereLeavesNoCardForTheFewPollsTheRegistryNeedsToFollow() throws {
        var feed = try Self.feed("permissionPending")
        let requestID = try #require(feed.pendingRequests.first?.requestID)
        _ = feed.markAnswered(requestID)
        let session = try Self.waiting("permission")
        #expect(Self.cards(session, feed: feed).isEmpty, "the answer is on its way: the card is gone, the session says waiting a moment longer")
        _ = feed.unmarkAnswered(requestID)
        #expect(Self.cards(session, feed: feed).count == 1, "a refused answer brings the card back")
    }

    @Test func aSessionThatDoesNotWaitShowsNoAttentionCardUnlessItIsStalled() throws {
        for name in ["working", "idleResume", "endedTakeover"] {
            let session = try Fixtures.session(name)
            #expect(Self.cards(session, feed: SessionFeed()).isEmpty, "\(name)")
        }
        let stalled = try Fixtures.session("working", overriding: ["stalledSince": "2020-01-15T07:50:00.000Z"])
        let shown = Self.cards(stalled, feed: SessionFeed())
        #expect(shown.count == 1 && shown[0].buttons >= 1)
    }

    @Test func theNeedsYouCountIsTheNumberOfChatsThatShowACard() throws {
        let endpoint = Fixtures.endpoint("Studio")
        var sessions: [SessionSummary] = []
        var feeds: [String: SessionFeed] = [:]
        for (index, reason) in Self.reasons.enumerated() {
            for (feedIndex, feed) in Self.feeds.enumerated() {
                let session = try Self.waiting(reason.value, id: "w-\(index)-\(feedIndex)")
                sessions.append(session)
                feeds[session.id] = try Self.feed(feed.activity)
            }
        }
        for (index, name) in ["working", "idleResume", "endedTakeover"].enumerated() {
            sessions.append(try Fixtures.session(name, overriding: ["id": "q-\(index)"]))
        }
        sessions.append(try Fixtures.session("working", overriding: ["id": "q-stalled", "stalledSince": "2020-01-15T07:50:00.000Z"]))
        var state = AppState(endpoints: [endpoint])
        try state.apply(.hello(machine: try Fixtures.machine(), sessions: sessions), from: endpoint.id)
        let withCard = sessions.filter { !Self.cards($0, feed: feeds[$0.id] ?? SessionFeed()).isEmpty }
        #expect(state.needsYouCount == withCard.count)
        #expect(state.needsYouCount == Self.reasons.count * Self.feeds.count + 1, "every waiting chat plus the stalled working one")
        #expect(NeedsYouLabel.text(count: state.needsYouCount) == "\(withCard.count) needs you")
    }
}
