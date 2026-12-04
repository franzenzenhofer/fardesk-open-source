import Foundation

/// Counts how often an observation fired, from any thread (`withObservationTracking` reports on the changing one).
final class ChangeCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var value: Int { lock.withLock { count } }
    func bump() { lock.withLock { count += 1 } }
}
