import SwiftUI

/// The one small sheet that only explains something: a title, the explanation, "Done" (round 9: the Coordinator-off
/// sheet and the offline reason sheet were two copies of it).
struct InfoSheet<Content: View>: View {
    let title: String
    let identifier: String
    @ViewBuilder let content: Content

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                content
                Spacer()
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .doneSheetBar(title)
        }
        .presentationDetents([.medium])
        .accessibilityIdentifier(identifier)
    }
}
