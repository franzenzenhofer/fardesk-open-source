import FardeskModels
import Foundation

extension SessionSummary {
    /// Whether `newer` is this very session except for an `updatedAt` less than `resolution` apart. While a chat works
    /// its `updatedAt` moves on every transcript poll; nothing a row shows changes with it, so such an event is quiet.
    func isOnlyTouched(by newer: SessionSummary, within resolution: TimeInterval) -> Bool {
        guard abs(newer.updatedAt.timeIntervalSince(updatedAt)) < resolution else { return false }
        var aligned = newer
        aligned.updatedAt = updatedAt
        return aligned == self
    }
}
