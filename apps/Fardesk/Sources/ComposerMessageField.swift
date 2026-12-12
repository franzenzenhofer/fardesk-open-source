import FardeskStore
import SwiftUI

/// The reply field: picture buttons, the text with a mic inside, a round send button, and while
/// recording the voice state instead. `send` returns true when the message was accepted; only then
/// is the composer cleared. With a `draftKey`, unsent text, pictures, files and recordings stay as that chat's draft, and
/// the banner of that chat (a quote, an edit) shows above the field. Every decision (the one send rule, the ten-item
/// budget, a refused send coming back) is `ComposerContents`'s; this view wires it up.
struct MessageField: View {
    var placeholder = "Reply..."
    /// The chat whose draft this field keeps (nil: nothing is kept).
    var draftKey: DraftKey?
    let send: (ComposerMessage) async -> Bool
    @Environment(AppModel.self) var model
    @Environment(ComposerFocus.self) private var focus: ComposerFocus?
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var isFocused: Bool
    @State var field = ComposerFieldState()
    /// The last send: the keyboard may bring its text back into the field shortly after (see `SentTextEcho`).
    @State var echo = SentTextEcho()
    /// The draft the field shows now, for work that ends later (a dictation, #416): the `draftKey` it captured may be old.
    @State var showing = ShownDraft()
    #if os(iOS)
    @Environment(VoiceReader.self) var reader
    @AppStorage(VoiceAttachSettings.key) var attachesRecording = false
    @State var voice = VoiceComposerController()
    #endif

    var isReady: Bool { field.restore.isReady(for: draftKey) }
    var canSend: Bool { field.contents.canSend(ready: isReady) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !isReady {
                Text(DraftRestoreWords.loading).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("draft-loading")
            }
            if let message = field.notice {
                Text(message).font(.footnote).foregroundStyle(StateColor.broken).accessibilityIdentifier("attachment-error")
            }
            #if os(iOS)
            if let message = voice.errorMessage { Text(message).font(.footnote).foregroundStyle(StateColor.broken) }
            ComposerVoiceClips(clips: field.contents.voice.clips) { field.contents.voice.remove($0) }
            #endif
            if !field.contents.attachments.pictures.isEmpty {
                ComposerImageStrip(images: field.contents.attachments.pictures) { field.contents.attachments.remove($0) }
            }
            if !field.contents.attachments.files.isEmpty {
                ComposerFileChips(files: field.contents.attachments.files) { field.contents.attachments.remove($0) }
            }
            if let draftKey { ComposerBannerSlot(key: draftKey) }
            #if os(iOS)
            if voice.isActive { recordingBody } else { fieldRow }
            #else
            fieldRow
            #endif
        }
        .keepsDraft(draftKey, field: $field, focused: $isFocused)
        .composerDemoPictures($field, isFocused: isFocused)
        .onChange(of: draftKey, initial: true) { showing.key = draftKey }
        .onDisappear { showing.key = nil }
        #if os(iOS)
        .onChange(of: reader.listenRequests) { startRecording() }
        .onChange(of: voice.endedByItself) { _, ended in if ended { finishRecording(.edit) } }
        .onChange(of: AppServices.shared.voiceBlockedByLock) { _, blocked in
            if blocked, voice.isRecording { finishRecording(.edit) }
        }
        .onDisappear { Task { await voice.abandon() } }
        #endif
    }

    private var fieldRow: some View {
        HStack(alignment: .bottom, spacing: 8) {
            ComposerAddMenu(
                remainingSlots: field.contents.attachments.remainingSlots,
                onAddImages: { add(pictures: $0) },
                onAddFiles: { add(files: $0) },
                onError: { field.notice = $0 }
            )
            HStack(alignment: .center) {
                // SwiftUI grows the field by itself; a typed change that adds or takes a line animates with the state
                // preset (critically damped). A key that does not change the height changes no frame: nothing moves.
                TextField(placeholder, text: $field.contents.text.animation(Motion.state), axis: .vertical)
                    .focused($isFocused)
                    .onChange(of: focus?.requests) { isFocused = true }
                    .accessibilityIdentifier("composer-field")
                    .textFieldStyle(.plain)
                    .lineLimit(1...ComposerFieldMetrics.maxLines(typeSize))
                    .onSubmit { submit() }
                    .onChange(of: field.contents.text) { old, now in
                        let kept = echo.field(old: old, new: now, now: Date())
                        if kept != now { field.contents.text = kept }
                    }
                #if os(iOS)
                DictationButton(action: startRecording).frame(maxHeight: ComposerFieldMetrics.lineSlot)
                #endif
            }
            .padding(.horizontal, 16)
            .padding(.vertical, ComposerGrowth.verticalInset)
            .frame(minHeight: ComposerGrowth.minHeight)
            .background(.secondary.opacity(0.08), in: .rect(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(.secondary.opacity(0.25)))
            Button { submit() } label: {
                // While it cannot send, the dimmed button is near black in dark mode: an arrow in the background colour
                // vanished on it (an empty black circle on the owner's phone, 2026-11-24). Grey keeps it readable.
                Image(systemName: FeedSymbol.sendArrow).font(.body.bold())
                    .foregroundStyle(canSend ? AnyShapeStyle(.background) : AnyShapeStyle(.secondary))
            }
            .accessibilityLabel("Send")
            .accessibilityIdentifier("send-button")
            .buttonStyle(.borderedProminent)
            .tint(.primary)
            .buttonBorderShape(.circle)
            .controlSize(.large)
            .disabled(!canSend)
        }
    }

    /// The budget is decided here, when the pictures arrive, on what the field holds now (#417 R05).
    private func add(pictures: [ComposerImage]) {
        field.notice = ComposerFileRules.droppedMessage(count: field.contents.attachments.add(pictures: pictures), noun: "picture")
    }

    private func add(files: [ComposerFile]) {
        field.notice = ComposerFileRules.droppedMessage(count: field.contents.attachments.add(files: files), noun: "file")
    }
}

/// The draft a field shows now, as a reference: work that ends after the field moved on (or went away, nil) reads it.
@MainActor
final class ShownDraft {
    var key: DraftKey?
}
