import FardeskClient
import FardeskModels
import FardeskStore
import Foundation

/// What a command that asks several machines got back: the answers in machine order and the machines that failed, each
/// already reported on stderr when it failed.
struct FanOut<Value: Sendable>: Sendable {
    var answers: [(endpoint: MachineEndpoint, value: Value)] = []
    var problems: [MachineProblem] = []

    /// The one end of every such command (#346): what the machines that answered said is printed, then a failed
    /// machine ends the command with status 1, so a script can tell. When none answered nothing is printed: an empty
    /// list ("No errors reported") would read like the truth.
    func finish(print: () throws -> Void) throws {
        if !answers.isEmpty || problems.isEmpty { try print() }
        guard problems.isEmpty else { throw CLIError.failed("Not every machine could be reached") }
    }
}

extension Workspace {
    /// Asks each machine in turn; a machine that fails is reported on stderr and the next one is asked.
    func ask<Value: Sendable>(
        _ endpoints: [MachineEndpoint],
        quick: Bool = false,
        _ operation: (FardeskAPI) async throws -> Value
    ) async -> FanOut<Value> {
        var result = FanOut<Value>()
        for endpoint in endpoints {
            do {
                result.answers.append((endpoint, try await call(endpoint, quick: quick, operation)))
            } catch {
                let problem = MachineProblem(machine: endpoint.name, error: error)
                report(problem)
                result.problems.append(problem)
            }
        }
        return result
    }
}
