import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

extension EnvironmentValues {
    /// The chat search of the model on screen (the real one, or the demo's); nil only before the app hands one over. An
    /// index that could not be opened is said by the feed itself, so no `try?` hides a broken search (#534).
    @Entry var searchFeed: SearchFeed?
}

/// Where a chat search field sits on the phone. On the Mac both are the system field at the top of the sidebar.
enum ChatSearchPlace {
    /// The main list: the system field in the navigation bar's drawer, hidden until the list is pulled down.
    case drawer
    /// Older chats: a field of our own on top of the list, always in sight. The system field puts an X of its own next to
    /// the X that clears the words, and the owner wants a Search button there (#208).
    case onTop
}

extension View {
    /// The field of a chat search: one X that clears the words, "Search" on the keyboard, and Search closes the keyboard
    /// and keeps the results (results follow every key anyway).
    ///
    /// What the field is decides what the list gets (#534): a list whose index did not open shows one plain sentence and
    /// a retry instead of a field that ignores typing, and the list itself keeps browsing. Before a list has made its
    /// field there is nothing at all, so a normal first appearance never flashes a fault.
    func chatSearchField(
        _ state: SearchFieldState, place: ChatSearchPlace
    ) -> some View {
        modifier(ChatSearchField(state: state, place: place))
    }
}

/// The words in the field, or the explanation and the retry in its place.
private struct ChatSearchField: ViewModifier {
    let state: SearchFieldState
    let place: ChatSearchPlace

    @ViewBuilder
    func body(content: Content) -> some View {
        switch state {
        case .starting:
            content
        case .ready(let search):
            #if os(iOS)
            switch place {
            case .drawer: content.modifier(SystemSearchField(search: search, placement: .navigationBarDrawer(displayMode: .automatic)))
            case .onTop: content.safeAreaInset(edge: .top, spacing: 0) { OwnSearchField(search: search) }
            }
            #else
            content.modifier(SystemSearchField(search: search, placement: .sidebar))
            #endif
        case .unavailable:
            content.safeAreaInset(edge: .top, spacing: 0) { SearchUnavailableNotice() }
        }
    }
}

private struct SystemSearchField: ViewModifier {
    let search: ChatSearch
    let placement: SearchFieldPlacement
    @FocusState private var focused: Bool

    func body(content: Content) -> some View {
        content
            .searchable(text: search.words, placement: placement, prompt: SearchWords.prompt)
            .searchFocused($focused)
            .onSubmit(of: .search) { focused = false }
    }
}

#if os(iOS)
/// One X, inside the field, that clears the words; Search beside it closes the keyboard and keeps the results (#208).
private struct OwnSearchField: View {
    let search: ChatSearch
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 0) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).padding(.leading, 12)
                TextField(SearchWords.prompt, text: search.words)
                    .focused($focused)
                    .submitLabel(.search)
                    .onSubmit { focused = false }
                    .autocorrectionDisabled()
                    .padding(.leading, 8)
                    .frame(minHeight: Metrics.touchTarget)
                    .accessibilityIdentifier("older-search-field")
                if !search.query.isEmpty { clearButton }
            }
            .background(.primary.opacity(0.08), in: .capsule)
            Button("Search") { focused = false }
                .buttonStyle(.fardeskChip)
                .accessibilityIdentifier("older-search-button")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(.bar)
    }

    /// The keyboard stays: whoever clears the words types the next ones.
    private var clearButton: some View {
        Button { search.type("") } label: {
            Image(systemName: "xmark.circle.fill")
                .foregroundStyle(.secondary)
                .frame(width: Metrics.touchTarget, height: Metrics.touchTarget)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Clear")
        .accessibilityIdentifier("older-search-clear")
    }
}
#endif

/// What a list shows instead of a search field while the index could not be opened (#534, #557): what is wrong, in one
/// plain sentence, and Fix it that rebuilds the index. The list under it is untouched, so every chat stays where it
/// was. The repair runs here, where it was tapped (#566).
private struct SearchUnavailableNotice: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(SearchWords.unavailable)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if model.searchRepairer != nil {
                RepairButton(target: .search, look: .full)
            }
        }
        .frame(maxWidth: .infinity, minHeight: Metrics.touchTarget, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(.bar)
        .accessibilityIdentifier("search-unavailable")
    }
}

extension ChatSearch {
    /// The words as a text field writes them.
    fileprivate var words: Binding<String> { Binding(get: { self.query }, set: { self.type($0) }) }

    /// Whether the field holds words: then the results show instead of the list.
    var hasWords: Bool { !query.allSatisfy(\.isWhitespace) }
}
