import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

extension EnvironmentValues {
    /// The chat search of the model on screen (the real one, or the demo's); nil when its index could not be made.
    @Entry var searchFeed: SearchFeed?
}

/// The found words of a search on a chat row: the title with its words marked, and the line that says where the chat
/// is. Plain values, so the row itself needs no search types.
struct RowMarks: Equatable {
    let title: AttributedString?
    let context: AttributedString

    init(_ text: SearchRowText) {
        title = text.title?.attributed
        context = text.contextLine
    }

    /// The context line for VoiceOver, after the row's own words.
    var spokenContext: String { ", " + String(context.characters) }
}

extension SearchFieldPlacement {
    /// Where a chat search field sits: in the navigation bar's drawer on the phone (hidden until the list is pulled
    /// down when `hidesWhenScrolled`, else always in sight), at the top of the sidebar on the Mac.
    static func chats(hidesWhenScrolled: Bool) -> SearchFieldPlacement {
        #if os(iOS)
        .navigationBarDrawer(displayMode: hidesWhenScrolled ? .automatic : .always)
        #else
        .sidebar
        #endif
    }
}

extension View {
    /// The system search field bound to a chat search: one field, its own clear button, "Search" on the keyboard, and
    /// Search closes the keyboard and keeps the results (results follow every key anyway).
    func chatSearchField(_ search: ChatSearch?, hidesWhenScrolled: Bool) -> some View {
        modifier(ChatSearchField(search: search, hidesWhenScrolled: hidesWhenScrolled))
    }
}

private struct ChatSearchField: ViewModifier {
    let search: ChatSearch?
    let hidesWhenScrolled: Bool
    @FocusState private var focused: Bool

    func body(content: Content) -> some View {
        content
            .searchable(
                text: Binding(get: { search?.query ?? "" }, set: { search?.type($0) }),
                placement: .chats(hidesWhenScrolled: hidesWhenScrolled),
                prompt: SearchWords.prompt
            )
            .searchFocused($focused)
            .onSubmit(of: .search) { focused = false }
    }
}

extension ChatSearch {
    /// Whether the field holds words: then the results show instead of the list.
    var hasWords: Bool { !query.allSatisfy(\.isWhitespace) }
}

/// The results of the main list's search, across all computers, over the list while the field holds words: Live, then
/// Stopped, each hit the normal chat row with its computer and the found words marked; a tap opens the chat. While a
/// newer search runs the last result stays; "no match" shows only when the result answers the words in the field.
/// Only this view reads the typed words, so a key never rebuilds the list under it.
struct ChatSearchResults: View {
    @Environment(AppModel.self) private var model
    @Environment(SharedClock.self) private var clock
    @Environment(\.rowLook) private var look
    let search: ChatSearch
    let selection: Binding<Route?>
    /// The list's kept row values: a hit's row is the chat's row with its marks.
    let rowValues: SessionRowValues

    var body: some View {
        if search.hasWords { results }
    }

    private var results: some View {
        List(selection: selection) {
            ForEach(search.result?.sections ?? []) { section in
                Section {
                    ForEach(section.hits) { hit in row(hit) }
                    SearchMore(count: section.more)
                } header: {
                    Text(section.kind.title).accessibilityIdentifier("search-section-\(section.kind.title.lowercased())")
                }
            }
            if search.isCurrent, search.result?.isEmpty == true {
                Section { SearchNoMatch(text: SearchWords.noMatch(search.query, scope: .everything)) }
            }
            Section { SearchNetRow(query: search.query, scope: .everything, found: search.isCurrent ? search.result?.found : nil) }
        }
        .machineListStyle()
        .accessibilityIdentifier("search-results")
    }

    @ViewBuilder
    private func row(_ hit: SearchHit) -> some View {
        if let session = model.sessionOrBrowsed(hit.chat) {
            let machine = model.state.machines.first { $0.id == hit.chat.machineID }
            let value = rowValues.value(for: hit.chat, SessionRowInputs(session: session, on: machine, look: look, now: clock.now))
            let marks = RowMarks(SearchRowText(hit: hit, session: session, computer: machine?.shownName))
            SessionRow(ref: hit.chat, session: session, value: value, marks: marks)
        }
    }
}

/// The last row of every result list, also of an empty one (round 13 row 6, #212): "Ask the Coordinator to find it",
/// with the Coordinator's symbol. A tap opens the Coordinator with a text in its composer (`SearchNet.ask`) that the
/// owner reads and sends himself; the tap sends nothing. Not there while no machine runs a Coordinator or it is
/// switched off there (`offersCoordinator`); while its machine is offline it is grey and a tap says why, like the
/// header's icon. Its words never change, so its height does not depend on the words typed or the results: it never
/// moves the rows above it.
struct SearchNetRow: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let query: String
    let scope: SearchScope
    var computer: String?
    /// How many chats the search found for `query`; nil while it has not answered these words.
    let found: Int?
    @State private var hubReason: OfflineReason?

    var body: some View {
        if model.offersCoordinator {
            let button = model.coordinatorButton
            Button { tap(button) } label: {
                Label {
                    Text(SearchNet.title).foregroundStyle(button == .available ? Color.primary : Color.secondary)
                } icon: {
                    Image(systemName: CoordinatorPresentation.symbol).foregroundStyle(.tint)
                }
                .font(.body)
                .lineLimit(2)
                .frame(maxWidth: .infinity, minHeight: Metrics.touchTarget, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .selectionDisabled()
            .disabledInDemo(.coordinator)
            .accessibilityIdentifier("search-net")
            .sheet(item: $hubReason) { OfflineReasonSheet(reason: $0) }
        }
    }

    private func tap(_ button: CoordinatorButton?) {
        if case .hubOffline(let reason) = button {
            hubReason = reason
            return
        }
        coordinator.openCoordinator(filling: SearchNet.ask(query: query, scope: scope, computer: computer, found: found), in: model)
    }
}

/// The line under a result list that shows only the best hits: how many more chats matched, and that more words narrow
/// them. Nothing when nothing was left out.
struct SearchMore: View {
    let count: Int

    var body: some View {
        if let text = SearchWords.more(count) {
            Text(text).font(.caption).foregroundStyle(.secondary).accessibilityIdentifier("search-more")
        }
    }
}

/// What a result list says when nothing matched: the words and where they were searched.
struct SearchNoMatch: View {
    let text: String

    var body: some View {
        Text(text).font(.body).foregroundStyle(.secondary).accessibilityIdentifier("search-no-match")
    }
}
