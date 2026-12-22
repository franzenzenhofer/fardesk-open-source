import Foundation

/// Keeps a writer's serial queue busy, as a long write does, until the returned closure runs or `seconds` passed.
/// The time limit keeps a test from hanging when the code under test waits for that queue on the test's own thread.
func holdQueue(_ queue: DispatchQueue, atMost seconds: TimeInterval = 2) -> @Sendable () -> Void {
    let gate = DispatchSemaphore(value: 0)
    queue.async { _ = gate.wait(timeout: .now() + seconds) }
    return { gate.signal() }
}
