import FardeskModels
import FardeskStore

/// `fardesk machines`: name, online/offline, sessions count, version, Ghostty automation.
public enum MachinesRenderer {
    public static func render(_ machines: [MachineState], options: RenderOptions) throws -> String {
        switch options.format {
        case .json: try JSONOutput.compact(machines.map(JSONEntry.init))
        case .human: human(machines)
        }
    }

    /// A machine that answered is its `Machine` object, as before; one that did not (offline, logged out, still
    /// connecting) used to vanish from the list and is now an object with its `name` and `status`.
    private enum JSONEntry: Encodable {
        case answered(Machine)
        case silent(name: String, status: String)

        init(_ state: MachineState) {
            if let machine = state.machine {
                self = .answered(machine)
            } else {
                self = .silent(name: state.endpoint.name, status: ConnectionLabel.text(state.connection))
            }
        }

        private enum Keys: String, CodingKey { case name, status }

        func encode(to encoder: any Encoder) throws {
            switch self {
            case .answered(let machine):
                try machine.encode(to: encoder)
            case .silent(let name, let status):
                var container = encoder.container(keyedBy: Keys.self)
                try container.encode(name, forKey: .name)
                try container.encode(status, forKey: .status)
            }
        }
    }

    private static func human(_ machines: [MachineState]) -> String {
        guard !machines.isEmpty else { return "No machines paired" }
        let rows = machines.map { state in
            [
                state.endpoint.name,
                ConnectionLabel.text(state.connection),
                String(state.sessions.count),
                state.machine?.version ?? "-",
                state.machine?.ghosttyAutomation.rawValue ?? "-",
            ]
        }
        let table = TextTable.render(header: ["NAME", "STATUS", "SESSIONS", "VERSION", "GHOSTTY"], rows: rows)
        let notes = machines.filter { $0.machine?.ghosttyAutomation == .denied }.map {
            "\($0.endpoint.name): allow Automation for Ghostty in System Settings > Privacy & Security > Automation"
        }
        return (table + notes).joined(separator: "\n")
    }
}

enum ConnectionLabel {
    static func text(_ connection: ConnectionState) -> String {
        switch connection {
        case .connecting: "connecting"
        case .online: "online"
        case .offline: "offline"
        case .loggedOut: "logged out"
        }
    }
}
