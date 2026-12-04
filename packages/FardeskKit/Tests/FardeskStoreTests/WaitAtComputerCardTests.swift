import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #109 and #101 (STATES.md S5a-S5c, S9): every wait at the computer offers Take over (where the session allows it) and
/// Fix it, says "Or answer at the computer." where it cannot be answered here, and a wait of an unknown reason says
/// "Needs you" instead of claiming a terminal dialog. Presentation tests: the app target has no UI test without a simulator.
struct WaitAtComputerCardTests {
    private func session(_ reason: any Sendable, replyMode: String) throws -> SessionSummary {
        try Fixtures.session("waitingPermission", overriding: ["waitingFor": reason, "replyMode": replyMode])
    }

    private func terminalRequest(typable: Bool, kind: String) throws -> TerminalRequestPresentation {
        let typed = typable ? ",\"typable\":true" : ""
        let json = kind == "question"
            ? #"{"kind":"question","id":"q","ts":"2027-01-15T08:00:00.000Z","requestId":"q1","text":"Tea?","options":["Tea","Coffee"],"state":"terminal"\#(typed)}"#
            : #"{"kind":"permission","id":"p","ts":"2027-01-15T08:00:00.000Z","requestId":"p1","tool":"Bash","title":"Run it","summary":"npm run migrate","cwd":"/x","destructive":false,"state":"terminal"\#(typed)}"#
        return try #require(TerminalRequestPresentation(try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))))
    }

    @Test func theRegistryOnlyWaitOffersTakeOverAndFixItWhenTheSessionCanBeTakenOver() throws {
        let takeable = try session("terminal", replyMode: "takeover")
        let card = try #require(AttentionCard.resolve(session: takeable, feedShowsRequest: false))
        #expect(card.offersTakeover(for: takeable) && !card.offersFixIt(for: takeable))
        let typable = try session("terminal", replyMode: "composer")
        let plain = try #require(AttentionCard.resolve(session: typable, feedShowsRequest: false))
        #expect(!plain.offersTakeover(for: typable) && plain.offersFixIt(for: typable), "no Take over where the capabilities do not allow it")
    }

    @Test func everyHandedOffCardOffersFixItAndTakeOverWhereAllowed() throws {
        let takeable = try session("terminal", replyMode: "takeover")
        let composer = try session("terminal", replyMode: "composer")
        for typable in [true, false] {
            for kind in ["question", "permission"] {
                let shown = try terminalRequest(typable: typable, kind: kind)
                // A permission that can be answered here keeps a small Fix it under Deny and Allow (#240).
                let smallFixIt = typable && kind == "permission"
                #expect(shown.offersFixIt(for: composer) == (!typable || smallFixIt), "typable \(typable), \(kind)")
                #expect(shown.offersFixIt(for: takeable) == smallFixIt)
                #expect(shown.offersTakeover(for: takeable))
                #expect(!shown.offersTakeover(for: composer))
                #expect(shown.footnote == (typable ? nil : "Or answer at the computer."))
            }
        }
    }

    @Test func theLineUnderTheCardIsExactlyTheOneOfStatesMd() {
        #expect(CardWords.answerAtComputer == "Or answer at the computer.")
    }

    @Test func aWaitOfAnUnknownReasonSaysNeedsYouWithFixItAndNeverAtTheComputer() throws {
        for reason in [("from-the-future" as any Sendable), NSNull()] {
            let unknown = try session(reason, replyMode: "takeover")
            let card = try #require(AttentionCard.resolve(session: unknown, feedShowsRequest: false))
            #expect(card == .needsYou)
            #expect(card.offersFixIt(for: unknown) && !card.offersTakeover(for: unknown))
            #expect(SessionPresentation.statusLabel(for: unknown) == "Needs you")
            let words = CardFace.attention(card, session: unknown).notes.joined(separator: " ")
            #expect(words.contains("Fix it"))
            #expect(!words.lowercased().contains("computer") && !words.lowercased().contains("terminal"))
        }
    }

    @Test func aTerminalWaitStillNamesTheDialogAtTheComputer() throws {
        let terminal = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "summary": "Needs you at the computer: trust prompt"])
        #expect(AttentionCard.resolve(session: terminal, feedShowsRequest: false) == .atComputer(dialog: "trust prompt"))
    }
}
