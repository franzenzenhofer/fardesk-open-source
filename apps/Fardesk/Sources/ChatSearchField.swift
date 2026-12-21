import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

extension EnvironmentValues {
    /// The chat search of the model on screen (the real one, or the demo's); nil only before the app hands one over. An
    /// index that could not be opened is said by the feed itself, so no `try?` hides a broken search (#534).
    @Entry var searchFeed: SearchFeed?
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
    ///
    /// What the field is decides what the list gets (#534): a list whose index did not open shows one plain sentence and
    /// a retry instead of a field that ignores typing, and the list itself keeps browsing. Before a list has made its
    /// field there is nothing at all, so a normal first appearance never flashes a fault.
    func chatSearchField(
        _ state: SearchFieldState, hidesWhenScrolled: Bool
    ) -> some View {
        modifier(ChatSearchField(state: state, hidesWhenScrolled: hidesWhenScrolled))
    }
}

/// The words in the field, or the explanation and the retry in its place.
private struct ChatSearchField: ViewModifier {
    let state: SearchFieldState
    let hidesWhenScrolled: Bool
    @FocusState private var focused: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        switch state {
        case .starting:
            content
        case .ready(let search):
            content
                .searchable(
                    text: Binding(get: { search.query }, set: { search.type($0) }),
                    placement: .chats(hidesWhenScrolled: hidesWhenScrolled),
                    prompt: SearchWords.prompt
                )
                .searchFocused($focused)
                .onSubmit(of: .search) { focused = false }
        case .unavailable:
            content.safeAreaInset(edge: .top, spacing: 0) { SearchUnavailableNotice() }
        }
    }
}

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
    /// Whether the field holds words: then the results show instead of the list.
    var hasWords: Bool { !query.allSatisfy(\.isWhitespace) }
}
