import SwiftUI
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

/// The small, muted mark that says which coding agent a chat runs on (owner, 2026-11-26: "below the minutes on the
/// right side ... subtle"): the maker's mark for Claude Code and Codex (assets `mark-<agent id>`, one-colour templates),
/// the letter pi for pi. An agent this app has no mark for shows none. The marks only name the agent; they belong to
/// their owners (see NOTICE).
struct AgentMark: View {
    let agentID: String
    let size: CGFloat

    private static let piAgent = "pi"

    var body: some View {
        Group {
            if BundledImage.exists("mark-\(agentID)") {
                Image("mark-\(agentID)").renderingMode(.template).resizable().scaledToFit()
            } else if agentID == Self.piAgent {
                Text("\u{03C0}").font(.system(size: size * 1.25, weight: .semibold, design: .serif)).minimumScaleFactor(0.5)
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(.tertiary)
        .accessibilityHidden(true)
    }
}

/// Whether the asset catalogue holds an image of this name: agents come from the machines, artwork from the app.
enum BundledImage {
    static func exists(_ name: String) -> Bool {
        #if canImport(UIKit)
        UIImage(named: name) != nil
        #else
        NSImage(named: name) != nil
        #endif
    }
}
