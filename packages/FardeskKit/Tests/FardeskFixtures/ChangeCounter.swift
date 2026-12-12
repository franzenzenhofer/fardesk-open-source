import Foundation

/// Counts how often something fired, from any thread (`withObservationTracking` and the writers' callbacks report on
/// their own thread). The one counter of the test targets.
public final class ChangeCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    public init() {}

    public var value: Int { lock.withLock { count } }
    public func bump() { lock.withLock { count += 1 } }
}
