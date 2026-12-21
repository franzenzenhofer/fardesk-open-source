import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation

/// Every plan and permission that waits at the computer, as a card shows it: a plan and a Bash permission, not typable,
/// typable false and typable true, each in a chat that types (`composer`) and one that is taken over (`takeover`). The
/// one list for the tests that walk them (NoDeadEndTests, FixItEverywhereTests).
struct TerminalPermissionCase {
    let isPlan: Bool
    /// "", `,"typable":false` or `,"typable":true`: the part of the request's JSON.
    let typable: String
    let replyMode: String
    let shown: TerminalRequestPresentation
    let session: SessionSummary

    var name: String { "\(isPlan ? "plan" : "permission") \(typable) \(replyMode)" }

    static func all() throws -> [TerminalPermissionCase] {
        let plan = ##""tool":"ExitPlanMode","title":"Ready to code?","summary":"Brew tea","plan":"# Brew tea","planChoices":["approve_auto","approve_manual","revise"]"##
        let bash = #""tool":"Bash","title":"Allow command?","summary":"npm test""#
        var cases: [TerminalPermissionCase] = []
        for (tool, isPlan) in [(plan, true), (bash, false)] {
            for typable in ["", #","typable":false"#, #","typable":true"#] {
                let json = #"{"kind":"permission","id":"p","ts":"2027-01-15T08:00:00.000Z","requestId":"p1",\#(tool),"cwd":"/x","destructive":false,"state":"terminal"\#(typable)}"#
                let activity = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
                guard let shown = TerminalRequestPresentation(activity) else { throw MatrixError.notATerminalRequest(json) }
                for replyMode in ["composer", "takeover"] {
                    let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": replyMode])
                    cases.append(TerminalPermissionCase(isPlan: isPlan, typable: typable, replyMode: replyMode, shown: shown, session: session))
                }
            }
        }
        return cases
    }

    enum MatrixError: Error { case notATerminalRequest(String) }
}
