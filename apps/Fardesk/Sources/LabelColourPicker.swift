import FardeskModels
import FardeskStore
import SwiftUI

/// The Colour of the Session info sheet, the one home of a chat's colour (owner, 2026-11-25): the system colour picker for
/// any colour, a short row of quick colours, and one "No colour" control with its word.
struct CompactColourRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.self) private var environment
    let ref: SessionRef
    let session: SessionSummary
    @State private var picked: Color = .blue
    @State private var pending: Task<Void, Never>?
    private let settleDelay = Duration.milliseconds(500)

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            LabeledContent("Colour") {
                ColorPicker("Colour", selection: $picked, supportsOpacity: false)
                    .labelsHidden()
                    .accessibilityIdentifier("colour-custom-picker")
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: Metrics.touchTarget), spacing: 0)], alignment: .leading, spacing: 0) {
                ForEach(LabelPalette.quick, id: \.color) { preset in quickColour(preset) }
            }
            if session.label.color != nil {
                Button("No colour") { apply(nil) }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("colour-none")
            }
        }
        .onAppear { if let color = session.label.color { picked = color.swatch } }
        .onChange(of: picked) { _, color in applyAfterPause(color) }
    }

    private func quickColour(_ preset: LabelPreset) -> some View {
        let isPicked = session.label.color == preset.color
        return Button { apply(preset.color) } label: {
            Circle().fill(preset.color.swatch).frame(width: 28, height: 28)
                .overlay { if isPicked { Image(systemName: "checkmark").font(.body.bold()).foregroundStyle(preset.color.markColor) } }
                .frame(width: Metrics.touchTarget, height: Metrics.touchTarget)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(preset.name)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
    }

    private func apply(_ color: LabelColor?) {
        pending?.cancel()
        Task { await model.label(.color(color), ref) }
    }

    /// The system picker reports every step of a drag; only the colour it rests on is sent.
    private func applyAfterPause(_ color: Color) {
        pending?.cancel()
        let chosen = LabelColor(color, in: environment)
        guard chosen != session.label.color else { return }
        pending = Task {
            try? await Task.sleep(for: settleDelay)
            guard !Task.isCancelled else { return }
            await model.label(.color(chosen), ref)
        }
    }
}
