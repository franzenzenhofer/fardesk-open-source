import Foundation

/// The colours of the chat bubbles and of the links in them, as 0xRRGGBB numbers, in one place that the app draws with
/// and the tests measure (#449). Links are blue and underlined on a card (the owner's wish, 2026-12-14), white and
/// underlined in the owner's blue box. A link on a card reaches the contrast of normal text (4.5:1).
public enum LinkPalette {
    public static let cardFill = (light: 0xF2F2F4 as UInt32, dark: 0x1D1D20 as UInt32)
    public static let ownFill = (light: 0x007AFF as UInt32, dark: 0x0A64D8 as UInt32)
    public static let cardLink = (light: 0x0A5FD0 as UInt32, dark: 0x5AA9FF as UInt32)
    public static let ownLink: UInt32 = 0xFFFFFF

    /// The contrast the text of a card needs (WCAG 2.1 AA, normal text).
    public static let minimumContrast = 4.5

    /// WCAG relative luminance of a colour.
    public static func luminance(_ hex: UInt32) -> Double {
        func channel(_ shift: UInt32) -> Double {
            let value = Double((hex >> shift) & 0xFF) / 255
            return value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }

    /// WCAG contrast ratio of two colours, 1 to 21.
    public static func contrast(_ first: UInt32, _ second: UInt32) -> Double {
        let (a, b) = (luminance(first), luminance(second))
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }
}
