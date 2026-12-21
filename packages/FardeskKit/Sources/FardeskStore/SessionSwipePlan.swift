import FardeskModels
import Foundation

/// The swipes of a session row, as data (docs/design/STATES.md). One button per side, and nothing runs until it is
/// tapped (no full swipe). Left to right: Pin, or Unpin when pinned. Right to left: End this chat while it runs, or
/// Remove from list once it stopped (a chat that cannot be ended, such as a read only one, has no End). Answering, approving and stopping live in the chat, where the question is.
public struct SessionSwipePlan: Equatable, Sendable {
    public enum Action: Equatable, Sendable { case pin, unpin, end, hide }

    public let leading: [Action]
    public let trailing: [Action]

    public init(session: SessionSummary) {
        leading = [session.label.pinned ? .unpin : .pin]
        trailing = session.status == .ended ? [.hide] : (session.can(.end) ? [.end] : [])
    }
}

/// A fill and its label colour for a swipe button, as RGB hex, with the contrast between them. Colour means state
/// (docs/design/COLOUR-CODING.md); the fills are dark shades of the state colours so the white label always passes
/// 4.5:1 (WCAG 2.2 1.4.3, https://www.w3.org/TR/WCAG22/#contrast-minimum), in light mode, dark mode and Increase Contrast.
public struct SwipeFill: Equatable, Sendable {
    public let hex: UInt32
    public static let labelHex: UInt32 = 0xFFFFFF

    public static let ok = SwipeFill(hex: 0x1B6B2F)
    public static let needsYou = SwipeFill(hex: 0x9A4A00)
    public static let broken = SwipeFill(hex: 0xB3261E)
    public static let ready = SwipeFill(hex: 0x1C1C1E)
    public static let inactive = SwipeFill(hex: 0x4A4A4A)
    public static let all: [SwipeFill] = [ok, needsYou, broken, ready, inactive]

    /// The fill of a state meaning, so a swipe button never picks its own colour.
    public static func fill(for tone: StateTone) -> SwipeFill {
        switch tone {
        case .ok: ok
        case .needsYou: needsYou
        case .broken: broken
        case .ready: ready
        case .inactive: inactive
        }
    }

    /// WCAG relative-luminance contrast ratio of the white label on this fill.
    /// The WCAG contrast of the fill against its label: the one formula, `LinkPalette.contrast`.
    public var contrast: Double { LinkPalette.contrast(hex, Self.labelHex) }
}
