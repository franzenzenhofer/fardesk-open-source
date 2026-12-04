import FardeskModels
import Foundation
import Testing

/// Feature "folder-browse" (#214): the start folders say their group; an older daemon sends none.
struct FolderBrowseContractTests {
    private func fixture(_ name: String) throws -> RecentFolders {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "RecentFolders/\(name).json"))
        return try FardeskJSON.makeDecoder().decode(RecentFolders.self, from: data)
    }

    @Test func aNewDaemonsFoldersSayTheirGroup() throws {
        #expect(try fixture("grouped").folders.map(\.group) == [.used, .place, .place])
    }

    @Test func anOlderDaemonsFoldersHaveNoGroup() throws {
        #expect(try fixture("two").folders.map(\.group) == [nil, nil])
    }

    @Test func anUnknownGroupStaysUnknownAndTheFeatureHasItsName() throws {
        #expect(try JSONDecoder().decode(FolderGroup.self, from: Data(#""favourite""#.utf8)) == .unknown)
        #expect(MachineFeature(rawValue: "folder-browse") == .folderBrowse)
    }
}
