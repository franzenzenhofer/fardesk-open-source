import FardeskClient
import FardeskDemo
import FardeskModels
import Foundation
import Testing

/// The demo's computers have folders to find (#214): the Studio and the Laptop answer like a daemon with
/// "folder-browse", the Build server like an older one.
struct DemoFoldersTests {
    private func service(_ name: String) throws -> any FardeskService {
        let world = try DemoWorld(replyDelay: .milliseconds(20))
        return try world.service(for: try #require(world.machines.first { $0.name == name }).id)
    }

    private func paths(_ search: FolderSearch) -> [String] { search.folders.map(\.path) }

    @Test func theStudioAnnouncesFolderBrowseAndSendsItsPlacesAsTheirOwnGroup() async throws {
        let studio = try service("Studio")
        #expect(try await studio.machine().supports(.folderBrowse))
        let start = try await studio.recentFolders().folders
        #expect(start.prefix(3).allSatisfy { $0.group == .used })
        #expect(start.filter { $0.group == .place }.map(\.path) == ["/Users/dev", "/Users/dev/code"])
    }

    @Test func aNameSearchesTheTreeUsedFoldersFirst() async throws {
        let studio = try service("Studio")
        let found = try await studio.searchFolders(query: "er", limit: nil)
        #expect(paths(found).first == "/Users/dev/code/invoice-parser", "a used folder first")
        #expect(found.folders.first?.recent == true)
        #expect(try await paths(studio.searchFolders(query: "recipe zebra", limit: nil)).isEmpty, "every word in the name")
        #expect(try await paths(studio.searchFolders(query: "WEB", limit: 1)) == ["/Users/dev/code/recipe-box/web"])
    }

    @Test func aPathListsTheFoldersInsideItsLastCompletePart() async throws {
        let studio = try service("Studio")
        #expect(try await paths(studio.searchFolders(query: "~", limit: nil)) == ["/Users/dev/code", "/Users/dev/notes", "/Users/dev/sandbox"])
        #expect(try await paths(studio.searchFolders(query: "~/code/RE", limit: nil)) == ["/Users/dev/code/recipe-box"])
        #expect(try await paths(studio.searchFolders(query: "/", limit: nil)) == ["/Users"])
        #expect(try await paths(studio.searchFolders(query: "~/code/recipe-box/web/components/", limit: nil)).isEmpty)
        #expect(try await paths(studio.searchFolders(query: "~elsewhere", limit: nil)).isEmpty, "no folder of this user")
    }

    @Test func theBuildServerIsAnOlderDaemon() async throws {
        let server = try service("Build server")
        #expect(try await server.machine().supports(.folderBrowse) == false)
        #expect(try await server.recentFolders().folders.allSatisfy { $0.group == nil })
        #expect(try await paths(server.searchFolders(query: "~/code/", limit: nil)).isEmpty)
    }
}
