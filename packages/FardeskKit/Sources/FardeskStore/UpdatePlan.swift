import FardeskModels
import Foundation

/// One online machine whose release number is known.
public struct VersionedMachine: Equatable, Sendable {
    public let id: UUID
    public let name: String
    public let versionText: String
    public let version: SemanticVersion
}

/// What the update plan reads of one machine: when none of it changed, the plan is the same.
struct UpdatePlanInput: Equatable {
    let id: UUID
    let name: String
    let isOnline: Bool
    let version: String?

    init(state: MachineState) {
        id = state.id
        name = state.shownName
        isOnline = state.isOnline
        version = state.machine?.version
    }
}

/// Which machines run an older release than the newest one: the machines **Update all** brings up to date, and the
/// machine the package comes from (docs/VERSIONING.md, section 5). Only online machines count: an offline one can
/// neither give nor take a package.
public struct UpdatePlan: Equatable, Sendable {
    public let source: VersionedMachine?
    public let targets: [VersionedMachine]

    public var isEmpty: Bool { targets.isEmpty }

    public init(machines: [MachineState]) {
        let known = machines.filter(\.isOnline).compactMap { state -> VersionedMachine? in
            guard let text = state.machine?.version, let version = SemanticVersion(text) else { return nil }
            return VersionedMachine(id: state.id, name: state.shownName, versionText: text, version: version)
        }
        let newest = known.max { $0.version < $1.version }
        source = newest
        targets = newest.map { top in known.filter { $0.version < top.version } } ?? []
    }

    public func needsUpdate(_ machineID: UUID) -> Bool {
        targets.contains { $0.id == machineID }
    }

    /// "1 machine can be updated" / "3 machines can be updated"; nil when nothing can.
    public var summary: String? {
        guard !targets.isEmpty else { return nil }
        return "\(Plural.count(targets.count, "machine")) can be updated"
    }

    /// The same with the version it leads to: "2 machines can be updated to 4.6.0".
    public var headline: String? {
        guard let summary, let source else { return nil }
        return "\(summary) to \(source.versionText)"
    }

    /// One line per machine: "Studio: 4.5.0 to 4.6.0".
    public var machineLines: [String] {
        guard let source else { return [] }
        return targets.map { "\($0.name): \($0.versionText) to \(source.versionText)" }
    }

    /// What the update does, in plain words under `machineLines` (docs/VERSIONING.md, section 5); nil when nothing can be
    /// updated. It names no source: with a hub, the hub picks one of the computers that run the newest version.
    public var explanation: String? {
        guard !targets.isEmpty else { return nil }
        let start = targets.count == 1 ? "It copies" : "Each copies"
        return "\(start) the newer Fardesk from another of your computers, then its Fardesk service restarts once. Chats started in Fardesk stop what they are doing and come back; chats in a terminal go on."
    }

    /// What the app hands to the coordinator for "Talk with the coordinator about this": the facts, and the rule
    /// that nothing is updated before the user says so.
    public var coordinatorPrompt: String? {
        guard let source, !targets.isEmpty else { return nil }
        let older = targets.map { "\($0.name) (\($0.versionText))" }.joined(separator: ", ")
        return """
        The app shows me that Fardesk can be updated: \(source.name) runs \(source.versionText), these machines run \
        an older version: \(older). I have not updated anything yet and want to talk about it first.
        Tell me in a few plain sentences what the update does on those machines and whether anything speaks against \
        doing it now, for example chats that are working there right now. Do not update anything until I say so; \
        when I say so, use update_machines and tell me how it went for each machine.
        """
    }
}

/// How the update of one machine stands, for the screens that show it.
public enum MachineUpdateProgress: Equatable, Sendable {
    case updating
    case updated(version: String)
    case failed(message: String)

    public var text: String {
        switch self {
        case .updating: "Updating..."
        case .updated(let version): "Updated to \(version)"
        case .failed(let message): "Failed: \(message)"
        }
    }

    public var isRunning: Bool { self == .updating }
}
