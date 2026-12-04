import Foundation

/// A run of hub polls that failed one after the other. The hub is called unreachable only once the run has lasted
/// the grace period; the first answer ends the run.
struct HubFailureRun: Equatable {
    /// When the first failed poll of the run was started.
    let startedAt: Date
    private(set) var failures = 0

    init(startedAt: Date) {
        self.startedAt = startedAt
    }

    mutating func recordFailure() {
        failures += 1
    }

    /// The first failure of the run: the one time the wait is written to the event log.
    var isFirst: Bool { failures == 1 }

    func graceIsOver(grace: TimeInterval, now: Date) -> Bool {
        now.timeIntervalSince(startedAt) >= grace
    }
}
