import Foundation
import Testing
@testable import FardeskStore

/// The presets hold the numbers of the chat feel spec (5.1 and 8).
struct MotionPresetTests {
    @Test func stateChangesAreCriticallyDampedAndQuick() {
        #expect(MotionPreset.state.dampingRatio == 1.0)
        #expect((0.25...0.35).contains(MotionPreset.state.response))
    }

    @Test func confirmationsBounceALittle() {
        #expect((0.8...0.9).contains(MotionPreset.confirm.dampingRatio))
        #expect((0.2...0.4).contains(MotionPreset.confirm.response))
    }

    @Test func playfulSwapsAndPopsUseTheSpecNumbers() {
        #expect(MotionPreset.playful.dampingRatio == 0.645)
        #expect(MotionPreset.playful.response == 0.25)
        #expect(MotionPreset.pop.dampingRatio == 0.06)
        #expect(MotionPreset.pop.response == 0.2)
    }

    @Test func aFadeTakesAFifthOfASecondWithoutBounce() {
        #expect(MotionPreset.fade.response == 0.2)
        #expect(MotionPreset.fade.dampingRatio == 1.0)
    }

    @Test func aProgressValueMovesInAFifthOfASecondFromWhereItIs() {
        #expect(MotionPreset.progress.response == 0.2)
        #expect(MotionPreset.progress.dampingRatio == 1.0)
    }

    @Test func everyPresetIsASpringThatSettles() {
        for preset in MotionPreset.allCases {
            #expect(preset.response > 0 && preset.response <= 0.35, "\(preset.rawValue) is quick")
            #expect(preset.dampingRatio > 0 && preset.dampingRatio <= 1, "\(preset.rawValue) never overdamps")
        }
        #expect(Set(MotionPreset.allCases.map(\.rawValue)) == ["state", "confirm", "playful", "pop", "fade", "progress"])
    }

    @Test func stiffnessAndDampingFollowTheSpringModel() {
        let state = MotionPreset.state
        #expect(abs(state.stiffness - pow(2 * Double.pi / 0.3, 2)) < 1e-9)
        #expect(abs(state.damping - 4 * Double.pi / 0.3) < 1e-9)
        // Critically damped at mass 1 means damping = 2 * sqrt(stiffness).
        #expect(abs(state.damping - 2 * state.stiffness.squareRoot()) < 1e-9)
        let pop = MotionPreset.pop
        #expect(abs(pop.damping - 4 * Double.pi * 0.06 / 0.2) < 1e-9)
    }
}
