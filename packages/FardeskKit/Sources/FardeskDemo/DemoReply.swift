import Foundation

/// Which canned answer the pretend Claude gives. A message with exactly a trigger text picks one, so a UI test can
/// ask for the answer it needs.
public enum DemoReply: Sendable {
    case standard
    /// Comes late, so a test can scroll up first and watch a row arrive on its own.
    case late
    /// Taller than a phone screen, so a test can watch a feed that fitted start to scroll.
    case long
    /// A step starts running and the turn goes on for minutes: every message written meanwhile waits below the running
    /// step (ticket 248, one sign of work).
    case runningStep

    public static let lateTrigger = "late row please"
    public static let longTrigger = "long answer please"
    public static let runningStepTrigger = "run a long step please"
    /// The running step the trigger adds, as the feed names it.
    public static let runningStepTitle = "Running swift test"
    static let runningStepDelay = Duration.seconds(120)
    static let lateDelay = Duration.seconds(10)
    static let longParagraphs = 14

    public init(for message: String) {
        switch message {
        case Self.lateTrigger: self = .late
        case Self.longTrigger: self = .long
        case Self.runningStepTrigger: self = .runningStep
        default: self = .standard
        }
    }

    var text: String {
        switch self {
        case .standard: DemoWorld.replyText
        case .late: "A late row from the demo."
        case .runningStep: "The long step is done."
        case .long:
            (1...Self.longParagraphs).map { "Paragraph \($0) of a long demo answer about scrolling to the end." }
                .joined(separator: "\n\n") + "\n\nLong answer end marker."
        }
    }

    func delay(standard: Duration) -> Duration {
        switch self {
        case .late: Self.lateDelay
        case .runningStep: Self.runningStepDelay
        case .standard, .long: standard
        }
    }
}
