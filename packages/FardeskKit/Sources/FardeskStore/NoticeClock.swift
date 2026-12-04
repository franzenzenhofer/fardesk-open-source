import Foundation

/// When the notice of one place is on screen (chat feel spec 5.5). A notice is a row in the place it belongs to (a
/// chat's feed or the list), never a toast over the whole app. A done or info notice stays `onScreen` and then goes by
/// itself; a running one stays until the next notice replaces it, and a failure or a notice that opens a chat stays
/// until it is dismissed. A new notice always replaces the current one and starts its own time.
///
/// The rows slide and fade in and out with the state preset (`MotionPreset.state`, critically damped, inside the spec's
/// 0.25 to 0.35 s for banners and toasts). Like `SpinnerClock` this is a value with an injected clock: times are seconds
/// on any steady clock, and the decision says what is on screen at `now` and when that changes next.
public struct NoticeClock: Equatable, Sendable {
    /// 4 s on screen, counted from the moment the notice starts to come in.
    public static let onScreen: TimeInterval = 4

    public private(set) var notice: ActionFeedback?
    private var shownAt: TimeInterval = 0

    public init() {}

    /// True when `notice` goes by itself: a done or info notice that opens nothing.
    public static func goesByItself(_ notice: ActionFeedback) -> Bool {
        (notice.state == .succeeded || notice.state == .info) && notice.opens == nil
    }

    /// `notice` comes in at `now`, in place of the one shown.
    public mutating func show(_ notice: ActionFeedback, at now: TimeInterval) {
        self.notice = notice
        shownAt = now
    }

    /// The notice is dismissed (or its place was left): nothing shows.
    public mutating func dismiss() {
        notice = nil
    }

    /// What is on screen at `now`, and when that changes next without a new show or dismiss.
    public func decision(at now: TimeInterval) -> NoticeDecision {
        guard let notice else { return NoticeDecision(notice: nil, nextChange: nil) }
        guard Self.goesByItself(notice) else { return NoticeDecision(notice: notice, nextChange: nil) }
        let goes = shownAt + Self.onScreen
        return now < goes ? NoticeDecision(notice: notice, nextChange: goes) : NoticeDecision(notice: nil, nextChange: nil)
    }
}

/// The notice on screen at one moment, and when to ask again (nil: nothing changes until a new show or dismiss).
public struct NoticeDecision: Equatable, Sendable {
    public let notice: ActionFeedback?
    public let nextChange: TimeInterval?
}
