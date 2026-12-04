import Foundation

/// The header line of every card that waits for the owner (owner, 2026-11-25: one card shell): one icon, one title, and
/// under it, where there is one, a short line of context. The app draws them all the same way, in the colour of their
/// state: orange for a card that needs the owner, red for one that tells of a failure.
public struct CardHeader: Equatable, Sendable {
    public let symbol: String
    public let title: String
    public let subtitle: String?
    public let tone: StateTone

    public init(symbol: String, title: String, subtitle: String? = nil, tone: StateTone = .needsYou) {
        self.symbol = symbol
        self.title = title
        self.subtitle = subtitle
        self.tone = tone
    }

    /// A permission or a plan: what it asks, over the folder.
    public static func permission(_ presentation: PermissionPresentation) -> CardHeader {
        CardHeader(symbol: FeedSymbol.shield, title: presentation.cardTitle, subtitle: presentation.cwdLabel)
    }

    public static let question = CardHeader(symbol: FardeskSymbol.question, title: CardWords.claudeAsks)

    public static let terminal = CardHeader(symbol: FardeskSymbol.waitingAtComputer, title: CardWords.waitingAtComputer)

    /// A wait at the computer the owner dismissed (#260): it still waits there, in grey, needing nobody.
    public static let dismissedWait = CardHeader(symbol: FardeskSymbol.waitingAtComputer, title: CardWords.waitingAtComputer, tone: .inactive)

    /// A dialog Claude Code asks itself, in its own title.
    public static func dialog(_ title: String) -> CardHeader {
        CardHeader(symbol: FardeskSymbol.question, title: title)
    }

    /// The card of a waiting chat whose feed has no request card.
    public static func attention(_ card: AttentionCard) -> CardHeader {
        switch card {
        case .atComputer: CardHeader(symbol: FardeskSymbol.waitingAtComputer, title: CardWords.needsYouAtComputer)
        case .needsYou: CardHeader(symbol: FardeskSymbol.waiting, title: CardWords.needsYou)
        case .loadingRequest(let text): CardHeader(symbol: FardeskSymbol.waiting, title: text)
        case .stalled(let minutes): CardHeader(symbol: FardeskSymbol.waiting, title: StallWords.state(minutes: minutes))
        }
    }

    /// A start that failed, in its own words.
    public static func failure(_ headline: String) -> CardHeader {
        CardHeader(symbol: FardeskSymbol.failed, title: headline, tone: .broken)
    }
}
