import FardeskStore
import Foundation
#if os(iOS)
import ActivityKit
import Observation
import OSLog

/// Owns the one pinned Live Activity: starts it from the session menu, keeps it current from the
/// app state while the app runs, and ends it when the session goes idle or ended (local updates only).
@MainActor
@Observable
final class LiveActivityController: LiveActivityApplying {
    private(set) var pinned: SessionRef?
    /// Told whenever the pinned session changes (the extension writer follows it).
    @ObservationIgnored var onPinnedChange: (@Sendable (SessionRef?) -> Void)?
    @ObservationIgnored private var lastSent: [SessionRef: LiveActivityContent] = [:]
    @ObservationIgnored private var staleDate: Date?
    @ObservationIgnored private var queue: Task<Void, Never>?
    @ObservationIgnored private let log = Logger(subsystem: AppIdentity.bundleID, category: "liveactivity")

    init() {
        pinned = Activity<FardeskActivityAttributes>.activities.first?.attributes.ref
    }

    private func setPinned(_ ref: SessionRef?) {
        pinned = ref
        onPinnedChange?(ref)
    }

    func isPinned(_ ref: SessionRef) -> Bool { pinned == ref }

    /// Pins the chat. A pin that fails is said through `onFailure`, where the owner tapped Pin (#344): before, it was
    /// only logged and the tap did nothing visible.
    func pin(_ ref: SessionRef, state: AppState, feed: SessionFeed, onFailure: @escaping @MainActor (String) -> Void) {
        guard let content = LiveActivityContent.make(state: state, ref: ref, feed: feed) else {
            fail("Only working or waiting chats can be pinned.", say: onFailure)
            return
        }
        setPinned(ref)
        enqueue { [self] in
            await endCurrent()
            guard LiveActivityRouting.startStillWanted(ref, pinned: pinned) else { return }
            start(ref, content: content, onFailure: onFailure)
        }
    }

    func unpin() {
        setPinned(nil)
        enqueue { [self] in await endCurrent() }
    }

    /// A command from the extension writer, computed off the main thread for one chat. It counts only while that chat
    /// is the pinned one, at the moment it arrives and again when its queued work runs (R13).
    func apply(_ command: LiveActivityCommand) async {
        switch LiveActivityRouting.decide(command, pinned: pinned) {
        case .ignore:
            return
        case .end:
            unpin()
        case .update(let content):
            guard let ref = pinned, content != lastSent[ref] else { return }
            enqueue { [self] in
                guard case .update = LiveActivityRouting.decide(command, pinned: pinned), let ref = pinned else { return }
                await send(content, to: ref)
            }
        }
    }

    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = queue
        queue = Task { @MainActor in
            await previous?.value
            await work()
        }
    }

    private func start(_ ref: SessionRef, content: LiveActivityContent, onFailure: @MainActor (String) -> Void) {
        let attributes = FardeskActivityAttributes(machineID: ref.machineID, sessionID: ref.sessionID)
        do {
            _ = try Activity.request(
                attributes: attributes, content: .init(state: content, staleDate: staleDate), pushType: nil
            )
            lastSent[ref] = content
        } catch {
            if LiveActivityRouting.startStillWanted(ref, pinned: pinned) { setPinned(nil) }
            fail("Could not start the Live Activity: \(ErrorText.detail(error))", say: onFailure)
        }
    }

    private func send(_ content: LiveActivityContent, to ref: SessionRef) async {
        for running in Activity<FardeskActivityAttributes>.activities where running.attributes.ref == ref {
            await running.update(.init(state: content, staleDate: staleDate))
        }
        lastSent[ref] = content
    }

    /// The app lock goes stale on the activity at the lock time: from then on it draws only the status, because a
    /// suspended app cannot change its Live Activity at the moment the timer ends (PLAN-APP-LOCK.md).
    func applyLock(staleAt stale: Date?) {
        guard stale != staleDate else { return }
        staleDate = stale
        enqueue { [self] in
            for running in Activity<FardeskActivityAttributes>.activities {
                await running.update(.init(state: lastSent[running.attributes.ref] ?? running.content.state, staleDate: stale))
            }
        }
    }

    private func endCurrent() async {
        for running in Activity<FardeskActivityAttributes>.activities {
            await running.end(nil, dismissalPolicy: .immediate)
        }
        lastSent = [:]
    }

    private func fail(_ message: String, say: @MainActor (String) -> Void) {
        log.error("\(message, privacy: .public)")
        say(message)
    }
}
#endif
