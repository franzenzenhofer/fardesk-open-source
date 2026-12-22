import SwiftUI

/// The kinds of button in Fardesk.
enum FardeskButtonRole {
    /// Send, Allow, New: solid black (white in dark mode) with the opposite text.
    case primary
    /// Deny, Resume, Retry: flat grey.
    case secondary
    /// End session: flat grey, red words.
    case destructive
    /// The machine chips of the table of contents.
    case chip
}

/// Clean and high contrast: flat fills, no gradient, no shadow, no shine, never a warm tint. A press dims the
/// button; nothing changes on hover.
struct FardeskButtonStyle: ButtonStyle {
    let role: FardeskButtonRole
    /// A taller button than the usual 50 pt (Create chat at the bottom of the New chat sheet: 56 pt).
    var minHeight: CGFloat?

    func makeBody(configuration: Configuration) -> some View {
        FardeskButtonBody(role: role, minHeight: minHeight, configuration: configuration)
    }
}

/// Plain black and white, not `Color.primary`: on a material (the request card) semantic colours turn vibrant and
/// a black Allow button became grey.
private struct FardeskButtonBody: View {
    @Environment(\.colorScheme) private var scheme
    let role: FardeskButtonRole
    let minHeight: CGFloat?
    let configuration: ButtonStyleConfiguration

    private var ink: Color { scheme == .dark ? .white : .black }
    private var paper: Color { scheme == .dark ? .black : .white }
    private var isChip: Bool { role == .chip }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: isChip ? 22 : 12, style: .continuous)
        configuration.label
            .font(font)
            .foregroundStyle(text)
            .padding(.horizontal, isChip ? 14 : 20)
            .padding(.vertical, isChip ? 10 : 12)
            .frame(minWidth: isChip ? Metrics.touchTarget : 88, minHeight: minHeight ?? (isChip ? Metrics.touchTarget : 50))
            .background(fill, in: shape)
            .pressLook(configuration.isPressed)
            .contentShape(shape)
    }

    private var font: Font {
        switch role {
        case .chip: .subheadline.weight(.semibold)
        case .primary, .secondary, .destructive: .body.weight(.semibold)
        }
    }

    private var fill: Color {
        switch role {
        case .primary: ink
        case .secondary, .destructive, .chip: ink.opacity(0.08)
        }
    }

    private var text: Color {
        switch role {
        case .primary: paper
        case .secondary, .chip: ink
        case .destructive: StateColor.broken
        }
    }
}

/// A button that floats over tappable content (#215): New over the chat list, "3 new" over a chat. The whole capsule is
/// the button. Its padding, size, fill, rim and tap shape are part of the button itself, never put around it from
/// outside, and the tap area reaches `reach` beyond the capsule, so a thumb on the rim never opens the row behind it.
///
/// The fill is opaque, white on light and black on dark: coloured chat pictures scroll by underneath, and only an opaque
/// fill keeps the words readable over all of them. The rim alone separates the button from the rows, so there is no
/// shadow and no glass to draw on every frame of a scroll.
struct FloatingButtonStyle: ButtonStyle {
    static let reach: CGFloat = 8

    /// The two sizes of the family.
    enum Prominence {
        /// New: the one thing to start from this list.
        case main
        /// "3 new": a way to the end of the chat, quieter than what one reads.
        case minor

        var font: Font { self == .main ? .headline : .callout.weight(.semibold) }
        var rim: CGFloat { self == .main ? 2 : 1.5 }
        var minWidth: CGFloat? { self == .main ? 112 : nil }
        var minHeight: CGFloat { self == .main ? 56 : 36 }
        var padding: EdgeInsets {
            self == .main ? EdgeInsets(top: 10, leading: 20, bottom: 10, trailing: 20) : EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16)
        }
    }

    let prominence: Prominence
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(prominence.font)
            .padding(prominence.padding)
            .frame(minWidth: prominence.minWidth, minHeight: prominence.minHeight)
            .foregroundStyle(ink)
            .background(fill(pressed: configuration.isPressed), in: .capsule)
            .overlay { Capsule().strokeBorder(ink, lineWidth: prominence.rim).allowsHitTesting(false) }
            // First the reach, then the tap shape: so the shape holds the rim and the space around it.
            .padding(Self.reach)
            .contentShape(.capsule)
    }

    private var ink: Color { (scheme == .dark ? Color.white : .black).opacity(isEnabled ? 1 : 0.55) }

    /// Grey under the finger instead of a fade: the rows behind stay covered.
    private func fill(pressed: Bool) -> Color {
        switch scheme {
        case .dark: pressed ? Color(white: 0.18) : .black
        default: pressed ? Color(white: 0.85) : .white
        }
    }
}

extension ButtonStyle where Self == FloatingButtonStyle {
    static var fardeskFloating: FloatingButtonStyle { FloatingButtonStyle(prominence: .main) }
    static var fardeskFloatingMinor: FloatingButtonStyle { FloatingButtonStyle(prominence: .minor) }
}

extension ButtonStyle where Self == FardeskButtonStyle {
    static var fardeskPrimary: FardeskButtonStyle { FardeskButtonStyle(role: .primary) }
    static var fardeskSecondary: FardeskButtonStyle { FardeskButtonStyle(role: .secondary) }
    static var fardeskDestructive: FardeskButtonStyle { FardeskButtonStyle(role: .destructive) }
    static var fardeskChip: FardeskButtonStyle { FardeskButtonStyle(role: .chip) }
}
