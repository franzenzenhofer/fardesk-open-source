import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Observation
import Testing

/// The update plan is kept, not worked out on every read: it changes only when a machine's version or connection does.
@MainActor
struct UpdatePlanCacheTests {
    private func twoMachines(_ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint, MachineEndpoint) {
        let studio = Fixtures.endpoint("Studio", host: "100.64.0.11")
        let box = Fixtures.endpoint("Box", host: "100.64.0.12")
        var list = MachineList()
        list.add(studio)
        list.add(box)
        try sandbox.machinesFile.save(list)
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        return (model, studio, box)
    }

    private func hello(version: String, sessions: [SessionSummary] = []) throws -> StreamEvent {
        .hello(machine: try Fixtures.machine(overriding: ["version": version]), sessions: sessions)
    }

    @Test func thePlanFollowsTheMachinesAndSessionEventsNeverRecomputeIt() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, studio, box) = try await twoMachines(sandbox)
            #expect(model.updatePlan.isEmpty)
            model.apply(try hello(version: "4.6.0"), from: studio.id)
            model.apply(try hello(version: "4.5.0", sessions: [try SessionTouch.session("a", "idle", at: 0)]), from: box.id)
            #expect(model.updatePlan.targets.map(\.name) == ["Box"] && model.updatePlan.source?.name == "Studio")
            #expect(model.updatePlan.headline == "1 machine can be updated to 4.6.0")

            let woken = ChangeCounter()
            withObservationTracking { _ = model.updatePlan } onChange: { woken.bump() }
            for step in 1...20 {
                let session = try SessionTouch.session("a", "working", at: Double(step) * 100)
                model.apply(.session(try SessionTouch.later(session, by: 1, overriding: ["summary": "step \(step)"])), from: box.id)
            }
            #expect(woken.value == 0, "sessions changing wake nobody who reads the plan")

            model.apply(try hello(version: "4.6.0"), from: box.id)
            #expect(woken.value == 1 && model.updatePlan.isEmpty, "a machine that caught up changes the plan")
            model.markOffline(studio.id)
            #expect(model.updatePlan.source?.name == "Box", "an offline machine is no source: the plan follows the connections")
        }
    }
}
