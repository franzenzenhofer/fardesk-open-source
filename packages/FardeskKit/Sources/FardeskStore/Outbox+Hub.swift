import FardeskModels
import Foundation

/// Messages the hub keeps while their computer is away (feature `hub-message-queue`, #261). The hub answered 202, so the
/// message is safe there and is never sent again from here; its list (`GET /v1/hub/messages`, read while such a message
/// is in the outbox) says when the computer took it (one grey check, like a message the computer took itself) or refused
/// it for good (red, with the computer's reason and Retry). Never dropped quietly: a hub that no longer lists it says so.
extension Outbox {
    /// The words of a kept message its hub no longer lists (the hub lost its file, or the end is older than a day): it
    /// may have arrived; Retry sends it again under the same id, which the computer drops if it already has it.
    static func hubForgot(_ hub: String) -> String { "\(hub) no longer knows what became of it" }

    /// True while a message waits on a hub: only then does the app read the hub's list.
    public var hasKeptOnHub: Bool {
        messages.contains { if case .keptOnHub = $0.state { true } else { false } }
    }

    /// The client message ids of the messages a hub keeps now.
    var keptOnHubIDs: Set<String> {
        Set(messages.compactMap { if case .keptOnHub = $0.state { $0.clientMessageId } else { nil } })
    }

    /// Applies the hub's whole list of this device's messages to the ones it keeps. `askedFor`: the ids that were kept
    /// when the list was asked for (nil: all): one kept after that may not be in the list yet and is not "forgotten".
    mutating func applyHubOutcomes(_ list: [HubMessageOutcome], askedFor: Set<String>? = nil) {
        let byID = Dictionary(list.map { ($0.clientMessageId, $0) }, uniquingKeysWith: { $0.at >= $1.at ? $0 : $1 })
        for message in messages {
            guard case .keptOnHub(let hub) = message.state else { continue }
            guard let outcome = byID[message.clientMessageId] else {
                if askedFor?.contains(message.clientMessageId) ?? true { set(message.id, .failed(Self.hubForgot(hub))) }
                continue
            }
            switch outcome.state {
            case .delivered: set(message.id, .delivered)
            case .failed: set(message.id, .failed(outcome.reason ?? "\(outcome.machine) did not take it"))
            case .held, .unknown: break
            }
        }
    }
}
