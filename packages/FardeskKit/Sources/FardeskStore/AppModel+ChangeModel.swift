import FardeskModels
import Foundation

extension MachineState {
    /// A mute or unmute was chosen: the row shows it now. Returns the state it had (to undo a refusal); nil for an unknown chat.
    @discardableResult
    public mutating func muteNow(_ muted: Bool, id: String) -> Bool? {
        guard var session = sessions.first(where: { $0.id == id }) else { return nil }
        let before = session.muted
        session.muted = muted
        apply(.session(session))
        return before
    }
}

extension AppModel {
    /// The machine's models for the Change model menu, without "default"; empty while its info has not arrived.
    public func changeModelChoices(on machineID: UUID) -> [String] {
        ModelChoice.choices(from: (try? state.machine(id: machineID))?.machine?.models ?? [])
    }

    /// Whether the menu offers "Change model" for this chat: the chat can, and its machine knows the route. The demo's
    /// chats carry no capability list; there every running chat that takes messages offers it, so the menu can be
    /// seen and tried without a machine.
    public func offersChangeModel(_ session: SessionSummary, on machineID: UUID) -> Bool {
        if isDemo { return session.can(.message) && session.status != .ended }
        return session.can(.model) && machineSupports(.changeModel, on: machineID)
    }

    /// Changes the model of a running chat. The row itself shows the new model only after the chat's next answer, so
    /// on success the list says so. A refusal (a chat in a terminal, an ended chat) reaches the user as the machine's own words.
    @discardableResult
    public func setModel(_ model: String?, _ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        let done = await perform(on: ref.machineID, action: "change the model", notice: .failureEverywhere(ref)) {
            try await $0.setModel(sessionID: id, model: model)
        } != nil
        if done { tell("Model changed. The next answer uses \(ModelChoice.shownName(model)).", failed: false) }
        return done
    }
}
