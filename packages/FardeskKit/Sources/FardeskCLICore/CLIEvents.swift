import FardeskClient
import FardeskModels
import FardeskStore
import Foundation

/// The CLI's own telemetry: in hub mode every command run is one event (which command, how long,
/// how it ended), queued in a small file and sent to the hub when the command ends. Never any
/// argument values: a prompt or a password must not end up in a log.
enum CLIEvents {
    static let flushTimeout: TimeInterval = 3
    /// The queue of reports not yet sent, next to the machine list.
    static let queueFileName = "cli-telemetry-queue.json"

    /// The CLI's machine list; both kinds of event keep their queue beside it.
    private static func machinesFile(context: CLIContext) -> MachineListFile {
        MachineListFile(url: MachineListFile.defaultURL(environment: context.environment, home: context.home))
    }

    private static func queue(beside machinesFile: MachineListFile) -> TelemetryQueue {
        TelemetryQueue(file: machinesFile.url.deletingLastPathComponent().appending(path: queueFileName))
    }

    static func record(arguments: [String], status: Int32, started: Date, context: CLIContext) async {
        let machinesFile = Self.machinesFile(context: context)
        guard let list = try? machinesFile.load(), let hub = list.hub else { return }
        let queue = Self.queue(beside: machinesFile)
        // The command ends right after this: write the queue before it does, or every change to it is lost and a
        // delivered report stays in the file for ever.
        defer { queue.flushToDisk() }
        queue.enqueue(report(arguments: arguments, status: status, started: started, context: context))
        let tokens = TokenStore.file(url: TokenStore.defaultFileURL(environment: context.environment, home: context.home))
        let access = MachineAccess(tokens: tokens, timeout: flushTimeout, hub: hub)
        // No hub token yet (before `fardesk pair`): the report waits in the queue for a later command.
        guard let endpoint = access.hubEndpoint, let api = try? access.api(for: endpoint) else { return }
        await TelemetryFlush.sendOldestBatch(of: queue, to: [api])
    }

    /// A failed `fardesk pair`: queued in the same small file as the command events, delivered by the next command
    /// that reaches the hub. Takes no link, so it cannot leak it.
    static func recordPairingFailure(step: PairingStep, error: (any Error)?, context: CLIContext) {
        let queue = Self.queue(beside: Self.machinesFile(context: context))
        let identity = TelemetryIdentity(appVersion: FardeskCLI.version, build: FardeskCLI.build, platform: "cli \(context.hostName)")
        queue.enqueue(PairingProblem.report(step: step, code: error.map(PairingProblem.code(of:)), identity: identity, at: context.now()))
        queue.flushToDisk()
    }

    /// `fardesk <command> [flag names]` and the exit status.
    static func report(arguments: [String], status: Int32, started: Date, context: CLIContext) -> TelemetryReport {
        let words = arguments.filter { $0.hasPrefix("--") ? !$0.contains("=") : !$0.hasPrefix("-") }
        let command = words.first { !$0.hasPrefix("-") } ?? "help"
        let flags = words.filter { $0.hasPrefix("--") }
        return TelemetryReport(
            at: context.now(),
            message: (["fardesk", command] + flags).joined(separator: " ") + " -> exit \(status)",
            area: "cli.command",
            appVersion: FardeskCLI.version,
            build: FardeskCLI.build,
            platform: "cli \(context.hostName)",
            kind: .event,
            durationMs: max(0, Int((context.now().timeIntervalSince(started) * 1000).rounded()))
        )
    }
}
