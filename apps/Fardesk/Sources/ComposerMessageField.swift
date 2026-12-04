import FardeskStore
import SwiftUI

/// The reply field: picture buttons, the text with a mic inside, a round send button, and while
/// recording the voice state instead. `send` returns true when the message was accepted; only then
/// is the composer cleared. With a `draftKey`, unsent text, pictures and files stay as that chat's draft, and the
/// banner of that chat (a quote, an edit) shows above the field.
struct MessageField: View {
    var placeholder = "Reply..."
    /// The chat whose draft this field keeps (nil: nothing is kept).
    var draftKey: DraftKey?
    let send: (ComposerMessage) async -> Bool
    @Environment(ComposerFocus.self) private var focus: ComposerFocus?
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var isFocused: Bool
    @State private var text = ""
    /// The text of the last send and when: the keyboard may bring it back into the field shortly after (see `fieldOnChange`).
    @State private var lastSent: String?
    @State private var lastSentAt: Date?
    @State private var images: [ComposerImage] = []
    @State private var files: [ComposerFile] = []
    @State private var attachmentError: String?
    #if os(iOS)
    @Environment(VoiceReader.self) private var reader
    @AppStorage(VoiceAttachSettings.key) private var attachesRecording = false
    @State private var voice = VoiceComposerController()
    @State private var pendingAudio: RecordedAudio?
    #endif

    private var canSend: Bool { ComposerSendRule.canSend(text: text, imageCount: images.count, fileCount: files.count)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let message = attachmentError {
                Text(message).font(.footnote).foregroundStyle(StateColor.broken).accessibilityIdentifier("attachment-error")
            }
            #if os(iOS)
            if let message = voice.errorMessage { Text(message).font(.footnote).foregroundStyle(StateColor.broken) }
            if pendingAudio != nil {
                HStack {
                    Label("Voice recording attached", systemImage: "waveform")
                    Button("Remove recording", systemImage: "xmark.circle.fill", action: discardPendingAudio)
                        .labelStyle(.iconOnly)
                        .buttonStyle(.plain)
                }
                .font(.body)
                .foregroundStyle(.secondary)
            }
            #endif
            if !images.isEmpty {
                ComposerImageStrip(images: images) { id in images.removeAll { $0.id == id } }
            }
            if !files.isEmpty {
                ComposerFileChips(files: files) { id in files.removeAll { $0.id == id } }
            }
            if let draftKey { ComposerBannerSlot(key: draftKey) }
            #if os(iOS)
            if voice.isRecording { recordingBody } else { fieldRow }
            #else
            fieldRow
            #endif
        }
        .keepsDraft(draftKey, text: $text, images: $images, files: $files, focused: $isFocused)
        .composerDemoPictures($images, isFocused: isFocused)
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
                remainingSlots: ComposerFileRules.remainingSlots(images: images.count, files: files.count),
                onAddImages: { attachmentError = nil; images += $0 },
                onAddFiles: { attachmentError = nil; files += $0 },
                onError: { attachmentError = $0 }
            )
            HStack(alignment: .center) {
                // SwiftUI grows the field by itself; a typed change that adds or takes a line animates with the state
                // preset (critically damped). A key that does not change the height changes no frame: nothing moves.
                TextField(placeholder, text: $text.animation(Motion.state), axis: .vertical)
                    .focused($isFocused)
                    .onChange(of: focus?.requests) { isFocused = true }
                    .accessibilityIdentifier("composer-field")
                    .textFieldStyle(.plain)
                    .lineLimit(1...ComposerFieldMetrics.maxLines(typeSize))
                    .onSubmit { submit(audio: audioToSend) }
                    .onChange(of: text) { old, now in
                        let kept = ComposerKeyboardEcho.field(
                            old: old, new: now, lastSent: lastSent, sentAt: lastSentAt, now: Date()
                        )
                        if kept != now { text = kept }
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
            Button { submit(audio: audioToSend) } label: {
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

    private var audioToSend: RecordedAudio? {
        #if os(iOS)
        pendingAudio
        #else
        nil
        #endif
    }

    private func submit(audio: RecordedAudio?) {
        guard canSend else { return }
        TapClock.start("send.pending")
        TapClock.start("send.bubble")
        let message = ComposerMessage(
            text: text.trimmingCharacters(in: .whitespacesAndNewlines), audio: audio?.url, audioData: audio?.data,
            images: images, files: files
        )
        let sent = clearField(audio: audio)
        Task { await deliver(message, sent: sent) }
    }

    /// Cleared at once: a second tap on Send finds nothing to send, and the message is in the feed already.
    private func clearField(audio: RecordedAudio?) -> SentContents {
        let sent = SentContents(text: text, images: images, files: files, audio: audio)
        lastSent = text
        lastSentAt = Date()
        text = ""
        images = []
        files = []
        attachmentError = nil
        #if os(iOS)
        pendingAudio = nil
        #endif
        return sent
    }

    private func deliver(_ message: ComposerMessage, sent: SentContents) async {
        // The keyboard may commit an open suggestion right after the clear and bring the sent text back.
        await Task.yield()
        text = ComposerSendRule.fieldAfterSend(current: text, sent: sent.text)
        guard await send(message) else {
            lastSent = nil
            text = sent.text
            images = sent.images
            files = sent.files
            #if os(iOS)
            pendingAudio = sent.audio
            #endif
            return
        }
        // The recording is inside the message now (`audioData`): its temp file has done its job.
        if let audio = sent.audio { try? FileManager.default.removeItem(at: audio.url) }
        text = ComposerSendRule.fieldAfterSend(current: text, sent: sent.text)
    }
}

#if os(iOS)
extension MessageField {
    fileprivate var recordingBody: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { context in
            VoiceRecordingView(
                elapsed: voice.startedAt.map { context.date.timeIntervalSince($0) } ?? 0,
                level: voice.level,
                committed: voice.committed,
                volatile: voice.volatile,
                onCancel: { finishRecording(.cancel) },
                onEdit: { finishRecording(.edit) },
                onSend: { finishRecording(.send) }
            )
        }
    }

    fileprivate func startRecording() {
        guard !voice.isRecording, !AppServices.shared.voiceBlockedByLock else { return }
        Haptics.voiceStarted()
        reader.stop()
        discardPendingAudio()
        Task { await voice.start(appendingTo: text, recordAudio: attachesRecording) }
    }

    fileprivate func finishRecording(_ how: VoiceFinish) {
        if voice.isRecording {
            if how == .send { Haptics.voiceSent() } else if how == .cancel { Haptics.voiceCancelled() }
        }
        Task {
            guard let ending = await voice.finish(how) else { return }
            text = ending.text
            let audio = attachesRecording ? ending.audio : nil
            if audio == nil, let unused = ending.audio { try? FileManager.default.removeItem(at: unused) }
            guard ending.outcome != .discard else { return }
            await place(audio, outcome: ending.outcome)
        }
    }

    /// The file is read here, when the recording ends, off the main actor: the tap on Send then waits for no disk.
    /// A file that cannot be read is said so in the field and nothing is sent.
    private func place(_ url: URL?, outcome: VoiceOutcome) async {
        let recording: RecordedAudio?
        do {
            if let url { recording = try await RecordedAudio.read(url) } else { recording = nil }
        } catch {
            attachmentError = "The voice recording could not be read: \(ErrorText.detail(error))"
            return
        }
        if outcome == .sendNow { submit(audio: recording) } else { pendingAudio = recording }
    }

    func discardPendingAudio() {
        if let recording = pendingAudio { try? FileManager.default.removeItem(at: recording.url) }
        pendingAudio = nil
    }
}
#endif
