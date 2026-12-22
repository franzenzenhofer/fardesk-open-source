import Foundation
import Synchronization

/// The linked text of own messages, detected once per text (#458): the row measure and the bubble share it, so a row
/// that scrolls back or changes its delivery state is not scanned again. Only the newest texts stay, at most `entries`
/// of them with `characters` together. Safe from any thread.
final class LinkCache: Sendable {
    static let shared = LinkCache(entries: 200, characters: 1_000_000)

    private struct State {
        var texts: [String: AttributedString] = [:]
        /// The kept texts, the one used longest ago first.
        var order: [String] = []
        var characters = 0
        var scans = 0
    }

    private let entries: Int
    private let characters: Int
    private let state = Mutex(State())

    init(entries: Int, characters: Int) {
        self.entries = entries
        self.characters = characters
    }

    /// How often a text was really scanned for addresses (tests).
    var scans: Int { state.withLock { $0.scans } }

    /// The linked text, when it is at hand.
    func prepared(_ text: String) -> AttributedString? {
        state.withLock { state in
            guard let found = state.texts[text] else { return nil }
            if state.order.last != text {
                state.order.removeAll { $0 == text }
                state.order.append(text)
            }
            return found
        }
    }

    /// The linked text, detected now when it is not at hand.
    func plain(_ text: String) -> AttributedString {
        if let found = prepared(text) { return found }
        let linked = Linkify.link(AttributedString(text))
        keep(linked, of: text)
        return linked
    }

    private func keep(_ linked: AttributedString, of text: String) {
        let size = text.utf8.count
        state.withLock { state in
            state.scans += 1
            guard size <= characters, state.texts[text] == nil else { return }
            state.texts[text] = linked
            state.order.append(text)
            state.characters += size
            while state.order.count > entries || state.characters > characters {
                let oldest = state.order.removeFirst()
                state.texts[oldest] = nil
                state.characters -= oldest.utf8.count
            }
        }
    }
}
