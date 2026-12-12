import FardeskStore
import Foundation

extension CLIHarness {
    /// A machine that never answers: nothing listens on port 9, so every call is refused (a transport error).
    static let deadMachine = MachineEndpoint(name: "dead", url: URL(string: "http://127.0.0.1:9")!)

    /// Adds `deadMachine` with a token to the harness's list.
    func addDeadMachine() throws {
        let file = MachineListFile(url: machinesURL)
        var list = (try? file.load()) ?? MachineList()
        list.add(Self.deadMachine)
        try file.save(list)
        try TokenStore.file(url: tokensURL).save("x", Self.deadMachine.id)
    }
}
