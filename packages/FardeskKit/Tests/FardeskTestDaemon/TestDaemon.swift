import FardeskClient
import FardeskModels
import Foundation
import Synchronization

public enum TestDaemonError: Error, CustomStringConvertible {
    case notBuilt(String)
    case neverAnswered(String)
    case noFreePort
    case commandFailed(String)

    public var description: String {
        switch self {
        case .notBuilt(let path): "daemon is not built: \(path) is missing (run npm run build in daemon/fardeskd)"
        case .neverAnswered(let log): "daemon did not answer GET /v1/machine in time. Log:\n\(log)"
        case .noFreePort: "could not find a free TCP port"
        case .commandFailed(let log): "daemon command failed: \(log)"
        }
    }
}

/// A REAL fardeskd child process on 127.0.0.1 with a temp config and a temp Claude home built
/// from the daemon's fixtures. One helper for every Swift test that needs a daemon.
public final class TestDaemon: @unchecked Sendable {
    /// The config bearer token (64 hex characters).
    public static let token = String(repeating: "ab", count: 32)

    public let port: Int
    public let configURL: URL
    public let stateDirectory: URL
    public let root: URL
    let home: TestClaudeHome
    private var server: RunningProcess?
    private let logLock = Mutex("")
    /// This daemon's share of the machine-wide cap (see DaemonSlot), held while the server runs.
    private var slot: DaemonSlot?

    public var url: URL { URL(string: "http://127.0.0.1:\(port)")! }


    /// This daemon as a hub: its address.
    public var link: HubLink { HubLink(url: url) }

    /// A client for this daemon.
    public func api(token: String? = TestDaemon.token, timeout: TimeInterval = 5) -> FardeskAPI {
        FardeskAPI(baseURL: url, token: token, timeout: timeout)
    }

    /// The daemon runs inside the test sandbox (FARDESK_TEST_SANDBOX, as in the daemon's own tests): it never looks at
    /// or types into a real tmux server, session inbox or terminal. Without it, a kill with --close-tab walked the
    /// seeded process's ancestors up to the tmux pane the test runner itself ran in, and closed it.
    /// The sandbox, and a Codex home and a pi home inside it that do not exist: a test daemon never lists the real Codex or pi chats of
    /// the computer the tests run on (the default would be ~/.codex).
    /// FARDESK_LABEL is emptied: a test run from a session that the real daemon started inherits its service label, and a
    /// test daemon with that label would run the real installer for a package posted to it (it now answers "cannot update itself").
    public var daemonEnvironment: [String: String] {
        let noPiHome = root.appending(path: "no-pi-home").path
        return [
            "FARDESK_TEST_SANDBOX": root.path, "CODEX_HOME": root.appending(path: "no-codex-home").path, "PI_CODING_AGENT_DIR": noPiHome,
            "PI_CODING_AGENT_SESSION_DIR": noPiHome, "FARDESK_LABEL": "",
            // A daemon lists no chat that runs in the temp folder; this one lives there itself (daemon/fardeskd/vitest.config.ts).
            "FARDESK_AUTOMATION_ROOTS": "/fardesk-test-no-automation-root",
        ]
    }
    public var hookSocket: URL { stateDirectory.appending(path: "hook.sock") }

    init(port: Int, root: URL, home: TestClaudeHome, configURL: URL, stateDirectory: URL) {
        self.port = port
        self.root = root
        self.home = home
        self.configURL = configURL
        self.stateDirectory = stateDirectory
    }

    /// Starts a daemon, runs `body`, and always stops the daemon and its helper processes. `port`: for daemons that name
    /// each other in their configs; nil: a free one.
    @discardableResult
    public static func with<Result: Sendable>(
        isolation: isolated (any Actor)? = #isolation,
        port: Int? = nil,
        sessions: [SeedSession] = SeedSession.standard,
        configOverrides: [String: any Sendable] = [:],
        _ body: (TestDaemon) async throws -> Result
    ) async throws -> Result {
        let daemon = try await start(port: port, sessions: sessions, configOverrides: configOverrides)
        do {
            let result = try await body(daemon)
            await daemon.stop()
            return result
        } catch {
            await daemon.stop()
            throw error
        }
    }

    public static func start(
        port: Int? = nil,
        sessions: [SeedSession] = SeedSession.standard,
        configOverrides: [String: any Sendable] = [:]
    ) async throws -> TestDaemon {
        guard FileManager.default.fileExists(atPath: RepoPaths.daemonMain.path) else {
            throw TestDaemonError.notBuilt(RepoPaths.daemonMain.path)
        }
        let root = try makeTemporaryDirectory()
        let home = TestClaudeHome(directory: root.appending(path: "claude", directoryHint: .isDirectory))
        try home.seed(sessions)
        let state = root.appending(path: "state", directoryHint: .isDirectory)
        let port = try port ?? freePort()
        let configURL = root.appending(path: "config.json")
        let daemon = TestDaemon(port: port, root: root, home: home, configURL: configURL, stateDirectory: state)
        try daemon.writeConfig(overrides: configOverrides)
        try await daemon.launch()
        return daemon
    }

    public func transcriptURL(sessionID: String) -> URL { home.transcriptURL(sessionID) }

    /// Appends one raw JSON line to a session's transcript, as Claude Code would.
    public func appendLine(_ raw: String, toSession sessionID: String) throws {
        let handle = try FileHandle(forWritingTo: transcriptURL(sessionID: sessionID))
        try handle.seekToEnd()
        try handle.write(contentsOf: Data((raw + "\n").utf8))
        try handle.close()
    }

    /// Stops the daemon process (SIGTERM) and waits for it; the port and config stay for `launch`.
    public func stopServer() async {
        guard let server else { releaseSlot(); return }
        server.terminate()
        let result = await server.result()
        logLock.withLock { $0 += result.output + result.error }
        self.server = nil
        releaseSlot()
    }

    /// The daemon stops answering without going away, like a computer on a dead link; `thaw` before it is stopped.
    public func freeze() { server?.suspend() }
    public func thaw() { server?.resume() }

    /// Everything the daemon process printed to stdout and stderr in the runs that have ended (after `stopServer`).
    public var log: String { logLock.withLock { $0 } }

    /// Every file under this daemon's folder (state, audit, config, Claude home) as text, for tests that prove a value is written nowhere.
    public func allFileText() -> String {
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey])
        var text = ""
        while let url = files?.nextObject() as? URL {
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
                  let data = try? Data(contentsOf: url) else { continue }
            text += String(decoding: data, as: UTF8.self)
        }
        return text
    }

    private func releaseSlot() {
        slot?.release()
        slot = nil
    }

    public func launch() async throws {
        if slot == nil { slot = await DaemonSlot.acquire() }
        do {
            try await launchServer()
        } catch {
            releaseSlot()
            throw error
        }
    }

    private func launchServer() async throws {
        let server = try RunningProcess(
            executable: "/usr/bin/env",
            arguments: ["node", RepoPaths.daemonMain.path, "serve", "--config", configURL.path],
            environment: daemonEnvironment
        )
        self.server = server
        try await waitUntilAnswering(server)
    }

    /// Stops the daemon and its helper processes and removes its folder (config, state, audit log, Claude home): a test
    /// run leaves nothing in /tmp. Read `allFileText()` before this, or stop only the server with `stopServer`.
    public func stop() async {
        await stopServer()
        home.stopChildren()
        removeTemporaryDirectory(root)
    }

    /// Runs `fardeskd <arguments> --config <config>` to completion.
    public func runCommand(_ arguments: [String], stdin: String = "") async throws -> ProcessResult {
        try await RunningProcess.run("node", [RepoPaths.daemonMain.path] + arguments + ["--config", configURL.path], stdin: stdin, environment: daemonEnvironment)
    }


    // MARK: Private

    private func writeConfig(overrides: [String: any Sendable]) throws {
        var config: [String: Any] = [
            "name": "test-box",
            "token": Self.token,
            "bind": ["address": "127.0.0.1", "port": port],
            "claudeHomes": [home.directory.path],
            "stateDir": stateDirectory.path,
            "intervals": ["registryPollMs": 100, "transcriptPollMs": 50, "pingMs": 1000],
            "permissionTimeoutSeconds": 60,
            // The seeded transcripts name invented folders: show their ended sessions anyway.
            "sessions": ["tidyList": false],
        ]
        for (key, value) in overrides { config[key] = value }
        try JSONSerialization.data(withJSONObject: config).write(to: configURL)
    }

    private func waitUntilAnswering(_ server: RunningProcess) async throws {
        for _ in 0..<200 {
            if let machine = try? await api(timeout: 2).machine(), !machine.name.isEmpty { return }
            guard server.isRunning else { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        server.terminate()
        throw TestDaemonError.neverAnswered(await server.result().error)
    }
}

/// Removes a test's temp folder at the end of its scope. A folder that is already gone is fine (a second stop); a
/// removal that fails is said on stderr and does not fail the test: the folder is only left behind in /tmp.
/// Folders inside are made writable for the owner first: tests that check a failed write leave read-only folders
/// (mode 0o500), and those made every removal fail with "Operation not permitted" (#439).
public func removeTemporaryDirectory(_ directory: URL) {
    guard FileManager.default.fileExists(atPath: directory.path) else { return }
    do {
        try makeFoldersWritable(in: directory)
        try FileManager.default.removeItem(at: directory)
    } catch {
        FileHandle.standardError.write(Data("test support: could not remove \(directory.path): \(error)\n".utf8))
    }
}

/// Adds owner read, write and search to `directory` and every folder below it (never follows a link).
private func makeFoldersWritable(in directory: URL) throws {
    let ownerAll: Int = 0o700
    var folders = [directory.path]
    while let folder = folders.popLast() {
        let attributes = try FileManager.default.attributesOfItem(atPath: folder)
        guard attributes[.type] as? FileAttributeType == .typeDirectory else { continue }
        let mode = (attributes[.posixPermissions] as? Int) ?? 0
        if mode & ownerAll != ownerAll {
            try FileManager.default.setAttributes([.posixPermissions: mode | ownerAll], ofItemAtPath: folder)
        }
        folders += try FileManager.default.contentsOfDirectory(atPath: folder).map { "\(folder)/\($0)" }
    }
}
