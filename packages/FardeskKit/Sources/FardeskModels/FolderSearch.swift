import Foundation

/// Contract name `FolderSearch`: folders matching a name query, recently used ones marked. Feature `folder-browse`: a
/// query that starts with "/" or "~" lists the folders inside its last complete part instead.
public struct FolderSearch: Codable, Sendable, Hashable {
    public struct Folder: Codable, Sendable, Hashable {
        public let path: String
        public let recent: Bool

        public init(path: String, recent: Bool) {
            self.path = path
            self.recent = recent
        }
    }

    public let folders: [Folder]

    public init(folders: [Folder]) {
        self.folders = folders
    }
}
