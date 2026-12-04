import FardeskStore
import Testing

/// Ticket 190: the app's button styles answer the finger at once. As a table: pressed or not, the opacity and the motion.
struct PressLookTests {
    @Test func aPressDimsAtOnceAndTheReleaseFades() {
        let table: [(isPressed: Bool, opacity: Double, motion: MotionPreset?)] = [
            (true, 0.7, nil),
            (false, 1, .fade),
        ]
        for row in table {
            #expect(PressLook.opacity(isPressed: row.isPressed) == row.opacity)
            #expect(PressLook.motion(isPressed: row.isPressed) == row.motion, "no animation in, a quick fade out")
        }
        #expect(MotionPreset.fade.response <= 0.2, "the way back is short")
    }
}
