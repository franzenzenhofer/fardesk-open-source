import SwiftUI

/// A row added at the very end while the feed follows its end (`FeedChanges.animatedInserts`): the new own bubble, the
/// new answer. It fades in where it stands. Only the row's opacity moves, nothing that takes space or shifts the row: the
/// layout of the feed lands at once, without animation, so the feed's end and the scroll position are final in the same
/// update, nothing writes a position while the row fades, and the row is never drawn lower than its place (under the
/// composer).
///
/// Decided once, when the row first appears: a row that was on screen already never hides again, whatever a later
/// render says (the "New activity" pill turns following on while older inserts are still listed).
///
/// While it fades, the feed's next render waits (`FeedHand`, spec 1.9) and lands when the fade is done.
struct ArrivesAtEnd: ViewModifier {
    @Environment(\.feedHand) private var hand
    let id: String
    @State private var hidden: Bool

    init(id: String, isNew: Bool) {
        self.id = id
        _hidden = State(initialValue: isNew)
    }

    func body(content: Content) -> some View {
        content
            .opacity(hidden ? 0 : 1)
            .onAppear {
                guard hidden else { return }
                hand?.began(.rowAnimation(id))
                Motion.animate(Motion.fade) { hidden = false } completion: { hand?.ended(.rowAnimation(id)) }
            }
            .onDisappear { hand?.ended(.rowAnimation(id)) }
    }
}

extension View {
    /// The update that brings a new render lands with animations switched off (chat feel spec 1.7): a transaction that
    /// disables them, never a zero-length one, which would make SwiftUI rebuild rows instead of reusing them. Only the
    /// update of `serial` is touched; a row's own animation after it (`ArrivesAtEnd`, a picture that loads) is its own.
    func landsWithoutAnimation(serial: Int) -> some View {
        transaction(value: serial) { transaction in
            transaction.disablesAnimations = true
            transaction.animation = nil
        }
    }
}
