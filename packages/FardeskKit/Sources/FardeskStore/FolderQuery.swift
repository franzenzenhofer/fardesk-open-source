import FardeskModels
import Foundation

/// What the text in "Find a folder" asks for (#214): nothing yet (the start list), a name to search for, or a path
/// ("/..." or "~...") whose folders are listed.
public enum FolderQuery: Equatable, Sendable {
    case start
    case name(String)
    case path(String)

    public init(_ text: String) {
        let typed = text.trimmingCharacters(in: .whitespaces)
        if typed.isEmpty {
            self = .start
        } else if typed.hasPrefix("/") || typed.hasPrefix("~") {
            self = .path(typed)
        } else {
            self = .name(typed)
        }
    }
}

/// Paths as the finder writes them: the home folder as "~", and a "/" at the end of a folder whose folders are listed.
public enum FolderPath {
    /// The folder a path text shows once its last part is complete: "~/code/" shows ~/code, "~" the home folder; nil
    /// while the start of a name is typed ("~/code/ap").
    public static func shownFolder(of text: String) -> String? {
        if text == "~" { return "~" }
        guard text.hasSuffix("/") else { return nil }
        return text == "/" ? "/" : String(text.dropLast())
    }

    /// The text that lists the folders inside `path`: a tap on a folder walks down into it.
    public static func walkingDown(into path: String) -> String {
        let short = key(path)
        return short == "/" ? "/" : short + "/"
    }

    /// One way to write a folder: shortened with the home folder as "~", no "/" at the end.
    public static func key(_ path: String) -> String {
        let short = FolderLabel.shortened(path)
        return short.count > 1 && short.hasSuffix("/") ? String(short.dropLast()) : short
    }

    public static func same(_ one: String, _ other: String) -> Bool { key(one) == key(other) }

    /// The plain name of a folder: its last part, "Home" for the home folder.
    public static func name(_ path: String) -> String {
        let short = key(path)
        if short == "~" { return "Home" }
        return short.split(separator: "/").last.map(String.init) ?? short
    }
}

/// The computer's answer to one text of the finder.
public struct FolderAnswer: Equatable, Sendable {
    /// At most this many folders come back for the question "is the shown folder there".
    public static let checkLimit = 30

    public let text: String
    public let folders: [FolderSearch.Folder]
    /// For a text that shows a folder and listed nothing inside it: whether that folder is there. nil when not asked.
    public let exists: Bool?

    public init(text: String, folders: [FolderSearch.Folder], exists: Bool? = nil) {
        self.text = text
        self.folders = folders
        self.exists = exists
    }

    /// The text to ask when a folder lists nothing inside: a folder that is not there lists nothing too, so its parent
    /// is asked for it by name. Not asked for the home folder, the root, or a folder reached by a tap (`known` keys).
    public static func check(for text: String, folders: [FolderSearch.Folder], known: Set<String>) -> String? {
        guard folders.isEmpty, case .path(let typed) = FolderQuery(text), let shown = FolderPath.shownFolder(of: typed) else { return nil }
        let key = FolderPath.key(shown)
        return key == "~" || key == "/" || known.contains(key) ? nil : shown
    }
}
