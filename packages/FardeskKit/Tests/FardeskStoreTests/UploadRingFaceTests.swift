import Foundation
@testable import FardeskStore
import Testing

/// The upload ring's one arc (chat feel spec 5.2): it turns while the total is unknown, runs on to the top once it is
/// known, and its length moves from what it shows to the share sent, never jumping.
struct UploadRingFaceTests {
    private func near(_ value: Double, _ expected: Double) -> Bool { abs(value - expected) < 1e-9 }

    @Test func anUnknownTotalTurnsAShortArcOneTurnASecond() {
        let face = UploadRingFace(fraction: nil, at: 100)
        #expect(face.fill == UploadRingFace.turningArc)
        #expect(UploadRingFace.turnSeconds == MotionPreset.turnSeconds)
        #expect(near(face.angle(at: 100), 0))
        #expect(near(face.angle(at: 100.25), 90))
        #expect(near(face.angle(at: 101.5), 540))
        #expect(face.turns(at: 1000))
        #expect(face.stopsAt == nil)
    }

    @Test func aKnownTotalFromTheStartRestsOnTheTop() {
        let face = UploadRingFace(fraction: 0.3, at: 100)
        #expect(face.fill == 0.3)
        #expect(near(face.angle(at: 105), 0))
        #expect(!face.turns(at: 100))
        #expect(face.stopsAt == 100)
    }

    /// (seconds after the start when the total became known, the top it stops on, when it gets there).
    @Test(arguments: [(0.25, 360.0, 101.0), (0.9, 360.0, 101.0), (1.0, 360.0, 101.0), (1.1, 720.0, 102.0), (0.0, 0.0, 100.0)])
    func onceTheTotalIsKnownTheArcRunsOnToTheTopAndStops(knownAfter: TimeInterval, top: Double, arrives: TimeInterval) throws {
        var face = UploadRingFace(fraction: nil, at: 100)
        let before = face.angle(at: 100 + knownAfter)
        face.update(fraction: 0.05, at: 100 + knownAfter)
        #expect(near(face.angle(at: 100 + knownAfter), before), "no jump at the switch")
        #expect(face.fill == 0.05, "the length moves from the turning arc to the share sent")
        #expect(face.stopsAt.map { near($0, arrives) } == true)
        #expect(near(face.angle(at: arrives + 5), top), "it stays on the top")
        #expect(!face.turns(at: arrives))
        // It never turns back: the angle only grows on the way to the top.
        var previous = before
        for frame in 1...60 {
            let now = 100 + knownAfter + Double(frame) / 60
            let angle = face.angle(at: now)
            #expect(angle >= previous && angle <= top, "frame \(frame)")
            previous = angle
        }
    }

    @Test func quickUpdatesOnlyMoveTheTargetAndKeepTheTop() {
        var face = UploadRingFace(fraction: nil, at: 0)
        face.update(fraction: 0.1, at: 0.5)
        let stop = face.stopsAt
        // (share counted, the length the arc moves to): clamped to the ring, the top unchanged.
        for (fraction, fill) in [(0.12, 0.12), (0.13, 0.13), (0.5, 0.5), (1.4, 1.0), (-0.2, 0.0)] {
            face.update(fraction: fraction, at: 0.6)
            #expect(face.fill == fill)
            #expect(face.stopsAt == stop)
        }
    }

    @Test func aTotalThatIsUnknownAgainTurnsOnFromWhereTheArcStands() {
        var face = UploadRingFace(fraction: nil, at: 0)
        face.update(fraction: 0.2, at: 0.5)
        #expect(near(face.angle(at: 3), 360))
        face.update(fraction: nil, at: 3)
        #expect(face.fill == UploadRingFace.turningArc)
        #expect(near(face.angle(at: 3), 360), "no jump")
        #expect(near(face.angle(at: 3.25), 450))
        #expect(face.turns(at: 3.25) && face.stopsAt == nil)
    }
}
