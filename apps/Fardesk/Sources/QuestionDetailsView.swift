import FardeskStore
import SwiftUI

/// One question as Claude Code shows it: header, question, the one preview that is being decided (above the buttons),
/// then each option as the caller's button with its description and, when several options have one, its own preview.
/// Shared by the pending card, the several-questions card and the card for a dialog handed off to the computer.
struct QuestionDetailsView<Choice: View>: View {
    let details: QuestionDetails
    @ViewBuilder let choice: (String) -> Choice

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let header = details.header {
                Text(header).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            }
            Text(details.text).font(.headline)
            if let shared = details.sharedPreview {
                PreviewBox(preview: shared, expansion: .full)
            }
            ForEach(details.options) { option in
                VStack(alignment: .leading, spacing: 6) {
                    choice(option.label)
                    if let description = option.description {
                        Text(description).font(.body).foregroundStyle(.secondary)
                    }
                    if let preview = option.preview { CollapsiblePreview(preview: preview) }
                }
            }
        }
    }
}

/// A text or a preview among several: about 8 lines, with "Show all" for the rest. The one expandable pattern of a
/// card: a question's option preview and a dialog's held messages (#531) both read whole through it.
struct CollapsiblePreview: View {
    let preview: QuestionDetails.Preview
    var font: Font = .system(.body, design: .monospaced)
    var identifier = "question-preview"
    /// Whole by default: a question gate shows what the terminal shows; "Show less" is the owner's choice.
    @State private var expansion = QuestionDetails.Preview.Expansion.full

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PreviewBox(preview: preview, expansion: expansion, identifier: identifier, font: font)
            if preview.isCollapsible {
                Button(expansion == .collapsed ? "Show all (\(preview.hiddenLineCount(.collapsed)) more lines)" : "Show less") {
                    expansion = expansion == .collapsed ? .full : .collapsed
                }
                .font(.body)
                .accessibilityIdentifier("\(identifier)-toggle")
            }
        }
    }
}

/// The preview in a box. It wraps at words (an email reads best that way on a narrow phone) and is selectable.
/// A very long one scrolls inside the box, so the answer buttons stay in reach; nothing is cut off. Also the words of a
/// dialog read from the terminal's screen (#255), line for line as the terminal shows them.
struct PreviewBox: View {
    let preview: QuestionDetails.Preview
    var expansion = QuestionDetails.Preview.Expansion.full
    var identifier = "question-preview"
    /// Monospace by default: a preview stands line for line as the terminal shows it. A held message's own words are
    /// plain text (#531).
    var font: Font = .system(.body, design: .monospaced)

    var body: some View {
        content
            .insetBoxBackground()
            .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private var content: some View {
        if preview.needsScrolling && expansion == .full {
            ScrollView { text }.frame(maxHeight: InsetBox.scrollingHeight)
        } else {
            text
        }
    }

    private var text: some View {
        Text(preview.shown(expansion))
            .font(font)
            .textSelection(.enabled)
            .padding(InsetBox.padding)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
