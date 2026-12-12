import Foundation
import Synchronization

/// How long the speech finalizer may run after Stop (#416). A finalizer that never ends must not keep the composer in
/// "Finishing..." for ever: at the deadline the words heard so far are used.
public enum DictationDeadline {
    public static let finishing: Duration = .seconds(4)

    /// Runs `work` and returns true when it ended within `limit`. When the limit comes first the result is false at
    /// once: `work` is cancelled and left to end on its own, the caller does not wait for it.
    public static func run(within limit: Duration, _ work: @escaping @Sendable () async -> Void) async -> Bool {
        await withCheckedContinuation { continuation in
            let once = ResumeOnce(continuation)
            let worker = Task {
                await work()
                once.resume(true)
            }
            Task {
                try? await Task.sleep(for: limit)
                if once.resume(false) { worker.cancel() }
            }
        }
    }
}

/// Resumes a continuation with the first answer only.
private final class ResumeOnce: Sendable {
    private let continuation: Mutex<CheckedContinuation<Bool, Never>?>

    init(_ continuation: CheckedContinuation<Bool, Never>) {
        self.continuation = Mutex(continuation)
    }

    /// True when this answer was the first.
    @discardableResult
    func resume(_ value: Bool) -> Bool {
        let waiting = continuation.withLock { held in
            let first = held
            held = nil
            return first
        }
        waiting?.resume(returning: value)
        return waiting != nil
    }
}
