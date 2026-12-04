import SwiftUI

/// The picture of a coding agent: its avatar asset `avatar-<id>` when the app has one, else the SF Symbol its machine
/// named for it, else a plain terminal glyph. A new agent therefore needs no code here: it shows up with a symbol.
struct AgentFace: View {
    let agentID: String
    let symbol: String?

    var body: some View {
        if BundledImage.exists("avatar-\(agentID)") {
            Image("avatar-\(agentID)").resizable().scaledToFit()
        } else {
            Image(systemName: symbol ?? "terminal")
                .resizable()
                .scaledToFit()
                .padding(14)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.secondary.opacity(0.15))
        }
    }
}
