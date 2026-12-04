import FardeskStore
import SwiftUI

/// The font of every text role of a feed row, named once: the row views draw with these, and the row builder measures
/// with the same fonts resolved to CoreText (`fonts(in:lines:defaultFont:)`, on the main actor, once per style). The
/// package stays free of the UI frameworks: it gets the resolved fonts, never a SwiftUI font.
enum FeedFonts {
    /// Nil: the default font (own words and answer prose set none, as before rows were measured).
    static func font(_ role: TextRole) -> Font? {
        switch role {
        case .body: nil
        case .title: .title3.bold()
        case .heading: .headline
        case .tableHeader: .subheadline.bold()
        case .tableCell, .note: .subheadline
        case .caption: .caption
        }
    }

    /// The CoreText fonts of every role in `context`, one per variant inline markdown asks for, with the line boxes
    /// the probe measured (`FeedPartsProbe`). `defaultFont`: the environment's font, what the roles without a font of
    /// their own are drawn in.
    @MainActor
    static func fonts(in context: Font.Context, lines: [TextRole: LineBox], defaultFont: Font?) -> RowFonts {
        var fonts: [TextRole: TextFont] = [:]
        for role in TextRole.allCases {
            guard let line = lines[role] else { continue }
            let base = font(role) ?? defaultFont ?? .body
            fonts[role] = TextFont(fonts: FontVariant.allCases.map { base.variant($0).resolve(in: context).ctFont }, line: line)
        }
        return RowFonts(fonts)
    }
}

extension Font {
    /// This font as SwiftUI draws a run with the inline markdown of `variant` (bold, italics, code).
    func variant(_ variant: FontVariant) -> Font {
        let code = variant.isCode ? monospaced() : self
        let bold = variant.isBold ? code.bold() : code
        return variant.isItalic ? bold.italic() : bold
    }
}

extension Text {
    /// The text in a role's font (none for a role drawn in the default font), in a variant: what the probe measures.
    func feedFont(_ role: TextRole, _ variant: FontVariant = .regular) -> Text {
        let styled = FeedFonts.font(role).map { font($0) } ?? self
        return styled.bold(variant.isBold).italic(variant.isItalic).monospaced(variant.isCode)
    }
}
