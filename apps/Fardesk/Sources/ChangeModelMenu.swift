import FardeskModels
import FardeskStore
import SwiftUI

/// Actions > More > Change model: Default and the machine's models, the chat's current one checked. Shown only for a
/// chat that can change its model and on a machine that lists the feature, so an older daemon never sees the call.
/// The row itself shows the new model after the chat's next answer; `AppModel.setModel` says so in one line.
struct ChangeModelMenu: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let session: SessionSummary
    let didChoose: () -> Void

    var body: some View {
        if model.offersChangeModel(session, on: ref.machineID) {
            Menu("Change model", systemImage: "cpu") {
                choice("Default", value: nil, id: ModelChoice.defaultName)
                ForEach(choices, id: \.self) { choice($0, value: $0, id: $0) }
            }
            .accessibilityIdentifier("action-change-model")
        }
    }

    private var choices: [String] { model.changeModelChoices(on: ref.machineID) }

    private var current: String? { ModelChoice.current(rowModel: session.model, among: choices) }

    private func choice(_ title: String, value: String?, id: String) -> some View {
        Button {
            didChoose()
            Task { await model.setModel(value, ref) }
        } label: {
            if current == id { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }
}
