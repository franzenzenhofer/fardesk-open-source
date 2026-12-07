import Foundation

/// The facts of a message's details screen (#186), read when the screen draws, so it follows the message while it is
/// open: a waiting message that goes out, or arrives, changes its screen in place.
extension AppModel {
    /// nil when the message is gone (discarded) or the screen does not know its chat.
    public func messageDetailsFacts(_ subject: MessageDetailsSubject, in ref: SessionRef?) -> MessageDetailsFacts? {
        switch subject {
        case .pending(let id):
            if let pending = outbox.message(id) { return .outbox(OutboxFacts(pending, machine: machineName(pending.ref.machineID))) }
            // It arrived while the screen was open: the record of its row carries on.
            guard let rowID = outbox.rowID(ofMessage: id), let record = outbox.record(rowID: rowID) else { return nil }
            return .transcript(writtenAt: record.rowTime, gotIt: true, record: record, machine: machineName(record.machineID))
        case .own(let rowID, let writtenAt):
            let record = outbox.record(rowID: rowID)
            guard let machineID = record?.machineID ?? ref?.machineID else { return nil }
            // A row of the chat is in Claude's context: Claude got it, whoever sent it (#266).
            return .transcript(writtenAt: writtenAt, gotIt: true, record: record, machine: machineName(machineID))
        case .answer(let rowID):
            guard let ref else { return nil }
            let activities = feeds.feed(for: ref).activities
            return .answer(AnswerFacts(answer: rowID, in: activities, model: session(ref)?.model, machine: machineName(ref.machineID)))
        }
    }
}
