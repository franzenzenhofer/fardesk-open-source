import Foundation

/// How `AppModel.start()` runs: the full cold path (read the machine list, check the login, decode the disk cache)
/// on a real launch, or a resume that keeps what is already in memory and only reconnects what the background closed.
public enum StartKind: Equatable, Sendable {
    case cold
    case resume

    /// A resume needs a model that is ready and was only paused by `stop()`. Anything else (first launch, logged out,
    /// a model that never started) reads everything again.
    public static func decide(phase: AppModel.Phase, pausedInBackground: Bool) -> StartKind {
        phase == .ready && pausedInBackground ? .resume : .cold
    }
}
