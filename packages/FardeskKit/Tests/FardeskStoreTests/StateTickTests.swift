import FardeskStore
import Foundation
import Testing

/// Ticket 201: haptics on state changes only. One map from event to tick, as a table.
struct StateTickTests {
    private let chat = SessionRef(machineID: UUID(), sessionID: "s-1")

    @Test func everyEventHasItsTickOrNone() {
        let table: [(StateTick.Event, StateTick?, String)] = [
            (.cardAnswered(accepted: true), .tookEffect, "an answer, a permission or a plan went through"),
            (.cardAnswered(accepted: false), nil, "refused by the computer or the device's lock: the card says why"),
            (.resent(.sent), .tookEffect, "Resend sent"),
            (.resent(.cleared(chat)), .tookEffect, "Resend into a chat that resumed as another one"),
            (.resent(.failed), nil, "Resend that did not go out"),
            (.reportChanged(from: .reporting, to: .reported), .tookEffect, "Report accepted"),
            (.reportChanged(from: .report, to: .reporting), nil, "the tap itself"),
            (.reportChanged(from: .reporting, to: .kept), nil, "kept for later: nothing took effect yet"),
            (.reportChanged(from: .kept, to: .reported), nil, "a kept report that went later by itself"),
            (.reportChanged(from: nil, to: .reported), nil, "drawn already reported"),
            (.messageFailure(wasFailed: false, isFailed: true), .warning, "a message failed"),
            (.messageFailure(wasFailed: true, isFailed: false), nil, "tried again"),
            (.messageFailure(wasFailed: true, isFailed: true), nil, "still failed: once only"),
            (.sent, nil, "no tick on Send"),
            (.tapped, nil, "no tick on a plain tap"),
            (.scrolled, nil, "no tick on scrolling"),
            (.arrivedByItself, nil, "no tick for what arrives by itself"),
        ]
        for (event, tick, why) in table {
            #expect(StateTick.tick(for: event) == tick, "\(why)")
        }
    }
}
