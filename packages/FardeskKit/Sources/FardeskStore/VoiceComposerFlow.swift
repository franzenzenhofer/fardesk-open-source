import Foundation

/// How a recording in the composer ends: the check mark sends, tapping the text edits, the X discards.
public enum VoiceFinish: Equatable, Sendable {
    case send
    case edit
    case cancel
}

/// What the composer does with the transcript and the recorded file once recording has ended.
public enum VoiceOutcome: Equatable, Sendable {
    /// Send the transcript now, with the audio when the user asked for it.
    case sendNow
    /// Put the transcript into the text field for editing; the audio stays pending.
    case moveToField
    /// Drop the transcript and the audio.
    case discard
}

/// The composer's voice mode (#416): idle, recording, and finishing, the time after Stop while the speech finalizer still
/// turns the last audio into words. While finishing, no new recording starts and the field stays away, so a late result
/// can never land on new typing. Each recording has a generation: an ending is applied only while its generation is
/// current, so a cancelled finish, a double Stop or a later recording never takes another one's result. Pure: the audio
/// code only reports into it.
public struct VoiceComposerFlow: Equatable, Sendable {
    public enum Phase: Equatable, Sendable {
        case idle
        case recording
        case finishing
    }

    public private(set) var phase = Phase.idle
    /// Counts recordings and cancels: the number of the recording whose ending may still be applied.
    public private(set) var generation = 0

    public init() {}

    public var isRecording: Bool { phase == .recording }
    public var isFinishing: Bool { phase == .finishing }
    /// The recording screen shows: recording, or finishing with its "Finishing..." state.
    public var isActive: Bool { phase != .idle }

    /// Recording begins. False while it records or still finishes the last one (the tap is ignored).
    @discardableResult
    public mutating func start() -> Bool {
        guard phase == .idle else { return false }
        generation += 1
        phase = .recording
        return true
    }

    /// Recording ends. Send and edit go on to finishing (the finalizer runs); cancel ends at once and its recording's
    /// ending is never applied. Nil when nothing was recording: a second Stop gives no second ending.
    public mutating func finish(_ how: VoiceFinish) -> VoiceOutcome? {
        guard phase == .recording else { return nil }
        switch how {
        case .send, .edit:
            phase = .finishing
            return how == .send ? .sendNow : .moveToField
        case .cancel:
            cancel()
            return .discard
        }
    }

    /// Cancel while recording or finishing: idle at once, and the late result of the finish is ignored. False when idle.
    @discardableResult
    public mutating func cancel() -> Bool {
        guard phase != .idle else { return false }
        phase = .idle
        generation += 1
        return true
    }

    /// The finalizer of recording `generation` is done. True when its ending is the one to apply: it is still the current
    /// recording and finishing. A late ending after a cancel or of an older recording is false and changes nothing.
    public mutating func settle(_ generation: Int) -> Bool {
        guard phase == .finishing, generation == self.generation else { return false }
        phase = .idle
        return true
    }
}

/// Where the ending of a dictation goes (#416): into the field while the field still shows the draft it was started for,
/// else into that draft in the store, never into another chat.
public enum DictationPlacement: Equatable, Sendable {
    case field
    case draft(DraftKey)
    /// A field without a draft that shows another chat now: the ending has nowhere to go and is dropped.
    case nowhere

    public static func of(startedFor started: DraftKey?, showing now: DraftKey?) -> DictationPlacement {
        if started == now { return .field }
        guard let started else { return .nowhere }
        return .draft(started)
    }
}
