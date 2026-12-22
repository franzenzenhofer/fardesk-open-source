import Foundation

/// From the composer to the outbox (#468). The outbox writes its messages to disk on its own, and that write can fail
/// (full disk) or not have happened when the app dies. Until it has, the drafts' file keeps a copy of each message the
/// outbox took (`DraftIndex.handoffs`), apart from the drafts, so newer typing is kept and written as usual.
extension DraftStore {
    var hasHandoffs: Bool { !index.handoffs.isEmpty }

    /// The outbox took `message` out of the composer of `key`: the draft goes, and what the message holds is written in
    /// its place until `settle`.
    func handOff(_ message: PendingMessage, from key: DraftKey) {
        dismiss(key)
        index.remove(key)
        keepCopy(of: message, for: key)
    }

    /// The copy alone: the message was not written in the composer of `key`, whose draft stays.
    func keepCopy(of message: PendingMessage, for key: DraftKey, at now: Date = Date()) {
        let files = message.message.attachments.compactMap(record)
        index.handOff(message.id, DraftEntry(key: key, text: message.message.text, files: files, updated: now))
        changed(writeNow: true)
    }

    /// These messages are safe (on disk with the outbox) or finished (taken by the computer, discarded).
    func settle(_ messages: Set<UUID>) {
        let settled = messages.filter { index.settle($0) }
        if !settled.isEmpty { changed(writeNow: true) }
    }

    /// The first read of the kept outbox is the judge of every copy an earlier run left: a message that came back
    /// (`restored`) needs none, except for files it lost; one that is neither there nor among this run's messages
    /// (`pending`) never reached the disk, so it is a draft again, before whatever was typed since. Nothing is sent.
    func recoverHandoffs(restored: [PendingMessage], pending: Set<UUID>) {
        let left = index.handoffs.sorted { $0.value.updated > $1.value.updated }
        for (id, entry) in left {
            if let message = restored.first(where: { $0.id == id }) {
                if message.filesMissing { giveBack(DraftEntry(key: entry.key, text: "", files: entry.files, updated: entry.updated)) }
            } else if !pending.contains(id) {
                giveBack(entry)
            } else {
                continue
            }
            _ = index.settle(id)
        }
        if !left.isEmpty { changed(writeNow: true) }
    }

    private func giveBack(_ old: DraftEntry, at now: Date = Date()) {
        var entry = index.entry(old.key) ?? DraftEntry(key: old.key, text: "", files: [], updated: now)
        entry.text = [old.text, entry.text].filter { !ComposerDraft(text: $0).isEmpty }.joined(separator: "\n\n")
        entry.files = old.files + entry.files
        entry.updated = now
        guard !entry.text.isEmpty || !entry.files.isEmpty else { return }
        index.put(entry)
        fills[old.key, default: 0] += 1
    }

    /// A file of a message as a draft keeps it. One that cannot be read any more has nothing to keep.
    private func record(_ attachment: OutgoingAttachment) -> DraftFileRecord? {
        guard let data = try? attachment.bytes() else { return nil }
        let kind: DraftAttachment.Kind =
            attachment.mediaType.hasPrefix("image/") ? .picture : attachment.mediaType.hasPrefix("audio/") ? .audio : .file
        let id = UUID()
        fileBytes[id] = data
        return DraftFileRecord(id: id, kind: kind, name: attachment.filename, mediaType: attachment.mediaType, size: data.count)
    }
}
