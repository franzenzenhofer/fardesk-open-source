import Testing
import Foundation

private let tempPrefix = "fdk-"

/// A short real temp directory in the run folder (macOS temp paths are symlinks; Unix socket paths must stay
/// short). It goes with the run folder when the test process exits (#439).
public func makeTemporaryDirectory() throws -> URL {
    try TestRunFolder.folder(tempPrefix)
}

/// A free TCP port of this test process's own (`TestPorts`), for a server that must know it before it listens.
public func freePort() throws -> Int { try TestPorts.next() }

/// Polls `check` until it returns true or the timeout passes.
public func waitUntil(
    timeout: Duration = .seconds(10),
    _ check: @Sendable () async throws -> Bool
) async throws -> Bool {
    let deadline = ContinuousClock.now + timeout
    while ContinuousClock.now < deadline {
        if try await check() { return true }
        try await Task.sleep(for: .milliseconds(50))
    }
    return false
}

/// A condition a test waited for that never held: the test fails once, and the error names the condition.
public struct WaitTimedOut: Error, CustomStringConvertible {
    public let what: String
    public let timeout: Duration

    public init(what: String, timeout: Duration) {
        self.what = what
        self.timeout = timeout
    }

    public var description: String { "waited \(timeout) for \(what), it never happened" }
}

/// Polls `condition` on the main actor until it holds; throws `WaitTimedOut` naming `what` when the time is up.
/// Main-actor tests call it directly, without wrapping the check in `MainActor.run`.
@MainActor
public func eventually(
    _ what: String,
    timeout: Duration = .seconds(10),
    every interval: Duration = .milliseconds(10),
    _ condition: @MainActor () async throws -> Bool
) async throws {
    let deadline = ContinuousClock.now + timeout
    while try await !condition() {
        guard ContinuousClock.now < deadline else { throw WaitTimedOut(what: what, timeout: timeout) }
        try await Task.sleep(for: interval)
    }
}

/// What the built daemon in daemon/fardeskd/dist can do, so tests of newer routes can skip with a reason.
public enum DaemonCapabilities {
    /// The tests run against this checkout's daemon build, not against an older release (the cross-version gate sets
    /// FARDESK_TEST_DAEMON_MAIN). A test of a route or feature the previous release does not have is enabled only here:
    /// the app does not call it on a machine without the feature (docs/VERSIONING.md, section 4).
    public static let isCurrentBuild = (ProcessInfo.processInfo.environment["FARDESK_TEST_DAEMON_MAIN"] ?? "").isEmpty

    public static let newerThanPreviousReleaseReason: Comment = "a route of a release newer than the daemon under test (cross-version gate)"
}
