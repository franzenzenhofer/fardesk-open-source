import FardeskModels
import FardeskStore
import SwiftUI

/// An action on one chat, tapped in its Actions menu, its row's context menu or on Older chats: one way to run it and
/// one set of words for it (`ChatActionWords.started`, `.failed`). Tapped on a list, nothing of the chat is on screen,
/// so the list says at once what was started and, when it did not work, that it did not.
@MainActor
struct ChatRowAction {
    let model: AppModel
    let coordinator: SessionCoordinator
    let ref: SessionRef
    let title: String

    /// An action that ends in another chat (or this one), opened when it exists. A second tap while it runs does
    /// nothing (`SessionCoordinator.runningRowActions`); false then.
    ///
    /// Navigates only while the original navigation intent is still current: when the user opened another chat
    /// in the meantime, the completed result stays accessible from the list (#550).
    @discardableResult
    func move(_ name: String, _ action: @escaping (SessionRef) async -> SessionRef?) -> Bool {
        guard coordinator.runningRowActions.insert(ref).inserted else { return false }
        let onList = startedOnList(name)
        let snapshot = coordinator.navigationGuard.takeSnapshot()
        Task {
            let opened = await action(ref)
            coordinator.runningRowActions.remove(ref)
            if coordinator.navigationGuard.isCurrent(snapshot) {
                coordinator.selection = opened ?? coordinator.selection
            }
            if opened == nil, onList { model.tell(ChatActionWords.failed(name, title: title), failed: true) }
        }
        return true
    }

    /// An action that stays where it is: the list says it at once and says when it did not work.
    func say(_ name: String, _ action: @escaping () async -> Bool) {
        let onList = startedOnList(name)
        Task {
            let done = await action()
            if !done, onList { model.tell(ChatActionWords.failed(name, title: title), failed: true) }
        }
    }

    /// True when the chat is not the one on screen; the list then says the action started.
    private func startedOnList(_ name: String) -> Bool {
        let onList = coordinator.selection != ref
        if onList { model.tell(ChatActionWords.started(name, title: title), failed: false) }
        return onList
    }

    /// Whether `move` runs for this chat right now.
    var isRunning: Bool { coordinator.runningRowActions.contains(ref) }
}
