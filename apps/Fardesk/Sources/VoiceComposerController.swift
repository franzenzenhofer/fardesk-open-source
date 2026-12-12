#if os(iOS)
import FardeskStore
import Foundation
import Observation

/// Glue between the composer and `Dictation`: starts a recording, ends it as send / edit / cancel and
/// hands back the transcript and the finished file. What each phase allows is `VoiceComposerFlow`'s call (#416): after
/// Stop the finalizer still runs ("Finishing..."), no new recording starts, and an ending is handed back only while its
/// recording is still the current one. A new recording waits until the last one's microphone and file are closed.
@MainActor
@Observable
final class VoiceComposerController {
    struct Ending {
        let outcome: VoiceOutcome
        /// The text the composer field should hold afterwards: what it held at the start, then the words heard.
        let text: String
        /// Only the words heard, for a draft whose text may have changed since (the field was left, #416).
        let words: String
        /// The finished recording; nil when none was made.
        let audio: URL?
        /// The draft the recording was started for (#416): the ending goes there, never into another chat.
        let key: DraftKey?
    }

    private let dictation = Dictation()
    private var flow = VoiceComposerFlow()
    private var startedFor: DraftKey?
    private var textBefore = ""
    /// The stop of the last recording while its finalizer runs: the next start waits for it.
    @ObservationIgnored private var stopping: Task<URL?, Never>?

    /// The recording screen shows only while the dictation really listens: a recording that ended on its own is not live.
    var isRecording: Bool { flow.isRecording && !endedByItself }
    /// Stop was tapped and the last words are still being finalized.
    var isFinishing: Bool { flow.isFinishing }
    var isActive: Bool { isRecording || isFinishing }
    /// The session failed or was interrupted while the flow still counts it as recording; the composer then settles it
    /// like a tap on the text: the words stay in the field and the recording, when usable, stays attached.
    var endedByItself: Bool { flow.isRecording && dictation.state.errorMessage != nil }
    var level: Double { dictation.level }
    var startedAt: Date? { dictation.startedAt }
    var committed: String { dictation.state.committedText }
    var volatile: String { dictation.state.volatileText }
    var errorMessage: String? { dictation.state.errorMessage }

    func start(appendingTo text: String, recordAudio: Bool, for key: DraftKey?) async {
        guard flow.start() else { return }
        let generation = flow.generation
        startedFor = key
        textBefore = text
        _ = await stopping?.value
        guard isCurrentRecording(generation) else { return }
        await dictation.start(appendingTo: text, recordAudio: recordAudio)
        if !dictation.isListening {
            if isCurrentRecording(generation) { flow.cancel() }
        } else if !isCurrentRecording(generation) {
            // Stopped while the microphone opened (#334): nobody takes this recording.
            if let file = await stop() { RecordedAudio.removeTemporary(file) }
        }
    }

    /// Ends the recording. Send and edit wait for the finalizer (bounded, `DictationDeadline`) and hand back the ending,
    /// unless it was cancelled meanwhile; cancel hands back nothing. Every file that is not handed back is removed.
    func finish(_ how: VoiceFinish) async -> Ending? {
        guard let outcome = flow.finish(how) else { return nil }
        let generation = flow.generation
        let key = startedFor
        let file = await stop()
        guard outcome != .discard, flow.settle(generation) else {
            if let file { RecordedAudio.removeTemporary(file) }
            return nil
        }
        let text = dictation.state.fieldText
        let words = text.hasPrefix(textBefore) ? String(text.dropFirst(textBefore.count)) : text
        return Ending(
            outcome: outcome, text: text, words: words.trimmingCharacters(in: .whitespacesAndNewlines), audio: file, key: key
        )
    }

    /// Cancel while finishing: the field is back at once; the finish still closes the microphone and drops its result.
    func cancelFinishing() {
        flow.cancel()
    }

    /// Ends a running recording without a result, for example when the view goes away. A finish that already runs goes
    /// on: its ending goes into the draft the recording was started for.
    func abandon() async {
        guard flow.isRecording else { return }
        _ = await finish(.cancel)
    }

    private func isCurrentRecording(_ generation: Int) -> Bool {
        flow.isRecording && flow.generation == generation
    }

    private func stop() async -> URL? {
        let task = Task { await dictation.stop() }
        stopping = task
        return await task.value
    }
}
#endif
