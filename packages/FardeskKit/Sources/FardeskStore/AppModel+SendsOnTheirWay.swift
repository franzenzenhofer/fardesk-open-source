import FardeskClient
import Foundation

extension Outbox {
    /// True while a message is on its way to a computer: the request is out and its answer has not come.
    public var hasSendsOnTheirWay: Bool { messages.contains { $0.state == .sending } }
}

extension AppModel {
    /// How long the app asks the system to stay awake for sends that are on their way when it goes to the background:
    /// a send's own time (`FardeskAPI.sendTimeout`, 30 s) less a margin, because the system gives about that much.
    public static let sendsOnTheirWayWait: Duration = .seconds(FardeskAPI.sendTimeout - sendsOnTheirWayMargin)
    static let sendsOnTheirWayMargin: TimeInterval = 5

    /// Returns when no message is on its way any more, or after `limit`. The app calls it when it goes to the
    /// background and keeps its background time until then: a message sent right before the phone is put away goes
    /// out, where it was frozen half way and "took" until the app came back (one send took 964 s, #230). A cancelled
    /// wait ends at once: its sleep would throw at once, and the loop would spin until the limit.
    public func sendsOnTheirWayEnd(within limit: Duration = AppModel.sendsOnTheirWayWait, step: Duration = .milliseconds(200)) async {
        let clock = ContinuousClock()
        let deadline = clock.now + limit
        while outbox.hasSendsOnTheirWay, clock.now < deadline {
            do {
                try await Task.sleep(for: step)
            } catch {
                return
            }
        }
    }
}
