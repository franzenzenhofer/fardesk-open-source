import FardeskModels
import Foundation

extension AppModel {
    /// The coding agents the machine lists (feature `agentCapabilities`); nil for an unknown machine or an older daemon.
    public func agents(on machineID: UUID) -> [AgentInfo]? {
        (try? state.machine(id: machineID))?.machine?.agents
    }

    /// The agents a new chat on this machine can run under. Through a hub that predates `agent-capabilities` the question
    /// is not asked: that hub would drop the field and start Claude.
    public func newChatAgents(on machineID: UUID) -> NewChatAgentChoice {
        let hub = CoordinatorPresentation.defaultMachine(in: state.machines)?.machine
        let hubAllows = !isHubMode || hub?.supports(.agentCapabilities) == true
        return NewChatAgentChoice(agents: agents(on: machineID), hubAllows: hubAllows)
    }

    /// How the app names and shows the agent of a chat on this machine.
    public func agentPresentation(for session: SessionSummary, on machineID: UUID) -> AgentPresentation {
        AgentPresentation(session: session, agents: agents(on: machineID))
    }
}
