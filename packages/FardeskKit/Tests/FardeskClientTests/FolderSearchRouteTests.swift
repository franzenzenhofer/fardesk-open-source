@testable import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskTestDaemon
import Foundation
import Testing

/// The folder finder's call against the real daemon (#214): a path lists the folders inside, a folder that is not
/// there lists nothing, a name finds nothing outside the scan roots.
@Suite(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
struct FolderSearchRouteTests {
    private func names(_ search: FolderSearch) -> [String] { search.folders.map { URL(fileURLWithPath: $0.path).lastPathComponent } }

    @Test func aPathListsTheFoldersInsideAndAMissingFolderNothing() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            let machine = try await api.machine()
            #expect(machine.supports(.folderBrowse))
            let root = daemon.root.path
            let inside = try await api.searchFolders(query: root + "/", limit: 30)
            let started = try await api.searchFolders(query: root + "/cla", limit: nil)
            let gone = try await api.searchFolders(query: root + "/gone/", limit: 5)
            let named = try await api.searchFolders(query: "no-folder-has-this-name-\(UUID().uuidString)", limit: 5)
            #expect(names(inside).contains("claude"))
            #expect(names(started) == ["claude"])
            #expect(gone.folders.isEmpty && named.folders.isEmpty)
        }
    }
}
