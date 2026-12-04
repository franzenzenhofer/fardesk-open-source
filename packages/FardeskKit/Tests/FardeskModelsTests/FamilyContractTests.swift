import FardeskModels
import Foundation
import Testing

/// Feature "chat-family" (#242): chats of one project share an opaque family key; an older daemon sends none.
struct FamilyContractTests {
    private func session(_ name: String) throws -> SessionSummary {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "SessionSummary/\(name).json"))
        return try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: data)
    }

    @Test func twoChatsOfOneProjectShareTheirFamily() throws {
        let first = try session("familyFirst")
        let second = try session("familySecond")
        #expect(first.family == "5e1f0c9a3b7d2e48")
        #expect(first.family == second.family)
        #expect(first.id != second.id)
    }

    @Test func aChatOfAnOlderDaemonHasNoFamily() throws {
        #expect(try session("working").family == nil)
    }

    @Test func aFamilyThatIsNoTextIsNoFamilyAndTheListStillReads() throws {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "SessionSummary/familyFirst.json"))
        var object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        object["family"] = 42
        let odd = try JSONSerialization.data(withJSONObject: object)
        let decoded = try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: odd)
        #expect(decoded.family == nil)
        #expect(decoded.id == "sess_fam_01")
    }

    @Test func aStoppedCopyKeepsItsFamily() throws {
        #expect(try session("familyFirst").markedEnded().family == "5e1f0c9a3b7d2e48")
    }
}
