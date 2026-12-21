import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #240: what the card of a request waiting at the computer offers, decided by one pure function. A permission the
/// daemon can answer shows Deny and Allow first and Fix it underneath as a full flat button (owner, 2026-12-02); Fix it
/// never stands alone where an answer is possible, and never types into a terminal blind.
struct TerminalCardActionsTests {
    private typealias Actions = TerminalRequestPresentation.Actions

    private func request(_ kind: String, typable: String) throws -> TerminalRequestPresentation {
        let json = kind == "question"
            ? #"{"kind":"question","id":"q","ts":"2027-01-15T08:00:00.000Z","requestId":"q1","text":"Tea?","options":["Tea","Coffee"],"state":"terminal"\#(typable)}"#
            : #"{"kind":"permission","id":"p","ts":"2027-01-15T08:00:00.000Z","requestId":"p1","tool":"Bash","title":"Allow command?","summary":"npm test","cwd":"/x","destructive":false,"state":"terminal"\#(typable)}"#
        return try #require(TerminalRequestPresentation(try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))))
    }

    private func session(replyMode: String) throws -> SessionSummary {
        try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": replyMode])
    }

    private static let options: [TerminalRequestPresentation.Choice] = [.option("Tea"), .option("Coffee")]

    /// kind, `typable` as the daemon sends it ("" = an older daemon without the field), reply mode, the card's actions.
    /// The look of Fix it on the card: none, a flat full button under a solid answer, or the card's solid main button.
    private enum FixItLook {
        case none, flat, main
    }

    private static let table: [(String, String, String, Actions, FixItLook)] = [
        ("permission", #","typable":true"#, "composer", Actions(answers: [.deny, .allow], offersChat: false, offersFixIt: true), .flat),
        ("permission", #","typable":true"#, "takeover", Actions(answers: [.deny, .allow], offersChat: false, offersFixIt: true), .flat),
        ("permission", #","typable":false"#, "composer", Actions(answers: [], offersChat: false, offersFixIt: true), .main),
        ("permission", "", "composer", Actions(answers: [], offersChat: false, offersFixIt: true), .main),
        ("permission", #","typable":false"#, "takeover", Actions(answers: [], offersChat: false, offersFixIt: true), .main),
        ("question", #","typable":true"#, "composer", Actions(answers: options, offersChat: true, offersFixIt: true), .main),
        ("question", #","typable":false"#, "composer", Actions(answers: [], offersChat: true, offersFixIt: true), .main),
        ("question", #","typable":false"#, "takeover", Actions(answers: [], offersChat: true, offersFixIt: true), .main),
    ]

    @Test func everyCardShowsExactlyTheActionsOfTheTable() throws {
        for (kind, typable, replyMode, expected, look) in Self.table {
            let asked = try request(kind, typable: typable)
            let waiting = try session(replyMode: replyMode)
            #expect(asked.actions(for: waiting) == expected, "\(kind) \(typable) \(replyMode)")
            let fixIt = CardFace.terminal(asked, session: waiting).buttons.first { $0.kind == .fixIt }
            let shown: FixItLook = switch fixIt?.role { case nil: .none; case .primary?: .main; default: .flat }
            #expect(shown == look, "\(kind) \(typable) \(replyMode)")
        }
    }

    @Test func anAnswerablePermissionPutsDenyAndAllowFirstAndFixItNeverAlone() throws {
        for replyMode in ["composer", "takeover"] {
            let face = CardFace.terminal(try request("permission", typable: #","typable":true"#), session: try session(replyMode: replyMode))
            #expect(face.rows.map { $0.map(\.kind) } == [[.deny, .allow], [.fixIt]], "Fix it is a full flat button under the answer, not the main one")
        }
    }

    @Test func theCardStillShowsWhatIsApproved() throws {
        let shown = try request("permission", typable: #","typable":true"#)
        #expect(shown.text == "Bash: npm test")
        #expect(shown.footnote == nil)
    }

    @Test func fixItNeverTypesIntoATerminalBlind() throws {
        let prompt = FixItPlan.prompt(for: try session(replyMode: "composer"), context: FixItContext(machineName: "Studio", remote: false))
        #expect(prompt.contains(FixItPlan.neverBlind))
        #expect(FixItPlan.neverBlind.contains("read the screen first"))
        #expect(FixItPlan.neverBlind.contains("read it again before any further key"))
    }
}
