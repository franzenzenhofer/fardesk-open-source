import Foundation
import Observation

/// How far the files of each message on its way have gone up (#185, #165): the bytes URLSession reports as sent, never
/// a guess. A message has an entry only while its files upload; once the last one is stored the text goes and the entry
/// is gone, so Cancel is offered exactly while cancelling cannot reach the text. Only the ring on the picture reads it,
/// so a progress step redraws nothing else of the chat.
@MainActor
@Observable
public final class UploadProgress {
    /// One message's files: `sent` of `total` bytes.
    public struct Transfer: Equatable, Sendable {
        public let sent: Int64
        public let total: Int64

        /// The share sent, nil while nothing was counted yet: the ring then turns instead of showing a value.
        public var fraction: Double? {
            guard sent > 0, total > 0 else { return nil }
            return min(1, Double(sent) / Double(total))
        }

        /// In whole percent, the steps the ring moves in.
        var step: Int { Int((fraction ?? 0) * 100) }
    }

    public private(set) var transfers: [UUID: Transfer] = [:]

    public init() {}

    public func transfer(_ id: UUID) -> Transfer? { transfers[id] }

    func begin(_ id: UUID, total: Int64) {
        transfers[id] = Transfer(sent: 0, total: total)
    }

    /// A count of the system: only forward (reports can arrive out of order), only for a transfer that still runs (a late
    /// report never brings an ended one back), and only when the whole percent changed, so the ring is not redrawn for
    /// every packet.
    func update(_ id: UUID, sent: Int64) {
        guard let current = transfers[id], sent > current.sent else { return }
        let next = Transfer(sent: min(sent, current.total), total: current.total)
        guard next.step != current.step || current.fraction == nil else { return }
        transfers[id] = next
    }

    func end(_ id: UUID) {
        transfers[id] = nil
    }
}
