import FardeskClient
import FardeskModels
import Foundation

/// The next `hour`:00 after `now`, as minutes from now (at least 1), for "Pause until 8:00".
public enum PausePresentation {
    public static let oneHour = 60
    /// The hour "Pause until" ends at.
    public static let morningHour = 8

    /// The one wording of the three pause actions, for Settings and every menu that offers them.
    public static let oneHourTitle = "Pause for 1 hour"
    public static let resumeTitle = "Resume notifications"
    public static var morningTitle: String { "Pause until \(morningHour):00" }

    public static func minutes(untilHour hour: Int, now: Date, calendar: Calendar = .current) -> Int {
        let target = calendar.nextDate(
            after: now, matching: DateComponents(hour: hour, minute: 0, second: 0), matchingPolicy: .nextTime
        ) ?? now.addingTimeInterval(TimeInterval(oneHour * 60))
        return max(1, Int((target.timeIntervalSince(now) / 60).rounded(.up)))
    }

    /// "Paused until 10:42", or nil when nothing is paused.
    public static func label(pausedUntil: Date?, now: Date, calendar: Calendar = .current) -> String? {
        guard let pausedUntil, pausedUntil > now else { return nil }
        return "Paused until \(clock(pausedUntil, calendar: calendar))"
    }

    /// The bell's one calculation: the latest future pause among the machines that are listed now, so a machine that
    /// left the list takes its pause with it, and a pause that ended by the clock is gone without a new answer.
    public static func label(in state: AppState, now: Date, calendar: Calendar = .current) -> String? {
        label(pausedUntil: state.pausedUntil(now: now), now: now, calendar: calendar)
    }

    public static func clock(_ date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}

extension AppModel {
    /// Pauses (or with 0 resumes) the pushes of every machine, all at once: a machine that sleeps costs its timeout once,
    /// not once per machine before it. True when at least one machine took it; the notice names the ones that did not.
    @discardableResult
    public func pauseNotifications(minutes: Int) async -> Bool {
        showNotice(ActionFeedback(text: minutes == 0 ? "Resuming notifications..." : "Pausing notifications...", state: .running), in: .list)
        let endpoints = machines.endpoints
        let answers = await withTaskGroup(of: (UUID, NotificationState?).self) { group in
            for endpoint in endpoints {
                group.addTask {
                    await (endpoint.id, self.perform(on: endpoint.id, action: "pause the notifications", origin: .background) {
                        try await $0.pauseNotifications(minutes: minutes)
                    })
                }
            }
            var answers: [UUID: NotificationState] = [:]
            for await (machineID, answer) in group { answers[machineID] = answer }
            return answers
        }
        for (machineID, answer) in answers { setPause(answer.pausedUntil, on: machineID) }
        let missed = endpoints.filter { answers[$0.id] == nil }.map(\.name)
        showNotice(Self.pauseOutcome(minutes: minutes, accepted: !answers.isEmpty, missed: missed), in: .list)
        recordEvent("notifications", minutes == 0 ? "resumed" : "paused for \(minutes) min")
        return !answers.isEmpty
    }

    /// The last word of a pause: done, not taken anywhere, or not taken by the machines named.
    private static func pauseOutcome(minutes: Int, accepted: Bool, missed: [String]) -> ActionFeedback {
        guard accepted else { return ActionFeedback(text: "Could not change the notifications: no machine answered", state: .failed) }
        guard missed.isEmpty else {
            return ActionFeedback(text: "Could not change the notifications on \(missed.joined(separator: ", "))", state: .failed)
        }
        return ActionFeedback(text: minutes == 0 ? "Notifications resumed" : "Notifications paused", state: .succeeded)
    }

    /// Reads one machine's pause state (when its stream connects), so the bell shows it.
    func refreshPause(of machineID: UUID) async {
        guard let answer = await perform(on: machineID, action: "read the notification pause", origin: .background, {
            try await $0.notifications()
        }) else { return }
        setPause(answer.pausedUntil, on: machineID)
    }

    /// Records a machine's pause, only when it changed (no state write for an answer that says the same). The bell
    /// is not kept here: it reads the machines that are listed now (`PausePresentation.label(in:now:)`).
    func setPause(_ until: Date?, on machineID: UUID) {
        guard (try? state.machine(id: machineID))?.pausedUntil != until else { return }
        try? state.setPause(until, on: machineID)
    }
}
