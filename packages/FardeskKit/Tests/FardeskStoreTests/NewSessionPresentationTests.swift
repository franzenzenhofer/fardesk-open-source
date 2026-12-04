import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

struct NewSessionPresentationTests {
    @Test func theTerminalFlagIsSentOnlyWhenTickedAndLeftOutOtherwise() throws {
        var draft = NewSessionDraft()
        draft.folder = "/work/app"
        #expect(draft.request(homeChoices: [], inTerminal: true).terminal == true)
        let plain = draft.request(homeChoices: [])
        #expect(plain.terminal == nil)
        let json = String(decoding: try JSONEncoder().encode(plain), as: UTF8.self)
        #expect(!json.contains("terminal"), "an older daemon never sees the key")
    }

    @Test func theSelectedMachineIsKeptWhileReadyElseTheFirstReadyOne() {
        let first = UUID(), second = UUID(), gone = UUID()
        #expect(NewSessionPresentation.defaultMachine(current: second, online: [first, second]) == second)
        #expect(NewSessionPresentation.defaultMachine(current: gone, online: [first, second]) == first, "a machine that is no longer ready is dropped")
        #expect(NewSessionPresentation.defaultMachine(current: nil, online: []) == nil)
    }

    @Test func aStartFreshPresetSurvivesTheFoldersArriving() throws {
        let session = try Fixtures.session("working", overriding: ["cwd": "/work/app", "home": "private", "model": "opus"])
        var draft = NewSessionDraft.startingFresh(from: session, on: UUID())
        let preset = draft
        draft.adopt(firstFolder: "/Users/dev/first")
        #expect(draft == preset, "folder, model and home stay as the preset set them")
        #expect(draft.cwd == "/work/app" && draft.modelName == "opus" && draft.homeName == "private")
    }

    @Test func aFreshDraftGetsTheFirstFolderButKeepsAPickedOne() {
        var draft = NewSessionDraft()
        draft.adopt(firstFolder: "/Users/dev/first")
        #expect(draft.cwd == "/Users/dev/first")
        draft.pick(folder: "/Users/dev/second")
        draft.adopt(firstFolder: "/Users/dev/first")
        #expect(draft.cwd == "/Users/dev/second", "a fresh answer does not move the pick")
    }

    @Test func otherFolderOverridesTheRecentPick() {
        var draft = NewSessionDraft()
        draft.pick(folder: "/home/dev/dev/crawler")
        #expect(draft.cwd == "/home/dev/dev/crawler")
        draft.showsOtherFolder = true
        draft.customFolder = "/srv/x"
        #expect(draft.cwd == "/srv/x")
        draft.pick(folder: "/home/dev/dev/api")
        #expect(draft.cwd == "/home/dev/dev/api")
    }

    // #238: a folder is a path on one computer. The sheet shows and sends only the chosen computer's folders.

    @Test func switchingTheComputerBringsThatComputersFoldersAndDropsAPickOfTheOther() {
        let studio = UUID(), laptop = UUID()
        var draft = NewSessionDraft()
        draft.machineID = studio
        let studioList = draft.adopt(folders: ["/Users/dev/studio-app", "/Users/dev"], of: studio)
        #expect(studioList)
        draft.pick(folder: "/Users/dev/dev/studio-only")
        draft.machineID = laptop
        #expect(!draft.canCreate, "the Studio folder is never started on the Laptop")
        let laptopList = draft.adopt(folders: ["/home/dev/laptop-app"], of: laptop)
        #expect(laptopList)
        #expect(draft.cwd == "/home/dev/laptop-app")
        #expect(draft.folderMachineID == laptop && draft.canCreate)
    }

    @Test func anAnswerOfTheComputerChosenBeforeArrivesTooLateToCount() {
        let studio = UUID(), laptop = UUID()
        var draft = NewSessionDraft()
        draft.machineID = studio
        draft.machineID = laptop
        let emptyLaptopList = draft.adopt(folders: [], of: laptop)
        #expect(emptyLaptopList, "the Laptop has no answer yet")
        let lateStudioList = draft.adopt(folders: ["/Users/dev/studio-app"], of: studio)
        #expect(!lateStudioList, "the Studio answers after the switch")
        #expect(draft.cwd.isEmpty && !draft.canCreate)
        let laptopList = draft.adopt(folders: ["/home/dev/laptop-app"], of: laptop)
        #expect(laptopList)
        #expect(draft.cwd == "/home/dev/laptop-app")
    }

    @Test func aTypedPathIsNotCarriedToAnotherComputer() {
        let studio = UUID(), laptop = UUID()
        var draft = NewSessionDraft()
        draft.machineID = studio
        draft.adopt(folders: ["/Users/dev/studio-app"], of: studio)
        draft.showsOtherFolder = true
        draft.customFolder = "~/code/app"
        draft.machineID = laptop
        draft.adopt(folders: ["/home/dev/laptop-app"], of: laptop)
        #expect(!draft.showsOtherFolder && draft.customFolder.isEmpty)
        #expect(draft.cwd == "/home/dev/laptop-app")
    }

    @Test func aStartFreshPresetStaysOnItsComputerAndIsDroppedWhenTheSheetFallsBackToAnother() throws {
        let studio = UUID(), laptop = UUID()
        let session = try Fixtures.session("working", overriding: ["cwd": "/work/app"])
        var kept = NewSessionDraft.startingFresh(from: session, on: studio)
        let studioList = kept.adopt(folders: ["/Users/dev/first"], of: studio)
        #expect(studioList)
        #expect(kept.cwd == "/work/app" && kept.canCreate)
        var fallen = NewSessionDraft.startingFresh(from: session, on: studio)
        fallen.machineID = laptop
        #expect(!fallen.canCreate, "the Studio chat's folder is not offered for the Laptop")
        fallen.adopt(folders: ["/home/dev/laptop-app"], of: laptop)
        #expect(fallen.cwd == "/home/dev/laptop-app" && !fallen.showsOtherFolder)
    }

    @Test func createNeedsAMachineAndAFolderAndNothingToWrite() {
        var draft = NewSessionDraft()
        #expect(!draft.canCreate)
        draft.machineID = UUID()
        #expect(!draft.canCreate, "no folder yet")
        draft.pick(folder: "/a")
        #expect(draft.canCreate)
    }
}
