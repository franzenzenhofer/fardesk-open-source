import FardeskModels
import Foundation
import Testing

/// The agent plug-in contract (feature `agentCapabilities`, PLAN-AGENT-ADAPTERS): an agent id and a capability name this
/// build has never heard of decode without failing and without losing what the daemon sent.
struct AgentContractTests {
    private func fixture(_ contract: String, _ name: String) throws -> Data {
        try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "\(contract)/\(name).json"))
    }

    @Test func aSessionKeepsItsRawAgentIdAndItsCapabilityNamesWhateverTheyAre() throws {
        let session = try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: fixture("SessionSummary", "futureAgentWithCapabilities"))
        #expect(session.agentID == "future")
        #expect(session.agent == .unknown)
        #expect(session.capabilities == ["list", "read", "live", "time-travel"])
        let again = try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: FardeskJSON.makeEncoder().encode(session))
        #expect(again.agentID == "future")
        #expect(again.capabilities == session.capabilities)
    }

    @Test func knownAgentsMapToTheirKindAndOlderDaemonsSendNoCapabilities() throws {
        let codex = try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: fixture("SessionSummary", "codexWithCapabilities"))
        #expect(codex.agent == .codex)
        #expect(codex.capabilities == ["list", "read", "live", "name"])
        let old = try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: fixture("SessionSummary", "codexIdle"))
        #expect(old.agentID == "codex")
        #expect(old.capabilities == nil)
    }

    @Test func aMachineListsItsAgentsAndAnnouncesTheFeature() throws {
        let machine = try FardeskJSON.makeDecoder().decode(Machine.self, from: fixture("Machine", "withAgents"))
        #expect(machine.supports(.agentCapabilities))
        #expect(machine.agents?.map(\.id) == ["claude", "future"])
        #expect(machine.agents?.last?.symbol == "terminal")
        #expect(machine.agents?.last?.resumeCommand == "future resume {id}")
        #expect(machine.agents?.first?.version == "2.4.1")
        let plain = try FardeskJSON.makeDecoder().decode(Machine.self, from: fixture("Machine", "macosWithClaude"))
        #expect(plain.agents == nil)
    }

    @Test func aNewSessionRequestNamesItsAgentOnlyWhenAsked() throws {
        let plain = try FardeskJSON.makeEncoder().encode(NewSessionRequest(cwd: "/a", prompt: "p", worktree: false, model: nil))
        #expect(String(decoding: plain, as: UTF8.self).contains("agent") == false)
        let named = try FardeskJSON.makeEncoder().encode(NewSessionRequest(cwd: "/a", prompt: "p", worktree: false, model: nil, agent: "future"))
        #expect(String(decoding: named, as: UTF8.self).contains(#""agent":"future""#))
        let decoded = try FardeskJSON.makeDecoder().decode(NewSessionRequest.self, from: fixture("NewSessionRequest", "withAgent"))
        #expect(decoded.agent == "future")
    }
}
