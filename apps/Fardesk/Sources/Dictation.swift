#if os(iOS)
@preconcurrency import AVFoundation
import FardeskStore
import Observation
import Speech

/// On-device dictation for the composer. All audio and speech work is here; what the text field
/// shows and when listening ends is decided by `DictationState` in FardeskStore.
@MainActor
@Observable
final class Dictation {
    private(set) var state = DictationState()
    /// Loudness of the latest microphone buffer, 0...1.
    private(set) var level = 0.0
    /// When the current recording began; nil while idle.
    private(set) var startedAt: Date?
    @ObservationIgnored private var session: Session?
    /// The recording kept when the session ended on its own (an error, a call, a lost headset); handed out once by `stop`.
    @ObservationIgnored private var rescued: URL?
    @ObservationIgnored private var interruptionObservers: [any NSObjectProtocol] = []

    var isListening: Bool { state.isListening }

    /// Starts listening; the dictated words follow `existing`. With `recordAudio` the same audio is
    /// written to an AAC .m4a file in the temporary directory.
    func start(appendingTo existing: String, recordAudio: Bool) async {
        guard !isListening else { return }
        if let unclaimed = rescued { try? FileManager.default.removeItem(at: unclaimed) }
        rescued = nil
        let attempt = state.start(appendingTo: existing)
        startedAt = Date()
        do {
            let opened = try await Session.open(
                recordsAudio: recordAudio,
                onText: { [weak self] text, isFinal in self?.hear(text, isFinal: isFinal, attempt: attempt) },
                onLevel: { [weak self] rms in self?.show(level: LevelHistory.level(rms: rms)) },
                onFailure: { [weak self] message in
                    Task { await self?.end(because: message, attempt: attempt) }
                }
            )
            guard state.isCurrent(attempt) else { return await discard(opened) }
            session = opened
            watchAudioSession()
        } catch {
            // Stopped while opening: the owner cancelled, the failure to open is not his to read.
            guard state.isCurrent(attempt) else { return }
            startedAt = nil
            state.fail(Self.message(for: error))
        }
    }

    /// A stop came while the microphone was opening (#334): nothing owns this session, so the microphone, the audio
    /// session and the transcriber end now instead of running with no recording on screen.
    private func discard(_ opened: Session) async {
        if let file = await opened.close() { try? FileManager.default.removeItem(at: file) }
    }

    /// Words of a session that is not the current start any more are not this recording's.
    private func hear(_ text: String, isFinal: Bool, attempt: Int) {
        guard state.isCurrent(attempt) else { return }
        state.hear(text, isFinal: isFinal)
    }

    /// The meter samples the level every 40 ms (`LevelHistory`), so every buffer's level is kept as it is.
    private func show(level raw: Double) {
        level = raw
    }

    /// Stops listening, finalizes the transcript and returns the finished recording, if one was made.
    @discardableResult
    func stop() async -> URL? {
        let open = session
        session = nil
        startedAt = nil
        level = 0
        stopWatchingAudioSession()
        guard let open else {
            state.stop()
            defer { rescued = nil }
            return rescued
        }
        let file = await open.close()
        state.stop()
        return file
    }

    /// The session ends on its own: the recording is closed and kept if it is usable, the words heard stay in the field,
    /// and the failure text shows. A late error after a normal stop finds nothing listening and changes nothing.
    private func end(because message: String, attempt: Int? = nil) async {
        guard isListening, attempt.map(state.isCurrent) ?? true else { return }
        let file = await stop()
        rescued = file
        state.fail(message)
    }

    /// A call, another app taking the microphone or a lost headset ends the recording visibly instead of leaving it silent.
    private func watchAudioSession() {
        stopWatchingAudioSession()
        let center = NotificationCenter.default
        interruptionObservers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .began else { return }
                MainActor.assumeIsolated { self?.interrupted("A call or another app interrupted the recording.") }
            },
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
                guard raw.flatMap(AVAudioSession.RouteChangeReason.init(rawValue:)) == .oldDeviceUnavailable else { return }
                MainActor.assumeIsolated { self?.interrupted("The microphone was disconnected.") }
            },
        ]
    }

    private func stopWatchingAudioSession() {
        for observer in interruptionObservers { NotificationCenter.default.removeObserver(observer) }
        interruptionObservers = []
    }

    private func interrupted(_ message: String) {
        Task { await end(because: message) }
    }

    private static func message(for error: any Error) -> String {
        (error as? DictationError)?.message ?? error.localizedDescription
    }
}

private enum DictationError: Error {
    case microphoneDenied
    case languageUnsupported

    var message: String {
        switch self {
        case .microphoneDenied: "Microphone access is off. Allow it in Settings."
        case .languageUnsupported: "On-device dictation is not available for this language."
        }
    }
}

/// One running microphone-to-text pipeline: engine, converter, analyzer and the task reading results.
/// Opened, used and closed one step at a time from `Dictation`, never from two places at once.
private final class Session: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let analyzer: SpeechAnalyzer
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let results: Task<Void, Never>
    private let recordsAudio: Bool
    private let onLevel: @Sendable (Float) -> Void
    private var sink: VoiceFileSink?

    private init(
        analyzer: SpeechAnalyzer,
        input: AsyncStream<AnalyzerInput>.Continuation,
        results: Task<Void, Never>,
        recordsAudio: Bool,
        onLevel: @escaping @Sendable (Float) -> Void
    ) {
        self.analyzer = analyzer
        self.input = input
        self.results = results
        self.recordsAudio = recordsAudio
        self.onLevel = onLevel
    }

    static func open(
        recordsAudio: Bool,
        onText: @escaping @MainActor (String, Bool) -> Void,
        onLevel: @escaping @MainActor (Float) -> Void,
        onFailure: @escaping @MainActor (String) -> Void
    ) async throws -> Session {
        guard await AVAudioApplication.requestRecordPermission() else { throw DictationError.microphoneDenied }
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: .current) else {
            throw DictationError.languageUnsupported
        }
        let transcriber = SpeechTranscriber(
            locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: []
        )
        if await AssetInventory.status(forModules: [transcriber]) < .installed {
            try await AssetInventory.assetInstallationRequest(supporting: [transcriber])?.downloadAndInstall()
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
            throw DictationError.languageUnsupported
        }
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        let results = Task {
            do {
                for try await result in transcriber.results {
                    await onText(String(result.text.characters), result.isFinal)
                }
            } catch {
                await onFailure(error.localizedDescription)
            }
        }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let session = Session(
            analyzer: analyzer, input: input, results: results, recordsAudio: recordsAudio,
            onLevel: { rms in Task { @MainActor in onLevel(rms) } }
        )
        do {
            try await analyzer.start(inputSequence: stream)
            try session.startMicrophone(format: format)
        } catch {
            if let leftover = await session.close() { try? FileManager.default.removeItem(at: leftover) }
            throw error
        }
        return session
    }

    /// Stops the microphone, lets the analyzer finish what it heard, and returns the recorded file. A finalizer that does
    /// not end within `DictationDeadline.finishing` is cancelled (#416): the words heard so far stand.
    func close() async -> URL? {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        input.finish()
        let finished = await DictationDeadline.run(within: DictationDeadline.finishing) { await self.finalize() }
        if !finished {
            await analyzer.cancelAndFinishNow()
            results.cancel()
        }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return sink?.finish()
    }

    private func finalize() async {
        try? await analyzer.finalizeAndFinishThroughEndOfInput()
        await results.value
    }

    private func startMicrophone(format: AVAudioFormat) throws {
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.record, mode: .measurement)
        try audio.setActive(true)
        let microphone = engine.inputNode.outputFormat(forBus: 0)
        let converter = BufferConverter(from: microphone, to: format)
        let input = input
        let onLevel = onLevel
        if recordsAudio { sink = try VoiceFileSink(microphone: microphone) }
        let sink = sink
        engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: microphone) { buffer, _ in
            onLevel(Self.rms(of: buffer))
            sink?.write(buffer)
            if let converted = converter.convert(buffer) { input.yield(AnalyzerInput(buffer: converted)) }
        }
        engine.prepare()
        try engine.start()
    }
}

extension Session {
    /// Root-mean-square of the first channel of a buffer, 0...1.
    fileprivate static func rms(of buffer: AVAudioPCMBuffer) -> Float {
        guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for frame in 0..<Int(buffer.frameLength) { sum += channel[frame] * channel[frame] }
        return (sum / Float(buffer.frameLength)).squareRoot()
    }
}

/// Converts microphone buffers to the format the analyzer wants.
final class BufferConverter: @unchecked Sendable {
    private let converter: AVAudioConverter?
    private let target: AVAudioFormat

    init(from source: AVAudioFormat, to target: AVAudioFormat) {
        self.target = target
        converter = source == target ? nil : AVAudioConverter(from: source, to: target)
    }

    func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let converter else { return buffer }
        let ratio = target.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up))
        guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return nil }
        nonisolated(unsafe) var supplied = false
        var failure: NSError?
        let status = converter.convert(to: output, error: &failure) { _, inputStatus in
            if supplied {
                inputStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            inputStatus.pointee = .haveData
            return buffer
        }
        return status == .error ? nil : output
    }
}
#endif
