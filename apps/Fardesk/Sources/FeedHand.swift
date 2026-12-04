import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Tells the feed's renderer when the owner's hand is busy on the feed (chat feel spec 1.9): a finished render waits
/// until the keyboard stopped moving, the long-press menu closed, the drag ended and the row that arrived has faded
/// in, and lands on that event (`FeedLanding`; one second at the longest, whatever event is missed).
///
/// One per feed view, handed to the rows through the environment. The rows report; they never read the renderer.
@MainActor
final class FeedHand {
    /// Set by the feed view when it starts its renderer.
    weak var renderer: FeedRenderer?

    func began(_ hold: FeedHold) { renderer?.began(hold) }
    func ended(_ hold: FeedHold) { renderer?.ended(hold) }

    /// A bubble of row `rowID` is being dragged (swipe to reply, swipe for details): call `dragEnded` when it is let go.
    func dragBegan(_ rowID: String) { began(.drag(rowID)) }
    func dragEnded(_ rowID: String) { ended(.drag(rowID)) }
}

extension EnvironmentValues {
    /// The hand of the feed the view is in; nil outside a feed.
    @Entry var feedHand: FeedHand?
}

extension View {
    /// The keyboard's moves hold the feed's renders: from will show to did show, and from will hide to did hide. The
    /// Mac has no keyboard that moves.
    @ViewBuilder
    func keyboardHoldsFeed(_ hand: FeedHand) -> some View {
        #if os(iOS)
        onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in hand.began(.keyboard) }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in hand.ended(.keyboard) }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in hand.began(.keyboard) }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in hand.ended(.keyboard) }
        #else
        self
        #endif
    }

    /// While this view is on screen, the feed's renders wait for `hold` (a menu's items are on screen while it is open).
    func holdsFeed(_ hold: FeedHold, hand: FeedHand?) -> some View {
        onAppear { hand?.began(hold) }
            .onDisappear { hand?.ended(hold) }
    }
}
