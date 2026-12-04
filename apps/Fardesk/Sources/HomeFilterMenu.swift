import FardeskStore
import SwiftUI

/// A toolbar menu that narrows the session list: all chats, one coding agent, or one home (account) of that agent.
/// Every thing stands once (owner, 2026-11-26: "properly structured, not duplicate"): "All", the agents (only when there
/// are several), then one section per agent that has several homes, named "<agent> homes", with the bare home names.
/// An agent with one home has no home row: choosing the agent already says it.
struct HomeFilterMenu: View {
    let groups: [ListFilterGroup]
    @Binding var selection: ListFilter?

    var body: some View {
        Menu {
            choices {
                Text("All").tag(ListFilter?.none).accessibilityIdentifier("list-filter-all")
            }
            if groups.count > 1 {
                Section("Agent") {
                    choices {
                        ForEach(groups) { group in
                            Text(group.name).tag(Optional(group.filter)).accessibilityIdentifier("agent-filter-\(group.agentID)")
                        }
                    }
                }
            }
            ForEach(groups.filter(\.hasSeveralHomes)) { group in
                Section("\(group.name) homes") {
                    choices {
                        ForEach(group.homes, id: \.self) { home in
                            Text(home).tag(Optional(group.filter(home: home)))
                                .accessibilityLabel("\(group.name) home \(home)")
                                .accessibilityIdentifier("home-filter-\(home)")
                        }
                    }
                }
            }
        } label: {
            ToolbarIcon(systemName: selection == nil ? "person.2" : "person.2.fill")
        }
        .accessibilityLabel(selection == nil ? "Filter" : "Filter: \(ListFilters.name(of: selection, groups: groups))")
        .accessibilityIdentifier("home-filter-menu")
    }

    /// One inline picker over the shared selection: the choices stand in the menu itself, one tap deep.
    private func choices<Options: View>(@ViewBuilder _ options: () -> Options) -> some View {
        Picker("Show", selection: $selection, content: options)
            .pickerStyle(.inline)
            .labelsHidden()
    }
}
