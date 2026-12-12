import SwiftUI

enum Clipboard {
    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }
}

/// A Copy button that says "Copied" for a moment after a tap and then its own words again, so a second copy shows its
/// own confirmation (#344). `copiedSymbol` is the symbol while it says "Copied"; the text is read at the tap.
struct CopyButton: View {
    let title: String
    var copiedSymbol = "doc.on.doc"
    let text: () -> String
    @State private var copied = false

    /// How long "Copied" stays.
    static let confirmation: Duration = .seconds(2)

    var body: some View {
        Button(copied ? "Copied" : title, systemImage: copied ? copiedSymbol : "doc.on.doc") {
            Clipboard.copy(text())
            copied = true
        }
        .task(id: copied) {
            guard copied, (try? await Task.sleep(for: Self.confirmation)) != nil else { return }
            copied = false
        }
    }
}
