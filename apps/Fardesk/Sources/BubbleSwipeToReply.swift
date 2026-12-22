import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#endif

extension View {
    /// Swipe right on a bubble to reply to it (#448, `ReplySwipe`): the row follows the finger, an arrow behind it pops at
    /// the threshold, and a release past it quotes `text` above the reply field. iPhone and iPad only; the Mac has the
    /// menu's Reply. Nothing when `text` is empty or the row has no chat to answer in.
    func swipesToReply(rowID: String, text: String) -> some View {
        modifier(BubbleSwipeToReply(rowID: rowID, text: text))
    }
}

#if os(iOS)
private struct BubbleSwipeToReply: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.attachmentSession) private var session
    @Environment(\.feedHand) private var hand
    let rowID: String
    let text: String
    @State private var swiping = false
    @State private var travel = 0.0
    @State private var popped = false

    func body(content: Content) -> some View {
        if session == nil || text.isEmpty {
            content
        } else {
            content
                .offset(x: ReplySwipe.shown(travel))
                .background(alignment: .leading) { icon }
                .gesture(ReplyPan(moved: moved, ended: finish, cancelled: release))
                .onDisappear { release() }
        }
    }

    private var icon: some View {
        Image(systemName: "arrowshape.turn.up.left.fill")
            .font(.title3)
            .foregroundStyle(.secondary)
            .scaleEffect(popped ? ReplySwipe.poppedScale : 1)
            .opacity(ReplySwipe.iconOpacity(travel))
            .offset(x: ReplySwipe.iconOffset(travel))
            .accessibilityHidden(true)
    }

    private func moved(by width: Double) {
        if !swiping {
            swiping = true
            hand?.dragBegan(rowID)
        }
        travel = max(width, 0)
        let passed = ReplySwipe.passed(travel)
        guard passed != popped else { return }
        withAnimation(Motion.pop) { popped = passed }
        if passed { Haptics.lightActionChosen() }
    }

    private func finish() {
        let replies = swiping && ReplySwipe.passed(travel)
        release()
        if replies, let session { model.reply(to: rowID, quoting: text, in: session) }
    }

    /// The finger is up (or the row is gone): the row goes back and the feed may land its renders again.
    private func release() {
        if swiping { hand?.dragEnded(rowID) }
        swiping = false
        popped = false
        withAnimation(Motion.state) { travel = 0 }
    }
}

/// The sideways drag of a bubble. It decides once, when the finger has moved: a drag that is no reply swipe
/// (`ReplySwipe.starts`) fails there and then, so the feed scrolls. A SwiftUI `DragGesture` cannot fail like that: it kept
/// every touch that began on a bubble, and the feed scrolled only from the margins (4.46.0, found on the owner's phone).
private struct ReplyPan: UIGestureRecognizerRepresentable {
    let moved: (Double) -> Void
    let ended: () -> Void
    let cancelled: () -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        switch pan.state {
        case .began, .changed: moved(pan.translation(in: nil).x)
        case .ended: ended()
        case .cancelled, .failed: cancelled()
        default: break
        }
    }

    final class Judge: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let speed = pan.velocity(in: nil)
            return ReplySwipe.starts(dx: speed.x, dy: speed.y, startX: pan.location(in: nil).x - pan.translation(in: nil).x)
        }

        /// The system's swipe back from anywhere in the page waits for the reply swipe; the feed's scrolling never does.
        func gestureRecognizer(_: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            other is UIPanGestureRecognizer && !(other.view is UIScrollView)
        }
    }
}
#else
private struct BubbleSwipeToReply: ViewModifier {
    let rowID: String
    let text: String

    func body(content: Content) -> some View { content }
}
#endif
