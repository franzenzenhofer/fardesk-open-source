#if os(iOS)
import FardeskStore
import SwiftUI

/// The reply field while dictating: start, the finishing phase after Stop (#416), and where the ending goes. A recording
/// becomes a pending clip of the field's draft (#415) and is sent by the one send rule (#413).
extension MessageField {
    var recordingBody: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { context in
            VoiceRecordingView(
                elapsed: voice.startedAt.map { context.date.timeIntervalSince($0) } ?? 0,
                level: voice.level,
                committed: voice.committed,
                volatile: voice.volatile,
                isFinishing: voice.isFinishing,
                onCancel: cancelRecording,
                onEdit: { finishRecording(.edit) },
                onSend: { finishRecording(.send) }
            )
        }
    }

    /// A pending recording stays until a new one exists: a cancelled new recording or a refused microphone keeps it.
    func startRecording() {
        guard !voice.isActive, !AppServices.shared.voiceBlockedByLock else { return }
        Haptics.voiceStarted()
        reader.stop()
        let text = field.contents.text
        let key = draftKey
        Task { await voice.start(appendingTo: text, recordAudio: attachesRecording, for: key) }
    }

    func finishRecording(_ how: VoiceFinish) {
        if voice.isRecording {
            if how == .send { Haptics.voiceSent() } else if how == .cancel { Haptics.voiceCancelled() }
        }
        Task {
            guard let ending = await voice.finish(how) else { return }
            await apply(ending)
        }
    }

    /// The X: while recording it discards; while finishing it ends the finish at once and its late result is ignored.
    private func cancelRecording() {
        if voice.isFinishing {
            Haptics.voiceCancelled()
            voice.cancelFinishing()
        } else {
            finishRecording(.cancel)
        }
    }

    /// The recording is read here, when it ends, off the main actor: the tap on Send then waits for no disk. The words and
    /// the clip go into the field only while it still shows the draft the recording was started for; else into that
    /// draft in the store, never into another chat.
    private func apply(_ ending: VoiceComposerController.Ending) async {
        let read = await RecordedAudio.read(attachesRecording ? ending.audio : nil)
        if !attachesRecording, let unused = ending.audio { RecordedAudio.removeTemporary(unused) }
        switch DictationPlacement.of(startedFor: ending.key, showing: showing.key) {
        case .field: place(ending, read)
        case .draft(let key):
            model.drafts.placeLateDictation(ending.words, recording: read.clip?.draftAttachment, for: key)
        case .nowhere: return
        }
    }

    private func place(_ ending: VoiceComposerController.Ending, _ read: RecordedAudio.Read) {
        field.contents.text = ending.text
        if let clip = read.clip { field.contents.voice.commit(clip) }
        if let problem = read.problem { field.notice = problem }
        guard ending.outcome == .sendNow else { return }
        switch field.contents.afterStopAndSend(audioFailed: read.problem != nil, ready: isReady) {
        case .send: submit()
        case .keepPending, .nothing: return
        }
    }
}
#endif
