import Testing
import Foundation

private let tempPrefix = "fdk-"

/// A short real temp directory (macOS temp paths are symlinks; Unix socket paths must stay short).
public func makeTemporaryDirectory() throws -> URL {
    let base = URL(filePath: "/tmp", directoryHint: .isDirectory)
    let directory = base.appending(path: tempPrefix + String(UUID().uuidString.prefix(8)), directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

public func freePort() throws -> Int {
    let descriptor = socket(AF_INET, SOCK_STREAM, 0)
    guard descriptor >= 0 else { throw TestDaemonError.noFreePort }
    defer { close(descriptor) }
    var address = sockaddr_in()
    address.sin_family = sa_family_t(AF_INET)
    address.sin_addr.s_addr = inet_addr("127.0.0.1")
    address.sin_port = 0
    let bound = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let named = withUnsafeMutablePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(descriptor, $0, &length) }
    }
    guard bound == 0, named == 0 else { throw TestDaemonError.noFreePort }
    return Int(UInt16(bigEndian: address.sin_port))
}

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
