import ArgumentParser

/// A command that does one thing to one session: the session is resolved from the shared options, then `act` runs.
/// The seven session commands (stop, kill, resume, takeover, fork, compact, clear) share this one body.
protocol SessionActionCommand: AsyncParsableCommand {
    var common: SessionCommandOptions { get }
    func act(on found: ResolvedSession, in workspace: Workspace) async throws
}

extension SessionActionCommand {
    func run(context: CLIContext) async throws {
        try await common.perform(context) { workspace, found in
            try await act(on: found, in: workspace)
        }
    }

    mutating func run() async throws { try await run(context: .current) }
}
