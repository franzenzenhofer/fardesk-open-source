import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// #157: New Session never fails because of Ghostty control, and the machine's settings say what is missing.
struct GhosttyControlTests {
    private func mac(_ automation: String, features: [String] = ["open-terminal"]) throws -> Machine {
        try Fixtures.decode(Machine.self, "Machine", "macosWithClaude", overriding: ["ghosttyAutomation": automation, "features": features])
    }

    @Test func eachStateNamesWhatIsMissingAndWhereToAllowIt() throws {
        let pending = try #require(GhosttyControlPresentation(machine: mac("pending"), name: "Studio"))
        #expect(pending.title == "Ghostty control: needs Allow on Studio")
        #expect(pending.detail == "macOS asks \"node\" wants access to control \"Ghostty\". Click Allow on Studio. Until then, new chats start without a terminal tab.")
        let denied = try #require(GhosttyControlPresentation(machine: mac("denied"), name: "Studio"))
        #expect(denied.title == "Ghostty control: refused on Studio")
        #expect(denied.detail.contains("System Settings > Privacy & Security > Automation > node > Ghostty on Studio"))
        let unknown = try #require(GhosttyControlPresentation(machine: mac("unknown"), name: "Studio"))
        #expect(unknown.title == "Ghostty control: not confirmed on Studio")
    }

    @Test func nothingIsShownWhenControlIsAllowedOrTheMachineCannotOpenTabs() throws {
        #expect(try GhosttyControlPresentation(machine: mac("ok"), name: "Studio") == nil)
        #expect(try GhosttyControlPresentation(machine: mac("denied", features: []), name: "Studio") == nil)
    }

    @Test func aStateFromANewerDaemonAndANoticeDecodeAndOlderAnswersStillDo() throws {
        #expect(try mac("pending").ghosttyAutomation == .pending)
        #expect(try mac("something-new").ghosttyAutomation == .unknown)
        let decoder = FardeskJSON.makeDecoder()
        let withNotice = try decoder.decode(ActionResult.self, from: Data(#"{"sessionId":"s1","notice":"Started without a terminal tab: Ghostty is not running on Studio."}"#.utf8))
        #expect(withNotice.notice == "Started without a terminal tab: Ghostty is not running on Studio.")
        #expect(try decoder.decode(ActionResult.self, from: Data(#"{"sessionId":"s1"}"#.utf8)).notice == nil)
    }
}
