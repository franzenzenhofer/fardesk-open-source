import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// The chat look the owner chose on 2026-11-24 (Codex direction B): Claude's answers on full-width light
/// grey cards, the owner's own messages as iMessage-blue rounded boxes with white text in light and dark mode
/// (owner, 2026-11-25: blue, not black or white), no tails, no avatars. The values
/// are Codex's (light and dark), kept in this one place.
enum ChatStyle {
    static let ownFill = Color(light: LinkPalette.ownFill.light, dark: LinkPalette.ownFill.dark)
    static let ownText = Color(light: 0xFFFFFF, dark: 0xFFFFFF)
    /// Links (owner, 2026-12-14): blue and underlined on a card, in the colours of `LinkPalette` (4.5:1 on the card, tested in
    /// the package); white and underlined in the owner's blue box. Put on the link runs, not on the view's tint.
    static let cardLink = Color(light: LinkPalette.cardLink.light, dark: LinkPalette.cardLink.dark)
    static let ownLink = Color(light: LinkPalette.ownLink, dark: LinkPalette.ownLink)
    static let ownRadius = 19.0
    /// The paddings are named in `FeedMetrics` (package), where the row builder measures rows with them.
    static let ownPadding = EdgeInsets(FeedMetrics.ownPadding)
    static let cardFill = Color(light: LinkPalette.cardFill.light, dark: LinkPalette.cardFill.dark)
    static let cardRadius = 14.0
    static let cardPadding = EdgeInsets(FeedMetrics.cardPadding)
}

extension AttributedString {
    /// The link runs of the text in `color` and underlined: a link looks like one in every colour scheme, whatever the tint
    /// of the view is (#449). The text and its layout stay as they are.
    func styledLinks(_ color: Color) -> AttributedString {
        var styled = self
        for run in runs where run.link != nil {
            styled[run.range].foregroundColor = color
            styled[run.range].underlineStyle = .single
        }
        return styled
    }
}

extension EdgeInsets {
    init(_ insets: FeedMetrics.Insets) {
        self.init(top: insets.top, leading: insets.leading, bottom: insets.bottom, trailing: insets.trailing)
    }
}

extension View {
    /// The owner's own message: white text in a blue rounded box.
    func ownMessageBox() -> some View {
        padding(ChatStyle.ownPadding)
            .foregroundStyle(ChatStyle.ownText)
            .tint(ChatStyle.ownText)
            .background(ChatStyle.ownFill, in: .rect(cornerRadius: ChatStyle.ownRadius))
            .liftedPreviewShape(cornerRadius: ChatStyle.ownRadius)
    }

    /// Claude's answer: a full-width light grey card.
    func assistantCard() -> some View {
        padding(ChatStyle.cardPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ChatStyle.cardFill, in: .rect(cornerRadius: ChatStyle.cardRadius))
            .liftedPreviewShape(cornerRadius: ChatStyle.cardRadius)
    }

    /// The long-press menu lifts the whole bubble in its own shape (iOS); the Mac shows its menu without a preview.
    @ViewBuilder
    func liftedPreviewShape(cornerRadius: Double) -> some View {
        #if os(iOS)
        contentShape(.contextMenuPreview, .rect(cornerRadius: cornerRadius))
        #else
        self
        #endif
    }
}

extension Color {
    /// One colour for light mode and one for dark mode, from 0xRRGGBB.
    init(light: UInt32, dark: UInt32) {
        #if os(iOS)
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? Self.platform(dark) : Self.platform(light) })
        #else
        self.init(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? Self.platform(dark) : Self.platform(light) })
        #endif
    }

    private static func channel(_ hex: UInt32, _ shift: UInt32) -> CGFloat { CGFloat((hex >> shift) & 0xFF) / 255 }

    #if os(iOS)
    private static func platform(_ hex: UInt32) -> UIColor { UIColor(red: channel(hex, 16), green: channel(hex, 8), blue: channel(hex, 0), alpha: 1) }
    #else
    private static func platform(_ hex: UInt32) -> NSColor { NSColor(srgbRed: channel(hex, 16), green: channel(hex, 8), blue: channel(hex, 0), alpha: 1) }
    #endif
}
