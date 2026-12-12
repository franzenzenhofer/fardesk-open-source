import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The folder finder of the New chat sheet (#214): what the list shows for which text and which answer of the
/// computer, what a tap does to the path, and the states searching, found, nothing found and missing path.
struct FolderFinderListTests {
    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func used(_ path: String) -> RecentFolder { RecentFolder(path: path, lastUsedAt: Self.now, group: .used) }
    private func place(_ path: String) -> RecentFolder { RecentFolder(path: path, lastUsedAt: Self.now, group: .place) }
    private func folders(_ paths: String...) -> [FolderSearch.Folder] { paths.map { FolderSearch.Folder(path: $0, recent: false) } }

    private func list(
        _ text: String, answer: FolderAnswer? = nil, failed: Bool = false, known: [String: String] = [:], start: [RecentFolder] = []
    ) -> FolderFinderList {
        FolderFinderList(text: text, start: start, answer: answer, failed: failed, known: known, machine: "Studio", limit: 3)
    }

    @Test func aTextIsANameOrAPath() {
        #expect(FolderQuery("") == .start)
        #expect(FolderQuery("   ") == .start)
        #expect(FolderQuery(" recipe ") == .name("recipe"))
        #expect(FolderQuery("~/code/") == .path("~/code/"))
        #expect(FolderQuery("/srv") == .path("/srv"))
        #expect(FolderQuery("~") == .path("~"))
    }

    @Test func pathsAreWrittenWithTheHomeFolderAsATilde() {
        #expect(FolderPath.shownFolder(of: "~/code/") == "~/code")
        #expect(FolderPath.shownFolder(of: "~") == "~")
        #expect(FolderPath.shownFolder(of: "/") == "/")
        #expect(FolderPath.shownFolder(of: "~/code/ap") == nil, "the start of a name is no folder yet")
        #expect(FolderPath.walkingDown(into: "/Users/dev/code/app") == "~/code/app/")
        #expect(FolderPath.walkingDown(into: "/home/dev") == "~/")
        #expect(FolderPath.walkingDown(into: "/") == "/")
        #expect(FolderPath.walkingDown(into: "/srv/data") == "/srv/data/")
        #expect(FolderPath.same("/Users/dev/code/app", "~/code/app/"))
        #expect(!FolderPath.same("/Users/dev/code/app", "~/code/apps"))
        #expect(FolderPath.name("/Users/dev") == "Home")
        #expect(FolderPath.name("/Users/dev/code/") == "code")
        #expect(FolderPath.name("/") == "/")
    }

    /// SSR-13: /Users/Shared is the Mac's folder for all users, nobody's home: walking into it must not jump to "~".
    @Test func theSharedFolderOfAMacIsNoHomeFolder() {
        #expect(FolderLabel.shortened("/Users/Shared/data") == "/Users/Shared/data")
        #expect(FolderPath.walkingDown(into: "/Users/Shared") == "/Users/Shared/")
        #expect(!FolderPath.same("/Users/Shared/data", "~/data"))
        #expect(FolderPath.name("/Users/Shared") == "Shared")
    }

    @Test func theStartListShowsMostUsedThenThePlacesNeverCutOffByTheUsedOnes() {
        let start = ["/Users/dev/code/a", "/Users/dev/code/b", "/Users/dev/code/c", "/Users/dev/code/d"].map(used)
            + [place("/Users/dev"), place("/Users/dev/code")] + [used("/Users/dev/code/e")]
        let shown = list("", start: start)
        #expect(shown.status == .start && shown.pick == nil && shown.words == nil)
        #expect(shown.groups.map(\.title) == ["Most used", "Places"])
        #expect(shown.groups[0].rows.map(\.name) == ["a", "b", "c", "d"], "at most four used folders")
        #expect(shown.groups[1].rows.map(\.name) == ["Home", "code"], "the places with plain names")
        #expect(shown.groups[1].rows.map(\.detail) == ["~", "~/code"])
        #expect(shown.groups[0].rows.allSatisfy(\.used) && !shown.groups[1].rows.contains(where: \.used))
    }

    @Test func aStartListWithoutGroupsIsOneListOfTheFirstEight() {
        let start = (1...10).map { RecentFolder(path: "/srv/\($0)", lastUsedAt: Self.now, group: nil) }
        let shown = list("", start: start)
        #expect(shown.groups.count == 1 && shown.groups[0].title == nil)
        #expect(shown.groups[0].rows.count == FolderFinderList.startLimit)
        #expect(list("", start: []).groups.isEmpty)
        #expect(list("", start: [place("/Users/dev")]).groups.map(\.title) == ["Places"], "no empty Most used")
    }

    @Test func aNameIsSearchingUntilItsAnswerIsThereAndTheLastListStaysMeanwhile() {
        let waiting = list("rec")
        #expect(waiting.status == .searching && waiting.groups.isEmpty && waiting.words == nil)
        let older = FolderAnswer(text: "re", folders: folders("/Users/dev/code/recipe-box", "/Users/dev/code/rest"))
        let stays = list("rec", answer: older)
        #expect(stays.status == .searching, "the answer is for older words: no \"nothing found\" yet")
        #expect(stays.groups.first?.rows.map(\.name) == ["recipe-box", "rest"], "the last list stays on screen")
        let found = list("rec", answer: FolderAnswer(text: "rec", folders: folders("/Users/dev/code/recipe-box")))
        #expect(found.status == .found && found.words == nil)
        #expect(found.pick == nil, "a name picks nothing: a tap walks down first")
    }

    @Test func nothingFoundIsSaidOnlyForTheCurrentAnswer() {
        let none = list("zebra", answer: FolderAnswer(text: "zebra", folders: []))
        #expect(none.status == .nothingFound)
        #expect(none.words == "No folder named \u{201C}zebra\u{201D} on Studio.")
        let full = list("re", answer: FolderAnswer(text: "re", folders: folders("/a/re1", "/a/re2", "/a/re3")))
        #expect(full.words == "The first 3 folders. Type more of the name to see others.")
    }

    @Test func aPathShowsTheFoldersInsideAndUsePicksTheFolderItShows() {
        let answer = FolderAnswer(text: "~/code/", folders: folders("/Users/dev/code/app", "/Users/dev/code/web"))
        let shown = list("~/code/", answer: answer)
        #expect(shown.status == .found)
        #expect(shown.groups.first?.rows.map(\.detail) == ["~/code/app", "~/code/web"])
        #expect(shown.pick == FolderPick(path: "/Users/dev/code", label: "~/code", unconfirmed: false), "the full path from the answer")
        let tapped = list("~/code/app/", known: ["~/code/app": "/Users/dev/code/app"])
        #expect(tapped.status == .searching)
        #expect(tapped.pick?.path == "/Users/dev/code/app", "a folder reached by a tap can be used at once")
        #expect(list("~/x/").pick?.path == "~/x", "typed and not answered yet: the typed path")
    }

    @Test func aTypedFullNamePicksThatFolderAndAStartOfANamePicksNothing() {
        let answer = FolderAnswer(text: "~/code/app", folders: folders("/Users/dev/code/app", "/Users/dev/code/apple"))
        #expect(list("~/code/app", answer: answer).pick?.path == "/Users/dev/code/app")
        let partial = FolderAnswer(text: "~/code/ap", folders: folders("/Users/dev/code/app"))
        #expect(list("~/code/ap", answer: partial).pick == nil)
        #expect(list("~/code/ap", answer: partial).status == .found)
    }

    @Test func aPathThatIsNotThereSaysSoInWords() {
        let typed = list("~/code/nope", answer: FolderAnswer(text: "~/code/nope", folders: []))
        #expect(typed.status == .missingPath)
        #expect(typed.words == "~/code/nope is not a folder on Studio.")
        #expect(typed.pick == FolderPick(path: "~/code/nope", label: "~/code/nope", unconfirmed: true), "the computer has the last word")
        let shown = list("~/gone/", answer: FolderAnswer(text: "~/gone/", folders: [], exists: false))
        #expect(shown.status == .missingPath && shown.words == "~/gone is not a folder on Studio.")
        #expect(shown.pick?.unconfirmed == true)
    }

    @Test func anEmptyFolderThatIsThereHasNoFoldersInside() {
        let empty = list("~/code/app/", answer: FolderAnswer(text: "~/code/app/", folders: [], exists: true))
        #expect(empty.status == .nothingFound && empty.words == "No folders inside ~/code/app.")
        #expect(empty.pick?.unconfirmed == false)
        let tapped = list("~/code/app/", answer: FolderAnswer(text: "~/code/app/", folders: []), known: ["~/code/app": "/Users/dev/code/app"])
        #expect(tapped.status == .nothingFound && tapped.pick?.path == "/Users/dev/code/app")
    }

    @Test func aComputerThatDidNotAnswerSaysSo() {
        let failed = list("rec", answer: FolderAnswer(text: "re", folders: folders("/a/recipe")), failed: true)
        #expect(failed.status == .failed && failed.words == "Studio did not answer. Change the text to try again.")
        #expect(failed.groups.first?.rows.count == 1, "the last list stays")
    }

    @Test func onlyAShownFolderThatListsNothingAndWasNotTappedIsCheckedByItsParent() {
        #expect(FolderAnswer.check(for: "~/code/x/", folders: [], known: []) == "~/code/x")
        #expect(FolderAnswer.check(for: "~/code/x/", folders: folders("/a/b"), known: []) == nil, "it listed something: it is there")
        #expect(FolderAnswer.check(for: "~/code/x/", folders: [], known: ["~/code/x"]) == nil, "reached by a tap")
        #expect(FolderAnswer.check(for: "~/code/x", folders: [], known: []) == nil, "a name being typed")
        #expect(FolderAnswer.check(for: "~", folders: [], known: []) == nil)
        #expect(FolderAnswer.check(for: "/", folders: [], known: []) == nil)
        #expect(FolderAnswer.check(for: "recipe", folders: [], known: []) == nil)
    }
}
