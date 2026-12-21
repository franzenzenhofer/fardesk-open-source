import FardeskModels
import Foundation

/// The repair of the phone's own search index (#557): rebuild it and check it again. The index lives on this device,
/// so no helper on a computer can reach it: a rebuild that does not work ends the repair with what it found.
extension AppModel {
    func searchSteps() -> RepairSteps? {
        guard let repairer = searchRepairer else { return nil }
        return RepairSteps(
            verify: { [repairer] _ in repairer.check() },
            direct: { [repairer] _ in
                await repairer.rebuild() ? .acted("Rebuilt the search index.", successor: nil) : .failed("rebuilding the search index did not work")
            },
            instruction: nil,
            helperPlace: nil,
            helperName: "Fix it: search"
        )
    }
}
