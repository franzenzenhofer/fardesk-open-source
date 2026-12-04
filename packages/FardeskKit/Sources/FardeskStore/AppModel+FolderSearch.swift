import FardeskModels
import Foundation

/// The folder finder of the New chat sheet (#214) asks the chosen computer.
extension AppModel {
    /// The computer lists the folders inside a folder (feature "folder-browse"). Without it the sheet keeps the recent
    /// folders and "Other..." for a typed path.
    public func browsesFolders(on machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.folderBrowse) == true
    }

    /// One search of the finder; nil when the computer did not answer. Never an alert: the finder says it under its field.
    public func searchFolders(_ query: String, limit: Int, on machineID: UUID) async -> FolderSearch? {
        await perform(on: machineID, action: "find a folder", origin: .background) { try await $0.searchFolders(query: query, limit: limit) }
    }
}
