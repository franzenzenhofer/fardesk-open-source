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

/// A button that floats over tappable content (New over the chat list, #215): the whole capsule is the button. Its
/// padding, size, glass and tap shape are part of the button itself, never put around it from outside, and the tap
/// area reaches `reach` beyond the capsule, so a thumb on the rim never opens the row behind it.
struct FloatingButtonStyle: ButtonStyle {
    static let minHeight: CGFloat = 56
    static let minWidth: CGFloat = 112
    static let reach: CGFloat = 8

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .padding(.horizontal, 20)
            .frame(minWidth: Self.minWidth, minHeight: Self.minHeight)
            .glassEffect(.regular.interactive(), in: .capsule)
            .pressLook(configuration.isPressed)
            .padding(Self.reach)
            .contentShape(.capsule)
    }
}

extension ButtonStyle where Self == FloatingButtonStyle {
    static var fardeskFloating: FloatingButtonStyle { FloatingButtonStyle() }
}

extension ButtonStyle where Self == FardeskButtonStyle {
    static var fardeskPrimary: FardeskButtonStyle { FardeskButtonStyle(role: .primary) }
    static var fardeskSecondary: FardeskButtonStyle { FardeskButtonStyle(role: .secondary) }
    static var fardeskDestructive: FardeskButtonStyle { FardeskButtonStyle(role: .destructive) }
    static var fardeskChip: FardeskButtonStyle { FardeskButtonStyle(role: .chip) }
}
