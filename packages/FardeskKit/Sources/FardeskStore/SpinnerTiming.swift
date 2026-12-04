import Foundation

/// When the app's one spinner shows (chat feel spec 0 principle 8, 4.1 and 8: "never blip"). Times are seconds on any
/// steady clock; the app uses the system uptime. The spinner is hidden for a short delay after the work starts, so work
/// that ends at once shows no spinner at all, then it fades in, and once it is visible it may stay a minimum time, so it
/// never flickers off. The minimum never holds back content: a place where the spinner stands where the content will
/// stand uses `delayOnly`.
public struct SpinnerTiming: Equatable, Sendable {
    /// 50 ms, the spec's "spinner reveal delay" (section 8). Shorter than a frame or two of noticing: work that ends
    /// within it shows nothing.
    public static let revealDelay: TimeInterval = 0.05
    /// 0.5 s from the moment the spinner starts to fade in. The fade (`MotionPreset.fade`, 0.2 s) takes the first part,
    /// so the spinner is fully there for at least another 0.3 s: long enough to be read as "something is working"
    /// instead of a flicker, short enough not to feel slow. Common practice for a minimum spinner time is 0.4 to 0.5 s.
    public static let minimumShown: TimeInterval = 0.5
    /// How long the fade-in takes: the response of the fade preset every show-and-hide of the app uses.
    public static var fadeIn: TimeInterval { MotionPreset.fade.response }

    /// For a spinner that stands where the content will stand (it replaces a button, a picture or a status symbol):
    /// it waits for the delay and goes the moment the work ends, so the content shows at once.
    public static let delayOnly = SpinnerTiming(delay: revealDelay, minimum: 0)
    /// For a spinner beside content that does not wait for it (next to a button's words): it may stay its minimum time.
    public static let delayAndMinimum = SpinnerTiming(delay: revealDelay, minimum: minimumShown)

    /// Seconds from the start of the work until the spinner starts to fade in.
    public let delay: TimeInterval
    /// Seconds the spinner stays at least, counted from the start of its fade-in.
    public let minimum: TimeInterval

    public init(delay: TimeInterval, minimum: TimeInterval) {
        self.delay = delay
        self.minimum = minimum
    }

    /// What the spinner shows at `now` for work that started at `started` and ended at `ended` (nil while it runs), and
    /// when that changes next.
    public func decision(started: TimeInterval, ended: TimeInterval?, now: TimeInterval) -> SpinnerDecision {
        let appears = started + delay
        guard let ended else {
            if now < appears { return SpinnerDecision(phase: .hidden, nextChange: appears) }
            let faded = appears + Self.fadeIn
            return now < faded ? SpinnerDecision(phase: .fadingIn, nextChange: faded) : SpinnerDecision(phase: .shown, nextChange: nil)
        }
        guard ended > appears else { return SpinnerDecision(phase: .hidden, nextChange: nil) }
        let goes = max(ended, appears + minimum)
        return now < goes ? SpinnerDecision(phase: .held, nextChange: goes) : SpinnerDecision(phase: .hidden, nextChange: nil)
    }
}

/// What a spinner shows at one moment.
public enum SpinnerPhase: Equatable, Sendable {
    /// Not shown: the work has not run for the delay yet, it ended before that, or the spinner has gone.
    case hidden
    /// The work runs and the spinner is fading in.
    case fadingIn
    /// The work runs and the spinner is fully shown.
    case shown
    /// The work has ended; the spinner stays until its minimum time is over.
    case held
}

/// The phase now and when to ask again (nil: nothing changes until the work starts or ends).
public struct SpinnerDecision: Equatable, Sendable {
    public let phase: SpinnerPhase
    public let nextChange: TimeInterval?

    /// True while the spinner is on screen (fading in, shown or held).
    public var isVisible: Bool { phase != .hidden }
}

/// One spinner's memory of its work: when it started and ended. Work that starts again while the spinner is still on
/// screen continues it, without a second delay; otherwise a new start waits for the delay again.
public struct SpinnerClock: Equatable, Sendable {
    public let timing: SpinnerTiming
    public private(set) var started: TimeInterval?
    public private(set) var ended: TimeInterval?

    public init(timing: SpinnerTiming) {
        self.timing = timing
    }

    /// True between `begin` and `end`.
    public var isRunning: Bool { started != nil && ended == nil }

    /// The work starts at `now`. Nothing changes while it already runs.
    public mutating func begin(at now: TimeInterval) {
        guard !isRunning else { return }
        if !decision(at: now).isVisible { started = now }
        ended = nil
    }

    /// The work ends at `now`. Nothing changes when it does not run.
    public mutating func end(at now: TimeInterval) {
        guard isRunning else { return }
        ended = now
    }

    /// What the spinner shows at `now`; hidden for good when the work never started.
    public func decision(at now: TimeInterval) -> SpinnerDecision {
        guard let started else { return SpinnerDecision(phase: .hidden, nextChange: nil) }
        return timing.decision(started: started, ended: ended, now: now)
    }
}
