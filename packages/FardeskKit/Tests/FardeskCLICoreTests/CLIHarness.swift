import FardeskCLICore
import FardeskFixtures
import FardeskModels
import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization

/// Output of one command run, as collected by the harness.
struct CLIResult: Sendable {
    let status: Int32
    let out: [String]
    let err: [String]

    var outText: String { out.joined(separator: "\n") }
    var errText: String { err.joined(separator: "\n") }
}

final class CapturedOutput: Sendable {
    private let lines = Mutex<(out: [String], err: [String])>(([], []))

    var sink: OutputSink {
        OutputSink(
            out: { text in self.lines.withLock { $0.out.append(text) } },
            err: { text in self.lines.withLock { $0.err.append(text) } }
        )
    }

    /// One entry per printed line (a command may print several lines in one call).
    var out: [String] { lines.withLock { $0.out }.flatMap(Self.split) }
    var err: [String] { lines.withLock { $0.err }.flatMap(Self.split) }

    private static func split(_ text: String) -> [String] {
        text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    }

    func clear() { lines.withLock { $0 = ([], []) } }
}

/// Answers the prompts of one command run from a script instead of a terminal.
final class ScriptedInput: Sendable {
    private let lines: Mutex<[String]>

    init(lines: [String]) {
        self.lines = Mutex(lines)
    }

    var reader: InputReader {
        InputReader(
            readLine: { self.lines.withLock { $0.isEmpty ? nil : $0.removeFirst() } }
        )
    }
}

/// Runs real `fardesk` command lines in-process against a private home directory.
final class CLIHarness: Sendable {
    let home: URL
    let output = CapturedOutput()

    init(home: URL? = nil) throws {
        self.home = try home ?? makeTemporaryDirectory()
    }

    /// A real daemon, paired through the real `pair` command, and a harness for it.
    @discardableResult
    static func withPairedDaemon<Result: Sendable>(
        isolation: isolated (any Actor)? = #isolation,
        configOverrides: [String: any Sendable] = [:],
        _ body: (CLIHarness, TestDaemon) async throws -> Result
    ) async throws -> Result {
        try await TestDaemon.with(configOverrides: configOverrides) { daemon in
            let cli = try CLIHarness()
            try await cli.pair(daemon)
            return try await body(cli, daemon)
        }
    }

    /// A REAL hub (`HubRig`), the hub set and paired once through the real `hub --set` and `pair` commands, and a
    /// harness that works through it. A refused step fails here, not later as an unrelated failure.
    static func withHubCLI(
        isolation: isolated (any Actor)? = #isolation,
        _ body: (CLIHarness, HubRig) async throws -> Void
    ) async throws {
        try await HubRig.with { rig in
            let cli = try CLIHarness()
            let set = await cli.run(["hub", "--set", rig.hub.url.absoluteString])
            guard set.status == 0 else { throw HarnessError.hubSetFailed(set.errText) }
            let login = await cli.run(["pair", try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true)])
            guard login.status == 0 else { throw HarnessError.pairFailed(login.errText) }
            try await body(cli, rig)
        }
    }

    var machinesURL: URL { home.appending(path: ".config/fardesk/machines.json") }
    var tokensURL: URL { home.appending(path: ".config/fardesk/tokens.json") }

    /// A second runner on the same home with its own output, to run commands next to a long one.
    func sibling() throws -> CLIHarness { try CLIHarness(home: home) }

    func context(lines: [String] = [], tailscaleIsOn: @escaping @Sendable () -> Bool = { true }) -> CLIContext {
        CLIContext(
            output: output.sink,
            input: ScriptedInput(lines: lines).reader,
            environment: [:],
            home: home,
            hostName: "test-host",
            // "UTC" always exists; a silent fall back to the machine's zone would make the printed times differ per machine.
            timeZone: TimeZone(identifier: "UTC")!,
            requestTimeout: 5,
            tailscaleIsOn: tailscaleIsOn
        )
    }

    @discardableResult
    func run(_ arguments: [String], lines: [String] = [], tailscaleIsOn: @escaping @Sendable () -> Bool = { true }) async -> CLIResult {
        output.clear()
        let status = await FardeskCLI.execute(arguments, context: context(lines: lines, tailscaleIsOn: tailscaleIsOn))
        return CLIResult(status: status, out: output.out, err: output.err)
    }

    /// Pairs a daemon through the real `pair` command with a link built the way `fardeskd pair` does.
    @discardableResult
    func pair(_ daemon: TestDaemon, name: String = "box") async throws -> CLIResult {
        let result = await run(["pair", try await Self.pairingLink(daemon, name: name)])
        guard result.status == 0 else { throw HarnessError.pairFailed(result.errText) }
        return result
    }

    static func pairingLink(_ daemon: TestDaemon, name: String) async throws -> String {
        try await PairingLinks.make(for: daemon, name: name)
    }

    /// Runs a command again and again until its output satisfies the check (or the time is up).
    func wait(
        _ arguments: [String],
        timeout: Duration = .seconds(10),
        until check: (CLIResult) -> Bool
    ) async throws -> CLIResult {
        let deadline = ContinuousClock.now + timeout
        var result = await run(arguments)
        while !check(result), ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(100))
            result = await run(arguments)
        }
        return result
    }
}

enum HarnessError: Error {
    case pairFailed(String)
    case hubSetFailed(String)
}

/// The id prefix `fardesk sessions` prints for a session.
func shortID(_ sessionID: String) -> String { ShortID.short(sessionID) }
