import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// One source for how a session looks (D1, D2, M41): the badge decides tone, glyph, colour, group and unread badge.
struct SessionLookTests {
    private func stalled() throws -> SessionSummary {
        try Fixtures.session("working", overriding: ["stalledSince": "2020-01-15T07:50:00.000Z"])
    }

    @Test func aStalledChatLooksStalledInTheBadgeTheGlyphAndTheGroup() throws {
        let session = try stalled()
        #expect(SessionBadge(session: session) == .needsYou)
        let glyph = SessionRowGlyph(session: session)
        #expect(glyph.tint == .needsYou && !glyph.pulses && glyph.symbolName == FardeskSymbol.waiting)
        #expect(SessionBadge(session: session).listGroup == 0 && session.needsYou)
        let working = try Fixtures.session("working")
        #expect(SessionRowGlyph(session: working).pulses && SessionRowGlyph(session: working).tint == .ok)
    }

    @Test func aStalledCoordinatorGetsTheNeedsYouBadge() throws {
        #expect(CoordinatorUnread.badge(session: try stalled(), seenAt: nil) == .needsYou)
    }

    @Test func aStalledChatSortsWithTheWaitingOnes() throws {
        let working = try Fixtures.session("working", overriding: ["id": "w1", "updatedAt": "2020-01-15T09:00:00.000Z"])
        let late = try Fixtures.session("working", overriding: ["id": "s1", "updatedAt": "2020-01-15T07:00:00.000Z", "stalledSince": "2020-01-15T06:50:00.000Z"])
        #expect(SessionOrdering.sorted([working, late]).map(\.id) == ["s1", "w1"])
    }

    @Test func theBadgeColoursComeFromTheToneTable() {
        for badge in SessionBadge.allCases {
            #expect(badge.colourHex == badge.tone.hex)
        }
        #expect(SessionBadge.yourTurn.colourHex == 0x0A60E0 && SessionBadge.stopped.tone == .inactive)
        #expect(SwipeFill.fill(for: .needsYou) == SwipeFill.needsYou)
    }
}
