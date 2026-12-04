import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Every haptic of the app, one function per event (chat feel spec 0.7 and 7): haptics mark a state change, not a tap,
/// so plain buttons such as Send have none. iPhone and iPad only; on the Mac every function does nothing. Call on the
/// main thread. The notification generator lives as long as the app and is prepared again after each use; an impact
/// generator is made and prepared right before it fires. A layout test fails on a generator or a `sensoryFeedback`
/// anywhere else.
@MainActor
enum Haptics {
    // MARK: The map of the spec

    /// A swipe on a bubble crossed its threshold (quote or details).
    static func thresholdCrossed() { impact(.light) }
    /// A long-press menu opened.
    static func menuOpened() { impact(.medium, intensity: 0.8) }
    /// The finger moved onto another row of an open menu.
    static func menuRowChanged() { impact(.light) }
    /// A voice recording started.
    static func voiceStarted() { impact(.light) }
    /// A voice recording locked, so it goes on without the finger.
    static func voiceLocked() { impact(.medium) }
    /// A voice recording is sent.
    static func voiceSent() { impact(.medium) }
    /// A voice recording is thrown away.
    static func voiceCancelled() { notify(.warning) }
    /// A composer button beside the field was tapped: "+" or the mic.
    static func composerButtonTapped() { impact(.light) }
    /// The camera took a picture.
    static func pictureTaken() { impact(.medium) }
    /// The scanner read a pairing code.
    static func pairingCodeScanned() { impact(.medium) }

    // MARK: State changes (ticket 201)

    /// The tick of a change of state, from the one map `StateTick.tick(for:)`: a light tick when an action of the
    /// owner took effect, a warning when a message failed, nothing for nil.
    static func play(_ tick: StateTick?) {
        switch tick {
        case .tookEffect?: impact(.light)
        case .warning?: notify(.warning)
        case nil: break
        }
    }

    // MARK: Kept from before the map (not in the spec; the feel the app had)

    /// An action that changes something on a computer was chosen (a card choice, a menu or swipe action, pin, restore,
    /// unmute, revoke, start a chat).
    static func actionChosen() { impact(.medium) }
    /// A lighter action was chosen: load a feed again, open the coordinator about an update.
    static func lightActionChosen() { impact(.light) }
    /// Something the user asked for went through (a pairing, a picture request to the coordinator).
    static func succeeded() { notify(.success) }
    /// Something the user did failed (a send, a start, an action).
    static func failed() { notify(.error) }

    // MARK: Generators

    #if os(iOS)
    private static let notification: UINotificationFeedbackGenerator = {
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        return generator
    }()

    private static func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle, intensity: CGFloat = 1) {
        let generator = UIImpactFeedbackGenerator(style: style)
        generator.prepare()
        generator.impactOccurred(intensity: intensity)
    }

    private static func notify(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        notification.notificationOccurred(type)
        notification.prepare()
    }
    #else
    private enum ImpactStyle { case light, medium }
    private enum NotificationType { case success, warning, error }
    private static func impact(_ style: ImpactStyle, intensity: CGFloat = 1) {}
    private static func notify(_ type: NotificationType) {}
    #endif
}

extension View {
    /// Plays `haptic` each time `trigger` changes (as `sensoryFeedback` did), through the one helper.
    func haptic<Trigger: Equatable>(_ haptic: @escaping @MainActor () -> Void, trigger: Trigger) -> some View {
        onChange(of: trigger) { haptic() }
    }
}
