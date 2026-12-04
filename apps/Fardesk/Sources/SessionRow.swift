import FardeskModels
import FardeskStore
import SwiftUI

/// One session in the list, as the owner's design kit draws it (2026-11-22, `public/docs/design/LIST-ROW.md`):
/// the agent's avatar with the state badge on its corner, the title with the time, then one muted line
/// "State · newest line" of up to two lines, the pin and the small agent mark under the time. Inset dividers, one card per machine.
///
/// The list hands each row its value (`SessionRowValue`, from `SessionRowValues`, kept per chat, #198); the row
/// observes nothing itself. It sets what the List reads from a row (the tag a tap selects, the swipes, the menu, and
/// the insets in `SessionRowContent`), so a caller never wraps it in `.equatable()`: the List does not see through
/// that wrapper (the tap then opens nothing). `FlowTourListTapUITests` holds this.
struct SessionRow: View {
    let ref: SessionRef
    let session: SessionSummary
    let value: SessionRowValue
    /// The found words of a search; a row of the search results says so in its identifier.
    var marks: RowMarks?

    var body: some View {
        SessionRowContent(ref: ref, value: value, marks: marks, identifier: "\(marks == nil ? "session-row" : "search-hit")-\(session.id)")
            .tag(Route.session(ref))
            .sessionRowSwipes(ref: ref, session: session)
            .contextMenu { SessionActionButtons(ref: ref, session: session) }
    }
}

extension EnvironmentValues {
    /// The two settings every chat row reads, read once by the list (its `@AppStorage`) instead of once per row.
    @Entry var rowLook = SessionRowLook(automaticColours: ColourCoding.defaultValue, pictureStyle: DefaultPictureStyle.defaultValue)
    /// The open chat: its row is the selected one in the list (it stays in sight beside the chat on the iPad and the Mac).
    @Entry var selectedChat: SessionRef?
}

extension Route {
    /// The chat this route shows, if it shows one.
    var selectedChat: SessionRef? {
        if case .session(let ref) = self { ref } else { nil }
    }
}

/// The words of the selected row stay readable in the dark look. The list fills a selected row with the app's tint,
/// the primary colour (black in the light look, white in the dark one), and makes white the row's foreground style in
/// both looks. In the dark look that was white on white (seen in the store pictures of 2026-12-01): there the row's
/// foreground is black.
private struct ReadableWhenSelected: ViewModifier {
    let ref: SessionRef
    @Environment(\.selectedChat) private var selected
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if selected == ref, scheme == .dark {
            content.foregroundStyle(Color.black)
        } else {
            content
        }
    }
}

/// The room of a row in the list: air above and below, at least the row height, the row's insets.
private struct RowFrame: ViewModifier {
    func body(content: Content) -> some View {
        content
            // A row taller than the minimum (a search hit with its context lines, large text) keeps air above and below.
            .padding(.vertical, RowMetrics.vertical)
            .frame(maxWidth: .infinity, minHeight: RowMetrics.minHeight, alignment: .leading)
            .contentShape(.rect)
            .listRowInsets(EdgeInsets(top: 0, leading: RowMetrics.leading, bottom: 0, trailing: RowMetrics.trailing))
    }
}

/// The row's own identifier where the caller hands one in; a caller that names the row itself (Older chats) passes none.
private struct RowIdentifier: ViewModifier {
    let identifier: String?

    func body(content: Content) -> some View {
        if let identifier { content.accessibilityIdentifier(identifier) } else { content }
    }
}

/// Row geometry in points: the kit's layout at WhatsApp's proportions (owner, 2026-11-22: 55 pt avatar, 76 pt rows).
enum RowMetrics {
    static let avatar: CGFloat = 55
    static let leading: CGFloat = 13
    static let gap: CGFloat = 12
    static let trailing: CGFloat = 14.5
    static let minHeight: CGFloat = 76
    static let vertical: CGFloat = 8
    static let badge: CGFloat = 24
    static let badgeRing: CGFloat = 3
    static let badgeOffset = CGSize(width: 21, height: 20)
    static let pin: CGFloat = 15
    static let agentMark: CGFloat = 13
}

struct SessionRowContent: View {
    let ref: SessionRef
    let value: SessionRowValue
    var marks: RowMarks?
    /// The row's accessibility identifier, on the row's own element (not on its Dismiss button).
    var identifier: String?
    @ScaledMetric(relativeTo: .headline) private var titleSize: CGFloat = 17.5
    @ScaledMetric(relativeTo: .subheadline) private var previewSize: CGFloat = 14
    @ScaledMetric(relativeTo: .footnote) private var timeSize: CGFloat = 13.3

    private var model: SessionRowModel { value.model }
    private var colour: LabelColor? { value.colour }
    private var chatImage: ChatImageKey? { value.picture.imageHash.map { ChatImageKey(ref: ref, hash: $0) } }
    private var emoji: EmojiPicture? { value.picture.emojiPicture }

    var body: some View {
        if model.offersDismiss {
            // #260: a wait at the computer the owner can dismiss: the button directly under the row's line, under the
            // words (not under the picture). It is its own element beside the row's, so a tap on it never opens the chat.
            VStack(alignment: .leading, spacing: 6) {
                rowElement(mainLine)
                RowDismissButton(ref: ref)
                    .padding(.leading, RowMetrics.avatar + RowMetrics.gap)
            }
            .modifier(RowFrame())
        } else {
            rowElement(mainLine.modifier(RowFrame()))
        }
    }

    /// The row as one element for VoiceOver and the UI tests: its sentence, its colour, its identifier.
    private func rowElement(_ content: some View) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(model.accessibilityLabel + (marks?.spokenContext ?? ""))
            // The colour the user gave the chat (the ring), for VoiceOver and the UI tests.
            .accessibilityValue(colour.map { "Colour \($0.hex)" } ?? "")
            .accessibilityAddTraits(.isButton)
            .modifier(RowIdentifier(identifier: identifier))
    }

    private var mainLine: some View {
        HStack(alignment: .center, spacing: RowMetrics.gap) {
            AgentAvatar(agentID: model.agentID, symbol: model.agentSymbol, badge: model.badge, colour: colour, chatImage: chatImage, emoji: emoji)
            VStack(alignment: .leading, spacing: 3) {
                titleLine
                previewLine
                if let context = marks?.context {
                    Text(context).font(.system(size: previewSize)).foregroundStyle(.secondary).lineLimit(2)
                }
            }
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
            .modifier(ReadableWhenSelected(ref: ref))
        }
    }

    private var titleLine: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            titleText
                .font(.system(size: titleSize, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 0)
            if let time = model.time {
                Text(time)
                    .font(.system(size: timeSize))
                    .foregroundStyle(.secondary)
                    .fixedSize()
                    .layoutPriority(1)
            }
        }
    }

    private var titleText: Text {
        if let marked = marks?.title { Text(marked) } else { Text(model.title) }
    }

    /// "Your turn" leads in blue with a dot, "Your turn · 1 job running" in green without one (owner, 2026-11-24);
    /// "Working" in the same green; the rest of the line stays grey.
    private var previewText: Text {
        switch model.lead {
        case nil: Text(model.preview)
        case .jobsRunning, .working: Text(model.lead?.words ?? "").foregroundStyle(StateColor.ok) + Text(model.previewAfterLead)
        case .yourTurn: yourTurnText
        }
    }

    private var yourTurnText: Text {
        // The small dot sits on the baseline; lifted so its middle meets the middle of the lowercase letters.
        let dot = Text(Image(systemName: "circle.fill")).font(.system(size: previewSize * 0.6)).baselineOffset(previewSize * 0.1)
        let turn = dot + Text(" ") + Text(SessionPresentation.yourTurn)
        return turn.foregroundStyle(StateColor.yourTurn) + Text(model.previewAfterLead)
    }

    private var previewLine: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            previewText
                .font(.system(size: previewSize))
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading)
            if model.pinned {
                Image("row-pin")
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: RowMetrics.pin, height: RowMetrics.pin)
                    .foregroundStyle(.secondary)
            }
            // Under the time, at the row's trailing edge: which agent the chat runs on (the picture no longer says it).
            AgentMark(agentID: model.agentID, size: RowMetrics.agentMark)
        }
    }
}

/// The agent's round avatar (the same frame for every agent) with the state badge cut into its bottom corner.
/// A colour the user gave the chat shows as a ring around the avatar. A chat with a picture (its own, the emoji
/// picture drawn here, or the machine's generated pattern) shows it in the same circle instead of the agent's avatar.
struct AgentAvatar: View {
    let agentID: String
    let symbol: String?
    let badge: SessionBadge
    let colour: LabelColor?
    let chatImage: ChatImageKey?
    let emoji: EmojiPicture?
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        face
            .frame(width: RowMetrics.avatar, height: RowMetrics.avatar)
            .saturation(badge.showsPictureInColour ? 1 : 0)
            .clipShape(.circle)
            .overlay {
                if let colour { Circle().strokeBorder(colour.swatch, lineWidth: 3) }
            }
            .overlay {
                SessionBadgeView(badge: badge)
                    .offset(x: layoutDirection == .rightToLeft ? -RowMetrics.badgeOffset.width : RowMetrics.badgeOffset.width,
                            y: RowMetrics.badgeOffset.height)
            }
    }
}

extension AgentAvatar {
    @ViewBuilder fileprivate var face: some View {
        if let emoji {
            EmojiPictureView(picture: emoji)
        } else if let chatImage {
            ChatImageView(key: chatImage) { agentFace }
        } else {
            agentFace
        }
    }

    private var agentFace: some View { AgentFace(agentID: agentID, symbol: symbol) }
}

/// The state badge: a ring in the card colour, a filled disc in the state colour, a white mark
/// (outlined on a pale disc for "in background").
/// The one badge of the app: chat rows, the Coordinator row and the Coordinator toolbar icon all draw it here.
struct SessionBadgeView: View {
    let badge: SessionBadge
    var size = RowMetrics.badge

    var body: some View {
        let tint = Color(hex: badge.colourHex)
        ZStack {
            Circle().fill(Color.cardSurface)
            Circle()
                .fill(badge.isOutlined ? StateColor.okTint : tint)
                .overlay { Circle().strokeBorder(tint, lineWidth: 1.5) }
                .padding(RowMetrics.badgeRing)
            BadgeMark(badge: badge)
                .foregroundStyle(badge.isOutlined ? tint : .white)
        }
        .frame(width: RowMetrics.badge, height: RowMetrics.badge)
        .scaleEffect(size / RowMetrics.badge)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

extension View {
    /// The badge on the bottom-right corner of an icon (the Coordinator row and its toolbar icon); nothing for nil.
    func stateBadgeCorner(_ badge: SessionBadge?, size: CGFloat, offset: CGFloat) -> some View {
        overlay(alignment: .bottomTrailing) {
            if let badge { SessionBadgeView(badge: badge, size: size).offset(x: offset, y: offset) }
        }
    }
}

private struct BadgeMark: View {
    let badge: SessionBadge

    var body: some View {
        switch badge {
        case .working, .background:
            HStack(spacing: 2.6) { ForEach(0..<3, id: \.self) { _ in Circle().frame(width: 2.7, height: 2.7) } }
        case .yourTurn:
            Image(systemName: "arrow.uturn.backward").font(.system(size: 10, weight: .bold))
        case .needsYou:
            Image(systemName: "exclamationmark").font(.system(size: 11, weight: .heavy))
        case .dismissed:
            Image(systemName: FardeskSymbol.waitingAtComputer).font(.system(size: 9, weight: .bold))
        case .stopped:
            RoundedRectangle(cornerRadius: 1).frame(width: 6.5, height: 6.5)
        }
    }
}

extension Color {
    /// The colour of the list card, so the badge ring cuts cleanly into the avatar in light and dark mode.
    static var cardSurface: Color {
        #if os(iOS)
        Color(uiColor: .secondarySystemGroupedBackground)
        #else
        Color(nsColor: .controlBackgroundColor)
        #endif
    }
}
