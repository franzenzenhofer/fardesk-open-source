import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The app decides by capabilities, never by an agent's name (PLAN-AGENT-ADAPTERS, AA-4). A daemon that sends no
/// capabilities gets the rules an older app applied (`LegacyCapabilities`), so Claude and Codex behave as before:
/// Codex chats are listed, read and nameable, never written to (ticket 79); Generate name works for them too (D1).
struct SessionCapabilitiesTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let codexReason = "Codex chats are read only here"
    private let unknownReason = "Chats of this agent are read only here"

    // MARK: Legacy rules (a daemon without the feature)

    @Test func legacyCodexIsListedReadLiveAndNameableOnly() throws {
        let session = try Fixtures.session("codexIdle")
        #expect(session.agent == .codex)
        #expect(session.capabilities == nil)
        #expect(session.sessionCapabilities == [.list, .read, .live, .name])
        #expect(!session.isWritable)
        for blocked: SessionCapability in [.message, .attach, .interrupt, .end, .resume, .takeover, .fork, .openTerminal, .clear, .compact] {
            #expect(!session.can(blocked))
        }
    }

    @Test func legacyClaudeFollowsReplyModeCanStopAndStatus() throws {
        let composer = try Fixtures.session("working")
        #expect(composer.can(.message) && composer.can(.attach) && composer.can(.interrupt) && composer.can(.end))
        #expect(!composer.can(.resume) && !composer.can(.takeover))
        let resume = try Fixtures.session("idleResume")
        #expect(resume.can(.resume) && !resume.can(.message))
        let ended = try Fixtures.session("idleResume", overriding: ["status": "ended", "canStop": false])
        #expect(!ended.can(.end) && !ended.can(.clear) && !ended.can(.compact) && !ended.can(.interrupt))
        #expect(ended.can(.resume) && ended.can(.fork) && ended.can(.name) && ended.can(.openTerminal))
        let takeover = try Fixtures.session("idleResume", overriding: ["replyMode": "takeover"])
        #expect(takeover.can(.takeover) && !takeover.can(.resume) && !takeover.can(.message))
        #expect(takeover.isWritable)
    }

    @Test func theDaemonsClaudeListEqualsTheLegacyRulesForTheSameChat() throws {
        let sent = try Fixtures.session("claudeWithCapabilities")
        let withoutList = try Fixtures.session("claudeWithCapabilities", overriding: ["capabilities": NSNull()])
        #expect(withoutList.capabilities == nil)
        #expect(sent.sessionCapabilities == LegacyCapabilities.of(withoutList))
    }

    @Test func anAgentFromTheFutureWithoutCapabilitiesIsReadOnlyToo() throws {
        let session = try Fixtures.session("codexIdle", overriding: ["agent": "from-the-future"])
        #expect(session.agent == .unknown)
        #expect(!session.isWritable)
        #expect(ComposerMode(session: session) == .readOnly(reason: unknownReason))
    }

    // MARK: What the daemon says wins

    @Test func theDaemonsCapabilitiesOverrideWhatTheAgentWasLegacyAssumedToDo() throws {
        let pi = try Fixtures.session("futureAgentWithCapabilities")
        #expect(pi.agentID == "future")
        #expect(pi.sessionCapabilities == [.list, .read, .live])
        #expect(!pi.isWritable)
        let talkative = try Fixtures.session("codexWithCapabilities", overriding: ["capabilities": ["list", "read", "message", "interrupt", "end"]])
        #expect(talkative.agent == .codex)
        #expect(talkative.can(.message) && talkative.can(.interrupt) && talkative.can(.end))
        #expect(ComposerMode(session: talkative) == .composer)
        #expect(SessionSwipePlan(session: talkative).trailing == [.end])
        let silent = try Fixtures.session("working", overriding: ["capabilities": ["list", "read"]])
        #expect(silent.agent == .claude)
        #expect(!silent.can(.message) && !silent.isWritable)
        #expect(ComposerMode(session: silent) == .readOnly(reason: "Claude chats are read only here"))
    }

    @Test func aCapabilityNameThisAppDoesNotKnowIsIgnored() throws {
        let session = try Fixtures.session("codexWithCapabilities", overriding: ["capabilities": ["list", "time-travel", "name"]])
        #expect(session.sessionCapabilities == [.list, .name])
        #expect(session.capabilities == ["list", "time-travel", "name"])
    }

    // MARK: Presentation by data

    @Test func theReplyFieldIsReplacedByTheReasonWhateverTheReplyMode() throws {
        for replyMode in ["composer", "takeover", "resume"] {
            let session = try Fixtures.session("codexIdle", overriding: ["replyMode": replyMode])
            #expect(SessionPresentation(session: session, now: now).composerMode == .readOnly(reason: codexReason))
        }
        let claude = try Fixtures.session("idleResume")
        #expect(SessionPresentation(session: claude, now: now).composerMode == .resume(label: "Resume to reply"))
    }

    @Test func theHeaderNamesCodexAndTheTerminalCommandIsCodexs() throws {
        let codex = SessionPresentation(session: try Fixtures.session("codexIdle"), now: now)
        #expect(codex.agentTag == "Codex")
        #expect(codex.headerLeadParts(machineName: "Studio") == ["Studio", "Codex", "~/crawler"])
        #expect(codex.terminalCommand == "codex resume sess_codex1")
        let claude = SessionPresentation(session: try Fixtures.session("idleResume"), now: now)
        #expect(claude.agentTag == nil)
        #expect(claude.headerLeadParts(machineName: "Studio") == ["Studio", "~/crawler"])
    }

    @Test func theMachinesAgentListNamesAnAgentTheAppNeverHeardOf() throws {
        let machine = try Fixtures.machine("withAgents")
        let pi = try Fixtures.session("futureAgentWithCapabilities")
        let presentation = SessionPresentation(session: pi, now: now, agents: machine.agents)
        #expect(presentation.agentTag == "Future")
        #expect(presentation.terminalCommand == "future resume sess_caps_f1")
        #expect(presentation.composerMode == .readOnly(reason: "Future chats are read only here"))
        #expect(AgentPresentation(session: pi, agents: machine.agents).symbol == "terminal")
        let claude = SessionPresentation(session: try Fixtures.session("idleResume"), now: now, agents: machine.agents)
        #expect(claude.agentTag == nil)
        #expect(claude.terminalCommand?.hasPrefix("claude --resume ") == true)
    }

    @Test func anAgentWithoutAResumeCommandOffersNoTerminalCommand() throws {
        let pi = try Fixtures.session("futureAgentWithCapabilities")
        #expect(SessionPresentation(session: pi, now: now).terminalCommand == nil)
        let agents = [AgentInfo(id: "claude", displayName: "Claude", capabilities: ["list"]), AgentInfo(id: "future", displayName: "Future", capabilities: ["list"])]
        #expect(SessionPresentation(session: pi, now: now, agents: agents).terminalCommand == nil)
    }

    @Test func theRowCarriesTheAgentItsPictureAndItsSpokenName() throws {
        let row = SessionRowModel(session: try Fixtures.session("codexIdle"), now: now)
        #expect(row.agent == .codex)
        #expect(row.agentID == "codex")
        #expect(row.accessibilityLabel.contains("Codex"))
        let machine = try Fixtures.machine("withAgents")
        let future = SessionRowModel(session: try Fixtures.session("futureAgentWithCapabilities"), now: now, agents: machine.agents)
        #expect(future.agentID == "future" && future.agentSymbol == "terminal")
        #expect(future.accessibilityLabel.contains("Future"))
    }

    // MARK: Swipes

    @Test func aRunningCodexChatCannotBeEndedFromTheListButAStoppedOneCanBeRemoved() throws {
        let running = try Fixtures.session("codexIdle")
        #expect(SessionSwipePlan(session: running).trailing == [])
        #expect(SessionSwipePlan(session: running).leading == [.pin])
        let stopped = try Fixtures.session("codexIdle", overriding: ["status": "ended"])
        #expect(SessionSwipePlan(session: stopped).trailing == [.hide])
        #expect(SessionSwipePlan(session: try Fixtures.session("idleResume")).trailing == [.end])
    }
}
