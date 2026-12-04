import FardeskModels
import FardeskStore
import SwiftUI

/// The full plan, scrolling inside the card; "Show the whole plan" lifts the height limit.
struct PlanText: View {
    let plan: String
    @State private var showsAll = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if showsAll {
                LoadedMarkdownText(text: plan)
            } else {
                ScrollView { LoadedMarkdownText(text: plan).frame(maxWidth: .infinity, alignment: .leading) }
                    .frame(maxHeight: 320)
            }
            Button(showsAll ? "Show less" : "Show the whole plan") { showsAll.toggle() }
                .buttonStyle(.fardeskSecondary)
                .accessibilityIdentifier("plan-expand")
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.secondary.opacity(0.12), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("plan-text")
    }
}
