import Foundation

/// The haptic tick a change of state gives (round 12 row 7.2, chat feel spec 0.7 and 7): haptics mark a state change,
/// not a tap. A light tick when an action of the owner took effect, a warning tick once when a message failed; nothing
/// on Send, on plain taps, on scrolling, or for anything that arrives by itself. The app plays it (`Haptics.play`); the
/// Mac plays nothing.
public enum StateTick: Equatable, Sendable {
    /// An action of the owner took effect.
    case tookEffect
    /// A message of the owner failed for good.
    case warning

    /// What happened, as far as a haptic cares.
    public enum Event: Equatable, Sendable {
        /// The owner's answer on a card (a permission allowed or denied, a question answered, a plan decided, a request
        /// at the computer): `accepted` is false when the computer or the device's lock refused it.
        case cardAnswered(accepted: Bool)
        /// Resend from the message menu came back with this result.
        case resent(AppModel.SubmitResult)
        /// "Report to the Coordinator" changed from one control to the next (`FailureWay`).
        case reportChanged(from: FailureWay?, to: FailureWay?)
        /// A message of the owner is failed now (`isFailed`) and was not before (`wasFailed`), or the other way round.
        case messageFailure(wasFailed: Bool, isFailed: Bool)
        /// Send, a plain tap, a scroll, a row or a reply that arrived by itself: never a tick.
        case sent, tapped, scrolled, arrivedByItself
    }

    /// The one map from event to tick; nil is no tick.
    public static func tick(for event: Event) -> StateTick? {
        switch event {
        case .cardAnswered(let accepted): accepted ? .tookEffect : nil
        case .resent(let result): result == .failed ? nil : .tookEffect
        // Only the owner's own tap going through: "Reporting..." to "Reported". A kept report sent later by itself, or
        // a control that was already "Reported" when it was drawn, gives nothing.
        case .reportChanged(let from, let to): from == .reporting && to == .reported ? .tookEffect : nil
        case .messageFailure(let wasFailed, let isFailed): !wasFailed && isFailed ? .warning : nil
        case .sent, .tapped, .scrolled, .arrivedByItself: nil
        }
    }
}
