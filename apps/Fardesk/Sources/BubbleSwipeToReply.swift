import FardeskStore
import SwiftUI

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
    private enum Phase { case waiting, swiping, ignored }

    @Environment(AppModel.self) private var model
    @Environment(\.attachmentSession) private var session
    @Environment(\.feedHand) private var hand
    let rowID: String
    let text: String
    @State private var phase = Phase.waiting
    @State private var travel = 0.0
    @State private var popped = false

    func body(content: Content) -> some View {
        if session == nil || text.isEmpty {
            content
        } else {
            content
                .offset(x: ReplySwipe.shown(travel))
                .background(alignment: .leading) { icon }
                .simultaneousGesture(drag)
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

    private var drag: some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .onChanged { moved(by: $0) }
            .onEnded { _ in finish() }
    }

    private func moved(by drag: DragGesture.Value) {
        if phase == .waiting {
            let starts = ReplySwipe.starts(dx: drag.translation.width, dy: drag.translation.height, startX: drag.startLocation.x)
            phase = starts ? .swiping : .ignored
            if starts { hand?.dragBegan(rowID) }
        }
        guard phase == .swiping else { return }
        travel = max(drag.translation.width, 0)
        let passed = ReplySwipe.passed(travel)
        guard passed != popped else { return }
        withAnimation(Motion.pop) { popped = passed }
        if passed { Haptics.lightActionChosen() }
    }

    private func finish() {
        let replies = phase == .swiping && ReplySwipe.passed(travel)
        release()
        if replies, let session { model.reply(to: rowID, quoting: text, in: session) }
    }

    /// The finger is up (or the row is gone): the row goes back and the feed may land its renders again.
    private func release() {
        if phase == .swiping { hand?.dragEnded(rowID) }
        phase = .waiting
        popped = false
        withAnimation(Motion.state) { travel = 0 }
    }
}
#else
private struct BubbleSwipeToReply: ViewModifier {
    let rowID: String
    let text: String

    func body(content: Content) -> some View { content }
}
#endif
