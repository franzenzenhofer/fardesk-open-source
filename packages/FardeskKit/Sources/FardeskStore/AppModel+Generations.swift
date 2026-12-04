import FardeskModels
import Foundation

/// An HTTP answer is a picture of the moment the machine made it. The live stream may have said something newer while
/// the call was on its way, and applying the older picture afterwards would put the old state back (an answered request
/// card that comes back, a session row that jumps to its old status). Each chat and each machine therefore counts the
/// stream updates it receives; a read remembers the count when it starts and is applied as "older" if the count moved.
extension AppModel {
    func feedGeneration(_ ref: SessionRef) -> Int {
        feedGenerations[ref, default: 0]
    }

    func machineGeneration(_ machineID: UUID) -> Int {
        machineGenerations[machineID, default: 0]
    }

    /// Called for every event the live stream delivers, before it is applied. A ping changes nothing a read could undo.
    func noteStreamEvent(_ event: StreamEvent, from machineID: UUID) {
        switch event {
        case .activity(let sessionID, _):
            feedGenerations[SessionRef(machineID: machineID, sessionID: sessionID), default: 0] += 1
        case .hello, .session:
            machineGenerations[machineID, default: 0] += 1
        case .ping, .unknown:
            break
        }
    }
}
