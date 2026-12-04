import Foundation

/// Decides, from the layouts the chat feed's scroll view measured (`FeedView.geometryChanged`), the two moments the
/// owner sees: the chat's rows are drawn for the first time, and a message just sent is on screen as a bubble. Not
/// `onAppear` of the screen: a screen appears before its rows have a size.
public struct FeedFrameMarks: Sendable {
    public enum Mark: Equatable, Sendable {
        /// The first layout in which the scroll view has rows (it exists only when there are rows to show).
        case rowsDrawn
        /// After a send: the feed grew and its end is in sight.
        case bubbleOnScreen
    }

    /// A send whose bubble did not show within this is not measured (the send did not add a row to this feed).
    public static let bubbleWait: TimeInterval = 5

    private var rowsSeen = false
    private var sentAt: Date?
    private var grown = false

    public init() {}

    /// The owner sent a message from this chat.
    public mutating func sent(at now: Date) {
        sentAt = now
        grown = false
    }

    /// One measured layout; returns the moments it completes.
    public mutating func measured(from old: FeedPinning.Viewport, to new: FeedPinning.Viewport, at now: Date) -> [Mark] {
        var marks: [Mark] = []
        if !rowsSeen, new.contentHeight > 0 {
            rowsSeen = true
            marks.append(.rowsDrawn)
        }
        guard let sentAt else { return marks }
        guard now.timeIntervalSince(sentAt) <= Self.bubbleWait else {
            self.sentAt = nil
            return marks
        }
        if new.contentHeight > old.contentHeight { grown = true }
        if grown, new.isAtEnd {
            self.sentAt = nil
            marks.append(.bubbleOnScreen)
        }
        return marks
    }
}

/// "Event to row" arrives with every streamed row, many a second while Claude works: the telemetry queue gets the worst
/// of them at most once per `gap`, never one event per row.
public struct WorstOfReport: Sendable {
    public static let gap: TimeInterval = 10

    public struct Report: Equatable, Sendable {
        public let worst: TimeInterval
        public let count: Int
    }

    private var worst: TimeInterval?
    private var count = 0
    private var lastReport: Date?

    public init() {}

    /// Adds one measurement; returns the report when one is due now.
    public mutating func add(_ value: TimeInterval, at now: Date) -> Report? {
        worst = max(worst ?? value, value)
        count += 1
        if let lastReport, now.timeIntervalSince(lastReport) < Self.gap { return nil }
        lastReport = now
        return flush()
    }

    /// What is held and not reported yet (the chat closes); nil when nothing is held.
    public mutating func flush() -> Report? {
        guard let worst else { return nil }
        defer { self.worst = nil; count = 0 }
        return Report(worst: worst, count: count)
    }
}
