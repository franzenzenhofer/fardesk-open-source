import FardeskStore
import SwiftUI

/// Keeps what the composer holds as its chat's draft (`DraftStore`) and brings it back when the composer shows that
/// chat again, also after a restart: the text at once, the pictures and files a moment later. Every change is handed to
/// the store (it writes after a pause in typing); leaving the chat writes at once. Changes are kept only once the draft
/// is back in the field, so a field still being filled never overwrites it. A text put in from elsewhere
/// (`DraftStore.setText`) replaces the field's text, also while the field is on screen, and the field takes the focus.
struct ComposerDraftKeeping: ViewModifier {
    @Environment(AppModel.self) private var model
    let key: DraftKey?
    @Binding var text: String
    @Binding var images: [ComposerImage]
    @Binding var files: [ComposerFile]
    var focused: FocusState<Bool>.Binding
    /// The chat whose draft is in the field now.
    @State private var restored: DraftKey?
    /// The restore that runs; a newer one makes it drop its result.
    @State private var restoring: UUID?
    /// The outside texts this field has taken (`DraftStore.fillCount`): a newer one in the store is not overwritten.
    @State private var seenFills = 0

    func body(content: Content) -> some View {
        content
            .onChange(of: key, initial: true) { restore() }
            .onChange(of: key.map(model.drafts.fillCount)) { adoptOutsideText() }
            .onChange(of: text) { keep() }
            .onChange(of: images.map(\.id)) { keep() }
            .onChange(of: files.map(\.id)) { keep() }
            .onDisappear {
                keep()
                model.drafts.flush()
            }
    }

    private func keep() {
        guard let key, restored == key, seenFills == model.drafts.fillCount(key) else { return }
        model.drafts.keep(ComposerDraftParts.draft(text: text, images: images, files: files), for: key)
    }

    private func adoptOutsideText() {
        guard let key, restored == key, seenFills != model.drafts.fillCount(key) else { return }
        seenFills = model.drafts.fillCount(key)
        text = model.drafts.text(key)
        focusIfAsked(key)
    }

    /// After the screen has moved in (a pushed screen takes about a third of a second), so the field is there to focus.
    private func focusIfAsked(_ key: DraftKey) {
        guard model.drafts.takeFocusRequest(key) else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            focused.wrappedValue = true
        }
    }

    private func restore() {
        guard let key, restored != key else { return }
        restored = nil
        let token = UUID()
        restoring = token
        seenFills = model.drafts.fillCount(key)
        text = model.drafts.text(key)
        focusIfAsked(key)
        if let demo = ComposerBannerSlot.demo, model.drafts.banner(key) == nil { model.drafts.setBanner(demo, for: key) }
        // What the field holds of another chat goes; pictures of this draft that are already decoded stay.
        let wanted = Set(model.drafts.fileIDs(key))
        images = images.filter { wanted.contains($0.id) }
        files = files.filter { wanted.contains($0.id) }
        guard !wanted.isEmpty else { return restored = key }
        Task {
            let attachments = await model.drafts.draft(key)?.attachments ?? []
            let parts = await ComposerDraftParts.restore(attachments, reusing: images)
            guard restoring == token else { return }
            // Pictures that came while the draft was read (a test's demo pictures) stay behind the kept ones.
            let kept = Set(attachments.map(\.id))
            images = parts.images + images.filter { !kept.contains($0.id) }
            files = parts.files + files.filter { !kept.contains($0.id) }
            restored = key
            adoptOutsideText()
            keep()
        }
    }
}

extension View {
    func keepsDraft(
        _ key: DraftKey?, text: Binding<String>, images: Binding<[ComposerImage]>, files: Binding<[ComposerFile]>,
        focused: FocusState<Bool>.Binding
    ) -> some View {
        modifier(ComposerDraftKeeping(key: key, text: text, images: images, files: files, focused: focused))
    }
}
