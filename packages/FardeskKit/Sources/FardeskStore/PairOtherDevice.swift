import FardeskClient
import FardeskModels
import Foundation
import Observation

/// What "Pair another device" shows. Never logged: the `showing` link is a live pairing code.
public enum PairOtherDevicePhase: Equatable, Sendable {
    /// Asking the computer for a pairing window.
    case opening
    /// The code is on the screen, `expiresAt` is the end of its 2 minutes.
    case showing(link: String, expiresAt: Date)
    /// A device used the code.
    case paired(deviceName: String)
    /// The window is over without a device: the sentence says why and what to do.
    case ended(String)

    public var isFinished: Bool {
        switch self {
        case .opening, .showing: false
        case .paired, .ended: true
        }
    }

    /// Seconds of the 2 minutes that are left, 0 once they are over; nil when no code is shown.
    public func secondsLeft(at now: Date) -> Int? {
        guard case .showing(_, let expiresAt) = self else { return nil }
        return max(0, Int(expiresAt.timeIntervalSince(now).rounded(.up)))
    }

    /// "1:59" for the countdown under the code.
    public static func countdownText(seconds: Int) -> String {
        String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    /// The phase after the computer's answer about the window. A window that is still open stays on screen.
    public static func after(_ status: PairWindowStatus, link: String, expiresAt: Date) -> PairOtherDevicePhase {
        switch status.state {
        case .open: .showing(link: link, expiresAt: status.expiresAt ?? expiresAt)
        case .paired: .paired(deviceName: status.paired?.deviceName ?? "A device")
        case .locked: .ended("5 wrong codes were sent. The code is closed. Open it again.")
        case .expired: .ended("The \(window) are over. Open it again.")
        case .abandoned: .ended("This device stopped answering the computer, so the code was closed. Open it again.")
        case .closed, .cancelled, .none: .ended("The code was closed. Open it again.")
        case .unknown: .ended(unknownStateText)
        }
    }

    /// How long a pairing code works, in words: the computer's window (`fardeskd pair` and "Pair another device").
    public static let window = "2 minutes"

    /// The line under the code that "Pair another device" shows.
    public static let scanHint = "On the new device, open Fardesk and scan this code. It works once, for \(window)."

    public static let needsUpdate = PairOtherDevicePhase.ended("This computer cannot show a pairing code from here yet. Update it first.")
}

/// One open pairing window on a computer, driven from this device: opens it, keeps it open by asking about it
/// every second (the computer closes a window nobody asks about for 10 seconds), and closes it on `stop()`.
@MainActor
@Observable
public final class PairOtherDeviceSession {
    public private(set) var phase: PairOtherDevicePhase = .opening
    @ObservationIgnored private let api: FardeskAPI
    @ObservationIgnored private let pollInterval: Duration
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var windowID: String?

    public init(api: FardeskAPI, pollInterval: Duration = .seconds(1)) {
        self.api = api
        self.pollInterval = pollInterval
    }

    /// Opens the window and follows it until it ends. Calling it again does nothing.
    public func start() {
        guard task == nil else { return }
        task = Task { await run() }
    }

    /// Ends the loop and closes the window if it is still open.
    public func stop() async {
        // Decided before the loop ends: a poll cut off by the cancel ends the loop with an error phase, and the window
        // must still be closed then.
        let wasFinished = phase.isFinished
        task?.cancel()
        await task?.value
        task = nil
        guard let windowID, !wasFinished else { return }
        self.windowID = nil
        // The computer closes a window nobody asks about within 10 seconds, so a failed close is not an error here.
        try? await api.closePairWindow(windowID: windowID)
    }

    private func run() async {
        do {
            let opened = try await api.openPairWindow()
            guard let link = opened.link else {
                phase = .needsUpdate
                return
            }
            windowID = opened.windowID
            phase = .showing(link: link, expiresAt: opened.expiresAt)
            try await follow(windowID: opened.windowID, link: link, expiresAt: opened.expiresAt)
        } catch is CancellationError {
            return
        } catch {
            phase = .ended(ErrorText.detail(error))
        }
    }

    /// Failed polls in a row after which the window counts as lost. One dropped poll (a Wi-Fi handover, one timeout)
    /// must not close a code the other device may be scanning; the computer keeps an asked-for window open for 10 s.
    static let failedPollLimit = 3

    private func follow(windowID: String, link: String, expiresAt: Date) async throws {
        var failedPolls = 0
        while !phase.isFinished {
            try await Task.sleep(for: pollInterval)
            do {
                let status = try await api.pairWindowStatus(windowID: windowID)
                failedPolls = 0
                phase = .after(status, link: link, expiresAt: expiresAt)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                failedPolls += 1
                if failedPolls >= Self.failedPollLimit || Task.isCancelled { throw error }
            }
        }
    }
}
