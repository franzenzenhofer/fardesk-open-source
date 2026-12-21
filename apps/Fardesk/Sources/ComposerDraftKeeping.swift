import FardeskStore
import SwiftUI

/// Keeps what the composer holds as its chat's draft (`DraftStore`) and brings it back when the composer shows that
/// chat again, also after a restart: the text at once, the pictures, files and recordings a moment later. Until they
/// are back the field does not send (`DraftRestoreGate`, #414) and says "Loading draft..."; a saved file that cannot be
/// read is named. Every change is handed to the store (it writes after a pause in typing); leaving the chat writes at
/// once. Changes are kept only once the draft is back in the field, so a field still being filled never overwrites it.
/// A text put in from elsewhere (`DraftStore.setText`) replaces the field's text, also while the field is on screen, and
/// the field takes the focus. Recordings are kept only while "Attach voice recording" is on (#415). A draft the size
/// limit had to shorten is not cut without a word: the store keeps what it left out and the field warns about it (#532).
struct ComposerDraftKeeping: ViewModifier {
    @Environment(AppModel.self) private var model
    @AppStorage(VoiceAttachSettings.key) private var keepsAudio = false
    let key: DraftKey?
    @Binding var field: ComposerFieldState
    var focused: FocusState<Bool>.Binding
    /// The chat whose draft is in the field now.
    @State private var restored: DraftKey?
    /// The chat the field shows now, read by a restore that ends later (the `key` it captured may be old by then).
    @State private var shown: DraftKey?
    /// The restore that runs; a newer one makes it drop its result.
    @State private var restoring: DraftRestoreGate.Token?
    /// The outside texts this field has taken (`DraftStore.fillCount`): a newer one in the store is not overwritten.
    @State private var seenFills = 0

    func body(content: Content) -> some View {
        content
            .onChange(of: key, initial: true) { restore() }
            .onChange(of: key.map(model.drafts.fillCount)) { adoptOutsideText() }
            .onChange(of: field.contents.text) { keep() }
            .onChange(of: field.contents.attachments.ids + field.contents.voice.clips.map(\.id)) { keep() }
            .onDisappear {
                keep()
                model.drafts.flush()
            }
    }

    private func keep() {
        guard let key, restored == key, seenFills == model.drafts.fillCount(key) else { return }
        model.drafts.keep(ComposerDraftParts.draft(field.contents), for: key, keepsAudio: keepsAudio)
    }

    private func adoptOutsideText() {
        guard let key, restored == key, seenFills != model.drafts.fillCount(key) else { return }
        // A late dictation also brought a recording (#416): the draft is read back whole, its text with it.
        guard Set(model.drafts.fileIDs(key)).isSubset(of: field.contents.ids) else {
            restored = nil
            return restore()
        }
        seenFills = model.drafts.fillCount(key)
        field.contents.text = model.drafts.text(key)
        focusIfAsked(key)
    }

    /// After the screen has moved in (a pushed screen takes about a third of a second), so the field is there to focus.
    /// Only while the field still shows this chat: a chat left in that time does not hand its focus to the next one.
    private func focusIfAsked(_ key: DraftKey) {
        guard model.drafts.takeFocusRequest(key) else { return }
        let showing = restoring
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard restoring == showing else { return }
            focused.wrappedValue = true
        }
    }

    private func restore() {
        shown = key
        guard let key, restored != key else { return }
        restored = nil
        let token = field.restore.begin(key)
        restoring = token
        seenFills = model.drafts.fillCount(key)
        field.contents.text = model.drafts.text(key)
        field.notice = nil
        focusIfAsked(key)
        if let demo = ComposerBannerSlot.demo, model.drafts.banner(key) == nil { model.drafts.setBanner(demo, for: key) }
        // What the field holds of another chat goes; pictures of this draft that are already decoded stay.
        let wanted = Set(model.drafts.fileIDs(key))
        field.contents.keepOnly(wanted)
        guard !wanted.isEmpty else { return finish(token) }
        let shownAtStart = field.contents.ids
        Task { await land(token, shownAtStart: shownAtStart) }
    }

    /// The draft's files are read back: they join the field only while it still shows this restore's chat. By id: an
    /// item removed while the draft loaded stays removed, items added meanwhile stay after the draft's.
    private func land(_ token: DraftRestoreGate.Token, shownAtStart: Set<UUID>) async {
        let saved = await model.drafts.restore(token.key)
        let parts = await ComposerDraftParts.restore(saved?.draft.attachments ?? [], reusing: field.contents.attachments.pictures)
        guard field.restore.complete(token, current: shown) else { return }
        let dropped = field.contents.attachments.mergeRestored(
            ComposerAttachments(pictures: parts.images, files: parts.files), shownAtStart: shownAtStart)
        field.contents.voice.mergeRestored(parts.clips, shownAtStart: shownAtStart)
        let lines = [
            ComposerDraftParts.unreadableNotice(saved, undecodable: parts.undecodable),
            ComposerFileRules.droppedMessage(count: dropped, noun: "attachment"),
        ]
        field.notice = lines.compactMap(\.self).joined(separator: "\n").nilIfEmpty
        restored = token.key
        adoptOutsideText()
        keep()
    }

    /// A draft without files is whole at once.
    private func finish(_ token: DraftRestoreGate.Token) {
        _ = field.restore.complete(token, current: shown)
        restored = token.key
    }
}

extension String {
    fileprivate var nilIfEmpty: String? { isEmpty ? nil : self }
}

extension View {
    func keepsDraft(_ key: DraftKey?, field: Binding<ComposerFieldState>, focused: FocusState<Bool>.Binding) -> some View {
        modifier(ComposerDraftKeeping(key: key, field: field, focused: focused))
    }
}
