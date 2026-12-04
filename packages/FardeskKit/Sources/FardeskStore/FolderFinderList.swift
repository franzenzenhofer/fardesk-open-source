import FardeskModels
import Foundation

/// The two parts of a listed folder (owner, 2026-12-01: "if we select one, that one is chosen"): a tap on the row
/// chooses the folder, a tap on the arrow at its end opens it to show the folders inside.
public enum FolderRowPart: Equatable, Sendable {
    case row
    case arrow
}

/// One folder in the finder's list. A tap on it chooses it; its arrow walks down into it.
public struct FolderRow: Equatable, Sendable, Identifiable {
    /// As the computer wrote it; this is what a chat is started in.
    public let path: String
    public let name: String
    /// The path, shortened with the home folder as "~".
    public let detail: String
    /// A folder chats were started in before.
    public let used: Bool

    public var id: String { path }

    init(path: String, used: Bool) {
        self.path = path
        name = FolderPath.name(path)
        detail = FolderPath.key(path)
        self.used = used
    }
}

/// A titled part of the list: the start list has "Most used" and "Places"; an answer has one part without a title.
public struct FolderRowGroup: Equatable, Sendable, Identifiable {
    public let title: String?
    public let rows: [FolderRow]

    public var id: String { title ?? "" }
}

/// The folder "Use this folder" picks.
public struct FolderPick: Equatable, Sendable {
    public let path: String
    /// Shortened with the home folder as "~".
    public let label: String
    /// The computer did not find it: the button says "anyway", and the computer has the last word at Create chat.
    public let unconfirmed: Bool
}

/// Where the finder stands.
public enum FolderFinderStatus: Equatable, Sendable {
    /// Nothing typed: the start list.
    case start
    /// A newer search runs; the last list stays on screen.
    case searching
    case found
    /// The answer for the text in the field is empty: no folder of that name, or no folder inside the one shown.
    case nothingFound
    /// The typed path is not a folder of the computer.
    case missingPath
    /// The computer did not answer the text in the field.
    case failed
}

/// What the finder shows for the text in its field, the computer's start list and its last answer (#214). Pure: the
/// view draws it, `FolderFinder` keeps the text and the answers.
public struct FolderFinderList: Equatable, Sendable {
    /// The start list: at most this many used folders, then every usual place in its own group.
    public static let startUsedLimit = 4
    /// The start list of a computer that sends no groups.
    public static let startLimit = 8

    public let groups: [FolderRowGroup]
    public let status: FolderFinderStatus
    public let pick: FolderPick?
    /// One line under the field; nil when the list says it all (and while a search runs: no blink).
    public let words: String?

    /// `known`: the folders reached by a tap, by `FolderPath.key`, with the path the computer wrote. `failed`: the
    /// computer did not answer the text in the field. `limit`: how many folders one answer holds at most.
    public init(
        text: String, start: [RecentFolder], answer: FolderAnswer?, failed: Bool = false, known: [String: String] = [:],
        machine: String, limit: Int
    ) {
        let query = FolderQuery(text)
        guard query != .start else {
            self.init(groups: Self.startGroups(start), status: .start, pick: nil, words: nil)
            return
        }
        let current = answer.flatMap { $0.text == text ? $0 : nil }
        let status = failed ? .failed : current.map { Self.status(of: $0, query: query) } ?? .searching
        let rows = answer.map { $0.folders.map { FolderRow(path: $0.path, used: $0.recent) } } ?? []
        let pick = Self.pick(query: query, current: current, status: status, known: known)
        let words = Self.words(query: query, status: status, count: current?.folders.count ?? 0, machine: machine, limit: limit)
        self.init(groups: rows.isEmpty ? [] : [FolderRowGroup(title: nil, rows: rows)], status: status, pick: pick, words: words)
    }

    private init(groups: [FolderRowGroup], status: FolderFinderStatus, pick: FolderPick?, words: String?) {
        self.groups = groups
        self.status = status
        self.pick = pick
        self.words = words
    }

    /// Most used, then the usual places, never cut off by the used ones. A computer without groups: its first folders.
    static func startGroups(_ start: [RecentFolder]) -> [FolderRowGroup] {
        guard start.contains(where: { $0.group != nil }) else {
            let rows = start.prefix(startLimit).map { FolderRow(path: $0.path, used: true) }
            return rows.isEmpty ? [] : [FolderRowGroup(title: nil, rows: rows)]
        }
        let used = start.filter { $0.group != .place }.prefix(startUsedLimit).map { FolderRow(path: $0.path, used: true) }
        let places = start.filter { $0.group == .place }.map { FolderRow(path: $0.path, used: false) }
        return [FolderRowGroup(title: "Most used", rows: used), FolderRowGroup(title: "Places", rows: places)].filter { !$0.rows.isEmpty }
    }

    private static func status(of answer: FolderAnswer, query: FolderQuery) -> FolderFinderStatus {
        if !answer.folders.isEmpty { return .found }
        guard case .path(let typed) = query else { return .nothingFound }
        // A name being typed that no folder starts with is no folder; a shown folder is missing only when asked.
        if FolderPath.shownFolder(of: typed) == nil { return .missingPath }
        return answer.exists == false ? .missingPath : .nothingFound
    }

    /// Only a path picks: the folder it shows, or the folder whose full name was typed.
    private static func pick(query: FolderQuery, current: FolderAnswer?, status: FolderFinderStatus, known: [String: String]) -> FolderPick? {
        guard case .path(let typed) = query else { return nil }
        let missing = status == .missingPath
        if let shown = FolderPath.shownFolder(of: typed) {
            let parent = current?.folders.first.map { ($0.path as NSString).deletingLastPathComponent }
            let path = known[FolderPath.key(shown)] ?? parent ?? shown
            return FolderPick(path: path, label: FolderPath.key(path), unconfirmed: missing)
        }
        if let exact = current?.folders.first(where: { FolderPath.same($0.path, typed) }) {
            return FolderPick(path: exact.path, label: FolderPath.key(exact.path), unconfirmed: false)
        }
        return missing ? FolderPick(path: typed, label: FolderPath.key(typed), unconfirmed: true) : nil
    }

    private static func words(query: FolderQuery, status: FolderFinderStatus, count: Int, machine: String, limit: Int) -> String? {
        switch (status, query) {
        case (.found, _):
            return count >= limit ? "The first \(limit) folders. Type more of the name to see others." : nil
        case (.nothingFound, .name(let words)):
            return "No folder named \u{201C}\(words)\u{201D} on \(machine)."
        case (.nothingFound, .path(let typed)):
            return "No folders inside \(FolderPath.key(typed))."
        case (.missingPath, .path(let typed)):
            return "\(FolderPath.key(typed)) is not a folder on \(machine)."
        case (.failed, _):
            return "\(machine) did not answer. Change the text to try again."
        default:
            return nil
        }
    }
}
