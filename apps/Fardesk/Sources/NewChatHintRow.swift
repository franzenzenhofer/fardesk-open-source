import FardeskModels
import FardeskStore
import SwiftUI

/// The first thing an empty new chat shows: where it runs, and that the first message goes in the composer below.
struct NewChatHintRow: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef

    var body: some View {
        if let text = model.newChatHint(ref) {
            Text(text)
                .font(.body)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("new-chat-hint")
        }
    }
}
