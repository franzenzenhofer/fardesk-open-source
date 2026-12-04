import FardeskModels
import Foundation

extension AppModel {
    /// What the card may offer for a question on this machine: decided by its features.
    public func questionSupport(on machineID: UUID) -> QuestionSupport {
        // Unlike the other features an unknown machine is not given the benefit of the doubt: a refused body is worse than a missing button.
        if (try? state.machine(id: machineID))?.machine?.supports(.questionNotes) == true { return .partsAndNotes }
        return machineSupports(.questionParts, on: machineID) ? .parts : .plain
    }

    /// "Chat about this": the question card leaves at once and the chat's composer is where it goes on. A refusal (for
    /// example a question already handed off to the terminal) brings the card back with the reason in the chat.
    @discardableResult
    public func chatAboutQuestion(requestID: String, message: String?, in ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "hand the question to the chat", notice: .failure(ref)) {
                try await $0.chatAboutQuestion(sessionID: id, requestID: requestID, message: message)
            } != nil
        }
    }
}
