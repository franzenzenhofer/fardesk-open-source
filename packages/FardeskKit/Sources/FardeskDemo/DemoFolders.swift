import FardeskModels
import Foundation

/// The demo's folders to find (`Resources/Demo/folders.json`, #214): per computer its usual places and an invented
/// tree of folders. A computer in the file answers like a daemon with "folder-browse": a name searches the tree, a path
/// lists the folders inside it. One that is not in the file answers like an older daemon.
struct DemoFolders: Sendable {
    let home: String
    let places: [String: [String]]
    let trees: [String: [String]]

    static func load() throws -> DemoFolders {
        let root = try DemoJSON.object(DemoFixture.resource("folders", "json"))
        guard let home = root["home"] as? String, let machines = root["machines"] as? [String: [String: [String]]] else {
            throw DemoError.fixtureInvalid("folders.json needs a home and its machines")
        }
        return DemoFolders(home: home, places: machines.mapValues { $0["places"] ?? [] }, trees: machines.mapValues { $0["tree"] ?? [] })
    }

    func browses(_ key: String) -> Bool { trees[key] != nil }

    /// The machine as it announces itself: with "folder-browse" when it has a tree.
    func announced(_ machine: Machine, key: String) throws -> Machine {
        guard browses(key) else { return machine }
        return try DemoJSON.patched(machine, ["features": machine.features + [MachineFeature.folderBrowse.rawValue]])
    }

    /// The start list: the used folders, then the usual places, each with its group; without a tree, as an older daemon.
    func start(_ used: [RecentFolder], key: String, now: Date) -> [RecentFolder] {
        guard browses(key) else { return used }
        let places = (places[key] ?? []).map { RecentFolder(path: $0, lastUsedAt: now, group: .place) }
        return used.map { RecentFolder(path: $0.path, lastUsedAt: $0.lastUsedAt, group: .used) } + places
    }

    /// What the daemon's `GET /v1/folders/search` answers: an older daemon finds nothing for a path.
    func search(_ query: String, limit: Int, key: String, used: [String]) -> FolderSearch {
        let tree = trees[key] ?? []
        let isPath = query.hasPrefix("/") || query.hasPrefix("~")
        let found = isPath ? inside(query, tree: tree) : named(query, tree: tree, used: used)
        return FolderSearch(folders: found.prefix(limit).map { FolderSearch.Folder(path: $0, recent: used.contains($0)) })
    }

    /// The folders inside the last complete part of `query` whose names start with the rest, any case, by name.
    private func inside(_ query: String, tree: [String]) -> [String] {
        let path = query == "~" ? home + "/" : query.hasPrefix("~/") ? home + query.dropFirst() : query
        guard path.hasPrefix("/"), let cut = path.lastIndex(of: "/") else { return [] }
        let folder = String(path[..<cut])
        let start = path[path.index(after: cut)...].lowercased()
        return tree.filter { parent(of: $0) == folder && name(of: $0).lowercased().hasPrefix(start) }
            .sorted { name(of: $0).lowercased() < name(of: $1).lowercased() }
    }

    /// Every word in the name; used folders first, then a name that starts with the first word before one that holds it.
    private func named(_ query: String, tree: [String], used: [String]) -> [String] {
        let words = query.lowercased().split(separator: " ").map(String.init)
        let hits = tree.filter { path in words.allSatisfy { name(of: path).lowercased().contains($0) } }
        let first = words.first ?? ""
        func rank(_ path: String) -> Int { (used.contains(path) ? 0 : 2) + (name(of: path).lowercased().hasPrefix(first) ? 0 : 1) }
        return hits.sorted { (rank($0), $0) < (rank($1), $1) }
    }

    private func parent(of path: String) -> String { path.lastIndex(of: "/").map { String(path[..<$0]) } ?? "" }

    private func name(of path: String) -> String { path.split(separator: "/").last.map(String.init) ?? path }
}
