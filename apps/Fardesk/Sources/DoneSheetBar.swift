import SwiftUI

extension View {
    /// The bar of every sheet that only closes: an inline title and "Done" on the confirming side. One place, so every
    /// such sheet looks and closes the same. `doneID` names the button for the UI tests.
    func doneSheetBar(_ title: String, doneID: String? = nil) -> some View {
        modifier(DoneSheetBar(title: title, doneID: doneID))
    }
}

private struct DoneSheetBar: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let doneID: String?

    func body(content: Content) -> some View {
        content
            .navigationTitle(title)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }.accessibilityIdentifier(doneID ?? "sheet-done")
                }
            }
    }
}
