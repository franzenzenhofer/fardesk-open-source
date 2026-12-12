import Foundation

/// Where the drafts are kept: one small index and one file per kept picture or file. Every call is a plain file
/// operation; `DraftWriter` makes them on its own queue, never on the main thread.
public protocol DraftFiles: Sendable {
    /// The saved index, or nil when there is none yet.
    func readIndex() throws -> Data?
    func writeIndex(_ data: Data) throws
    /// The bytes of one kept picture or file, or nil when the file is not there.
    func read(_ id: UUID) -> Data?
    func write(_ data: Data, for id: UUID) throws
    func remove(_ id: UUID) throws
    /// The ids of the files on disk now.
    func storedIDs() -> Set<UUID>
    /// Deletes the index and every file.
    func removeAll() throws
    /// Moves the index and every file into a folder of their own beside them, where nothing writes or cleans up (an index
    /// that could not be read, #321). Gone only with `removeAll`.
    func setAside() throws
}

/// The drafts in one folder of the app's own container (Application Support, next to the offline cache): `index.json`
/// and `files/<id>`. Each file is written like the app's other private caches, through `AtomicFile`: owner-only
/// (0600), replaced in one step, under the system's default data protection of the app's container. Never synced,
/// never shared: a draft stays on this device.
public struct DraftFolder: DraftFiles {
    public let directory: URL
    /// The start of the name of a folder inside `directory` that holds an index that could not be read, with its files.
    public static let setAsidePrefix = "unreadable-"

    public init(directory: URL) {
        self.directory = directory
    }

    private var indexFile: URL { directory.appending(path: "index.json") }
    private var filesFolder: URL { directory.appending(path: "files", directoryHint: .isDirectory) }
    private func file(_ id: UUID) -> URL { filesFolder.appending(path: id.uuidString) }

    public func readIndex() throws -> Data? {
        guard FileManager.default.fileExists(atPath: indexFile.path) else { return nil }
        return try Data(contentsOf: indexFile)
    }

    public func writeIndex(_ data: Data) throws {
        try AtomicFile.write(data, to: indexFile)
    }

    public func read(_ id: UUID) -> Data? {
        try? Data(contentsOf: file(id))
    }

    public func write(_ data: Data, for id: UUID) throws {
        try AtomicFile.write(data, to: file(id))
    }

    public func remove(_ id: UUID) throws {
        guard FileManager.default.fileExists(atPath: file(id).path) else { return }
        try FileManager.default.removeItem(at: file(id))
    }

    public func storedIDs() -> Set<UUID> {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: filesFolder.path)) ?? []
        return Set(names.compactMap(UUID.init(uuidString:)))
    }

    public func removeAll() throws {
        guard FileManager.default.fileExists(atPath: directory.path) else { return }
        try FileManager.default.removeItem(at: directory)
    }

    public func setAside() throws {
        let manager = FileManager.default
        let aside = directory.appending(path: "\(Self.setAsidePrefix)\(UUID().uuidString)", directoryHint: .isDirectory)
        try manager.createDirectory(at: aside, withIntermediateDirectories: true)
        if manager.fileExists(atPath: indexFile.path) { try manager.moveItem(at: indexFile, to: aside.appending(path: "index.json")) }
        if manager.fileExists(atPath: filesFolder.path) { try manager.moveItem(at: filesFolder, to: aside.appending(path: "files")) }
    }
}
