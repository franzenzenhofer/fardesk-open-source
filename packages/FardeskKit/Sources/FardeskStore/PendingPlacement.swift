import FardeskModels
import Foundation

/// Where the bubbles of messages in flight sit in the feed. A message the machine took into the session is a real
/// message of the conversation, so it goes where it was written, above the answers that react to it. Without this,
/// a message whose transcript row is not on the phone (the loaded window moved on while Claude kept working, or the
/// row has not come yet) would stay below every newer answer and look like the newest thing said.
/// A message the computer took while Claude was busy (sent) is also part of it: it sorts by its send time too, so it never
/// sits below a newer message (#446). Messages that did not reach the session (queued, sending, failed) stay at the end.
public struct PendingPlacement: Equatable, Sendable {
    /// The messages to show before the block with that id, oldest first.
    public let before: [String: [PendingMessage]]
    /// The messages to show after the last block, oldest first.
    public let atEnd: [PendingMessage]

    public init(_ pending: [PendingMessage], in feed: SessionFeed) {
        var before: [String: [PendingMessage]] = [:]
        var atEnd: [PendingMessage] = []
        for message in pending {
            guard message.isPartOfConversation, let anchor = Self.blockID(after: message.createdAt, in: feed) else {
                atEnd.append(message)
                continue
            }
            before[anchor, default: []].append(message)
        }
        self.before = before
        self.atEnd = atEnd
    }

    /// The first block that holds a row written after `time`; nil when no row is newer.
    private static func blockID(after time: Date, in feed: SessionFeed) -> String? {
        guard let index = feed.rows.firstIndex(where: { $0.timestamp > time }) else { return nil }
        var covered = 0
        for block in feed.blocks {
            covered += block.rowCount
            if index < covered { return block.id }
        }
        return nil
    }
}

extension PendingMessage {
    /// The machine has it (put into the session, or kept for Claude's current turn): it is a message of the conversation
    /// and belongs at its time.
    var isPartOfConversation: Bool { state == .delivered || state == .sent }
}
