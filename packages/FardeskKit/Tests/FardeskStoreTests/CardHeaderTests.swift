import FardeskStore
import Testing

/// Every card that waits for the owner starts with the same kind of header line (round 9, row 2).
struct CardHeaderTests {
    @Test func theAttentionCardsNameTheirState() {
        #expect(CardHeader.attention(.needsYou).title == "Needs you")
        #expect(CardHeader.attention(.atComputer(dialog: "x")).title == "Needs you at the computer")
        #expect(CardHeader.attention(.stalled(minutes: 5)).title == "No progress for 5 min")
        #expect(CardHeader.attention(.loadingRequest("Loading the approval...")).title == "Loading the approval...")
    }

    @Test func theRequestCardsShareOneHeaderShape() {
        #expect(CardHeader.question.title == "Claude asks" && CardHeader.question.subtitle == nil)
        #expect(CardHeader.terminal.title == CardWords.waitingAtComputer)
        #expect(CardHeader.question.tone == .needsYou && CardHeader.failure("It failed.").tone == .broken)
        #expect(CardHeader.dialog("Resume this conversation?").title == "Resume this conversation?")
    }
}
