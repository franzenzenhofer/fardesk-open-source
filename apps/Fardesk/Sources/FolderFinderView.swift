import FardeskModels
import FardeskSearch
import FardeskStore
import SwiftUI

/// The Folder row of the New chat sheet (#214): the picked folder, and under it, once tapped, "Find a folder": one
/// field and a short list. A name searches the computer's folders, a path ("/..." or "~/...") lists the folders inside
/// it. A tap on a listed folder chooses it and closes the finder; its arrow walks down into it, and "Use this folder"
/// picks the folder the field shows (owner, 2026-12-01: "if we select one, that one is chosen"). A computer
/// without the feature "folder-browse" keeps its recent folders and "Other..." for a typed path.
struct FolderFinderView: View {
    @Binding var draft: NewSessionDraft
    /// The chosen computer's start list: most used, then the usual places.
    let start: [RecentFolder]
    /// The finder of the chosen computer; nil when it cannot list its folders.
    let finder: FolderFinder?
    let machine: String
    @State private var isOpen = false

    var body: some View {
        if let finder {
            pickedRow
            if isOpen {
                FolderFinderRows(finder: finder, list: finder.list(start: start, machine: machine)) { path in
                    draft.pick(folder: path)
                    isOpen = false
                }
            }
        } else {
            RecentFolderMenu(
                draft: $draft,
                folders: NewSessionPresentation.folderChoices(recent: start.map(\.path), picked: draft.showsOtherFolder ? "" : draft.folder))
        }
    }

    /// The picked folder; a tap opens or closes the finder under it.
    private var pickedRow: some View {
        Button { isOpen.toggle() } label: {
            LabeledContent("Folder") {
                HStack(spacing: 6) {
                    Text(draft.cwd.isEmpty ? "Choose" : FolderLabel.shortened(draft.cwd))
                        .lineLimit(1)
                        .truncationMode(.head)
                    Image(systemName: isOpen ? "chevron.up" : "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }
            .foregroundStyle(.primary)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("new-session-folder")
        .accessibilityHint(isOpen ? "Closes Find a folder" : "Opens Find a folder")
    }
}

/// The field, "Use this folder", one line of words and the list.
private struct FolderFinderRows: View {
    let finder: FolderFinder
    let list: FolderFinderList
    let use: (String) -> Void

    var body: some View {
        field
        if let pick = list.pick {
            Button { use(pick.path) } label: {
                Label(pick.unconfirmed ? "Use this folder anyway" : "Use this folder", systemImage: "checkmark")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.fardeskSecondary)
            .accessibilityIdentifier("folder-finder-use")
            .accessibilityValue(pick.label)
        }
        if let words = list.words {
            Text(words)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("folder-finder-words")
        }
        ForEach(list.groups) { group in
            if let title = group.title {
                Text(title).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            }
            ForEach(group.rows) { row in
                FolderFinderRow(row: row) { part in
                    if let path = finder.tap(part, on: row) { use(path) }
                }
            }
        }
    }

    private var field: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Find a folder", text: Binding(get: { finder.text }, set: { finder.type($0) }))
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .submitLabel(.search)
                .accessibilityIdentifier("folder-finder-field")
            if !finder.text.isEmpty {
                Button { finder.type("") } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Clear")
                .accessibilityIdentifier("folder-finder-clear")
            }
        }
    }
}

/// One folder: a tap on its name and path chooses it; the arrow at its end opens it to show the folders inside.
private struct FolderFinderRow: View {
    let row: FolderRow
    let tap: (FolderRowPart) -> Void

    var body: some View {
        HStack(spacing: 4) {
            Button { tap(.row) } label: {
                HStack(spacing: 10) {
                    Image(systemName: row.used ? "clock" : "folder")
                        .foregroundStyle(.secondary)
                        .frame(width: 22)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.name).foregroundStyle(.primary).lineLimit(1)
                        Text(row.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("folder-row-\(row.detail)")
            .accessibilityHint("Chooses this folder")
            Button { tap(.arrow) } label: {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: Metrics.touchTarget, height: Metrics.touchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open \(row.name)")
            .accessibilityIdentifier("folder-open-\(row.detail)")
            .accessibilityHint("Shows the folders inside")
        }
    }
}

/// A computer without "folder-browse" (an older daemon): a menu of its recent folders, and "Other..." for a typed path.
private struct RecentFolderMenu: View {
    @Binding var draft: NewSessionDraft
    let folders: [String]

    var body: some View {
        Menu {
            ForEach(folders, id: \.self) { path in
                Button { draft.pick(folder: path) } label: {
                    if isPicked(path) {
                        Label(FolderLabel.shortened(path), systemImage: "checkmark")
                    } else {
                        Text(FolderLabel.shortened(path))
                    }
                }
            }
            Button("Other...") { draft.showsOtherFolder = true }
                .accessibilityIdentifier("other-folder-button")
        } label: {
            LabeledContent("Folder") {
                Text(draft.cwd.isEmpty ? "Choose" : FolderLabel.shortened(draft.cwd))
                    .lineLimit(1)
                    .truncationMode(.head)
            }
            .foregroundStyle(.primary)
        }
        .accessibilityIdentifier("new-session-folder")
        if draft.showsOtherFolder {
            TextField("/path/to/folder", text: Binding(get: { draft.customFolder }, set: { draft.type(folder: $0) }))
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
        }
    }

    private func isPicked(_ path: String) -> Bool { !draft.showsOtherFolder && draft.folder == path }
}
