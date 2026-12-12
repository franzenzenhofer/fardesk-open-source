import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// R15 (#427): a failed read of the older chats is never shown as "No older chats".
@MainActor
struct OlderChatsLoadTests {
    private func failedRead(_ load: inout OlderChatsLoad) {
        load.begin()
        load.finish(read: false, cancelled: false)
    }

    private func goodRead(_ load: inout OlderChatsLoad) {
        load.begin()
        load.finish(read: true, cancelled: false)
    }

    @Test func noCacheAndTheMachineOfflineIsAFailureWithRecoveryNeverAnEmptyList() {
        var load = OlderChatsLoad()
        #expect(load.status(isEmpty: true, cachedRows: false, searching: false) == .reading)
        failedRead(&load)
        #expect(load.status(isEmpty: true, cachedRows: false, searching: false) == .failed(rowsShown: false))
    }

    @Test func anEmptyCacheFromAnEarlierGoodReadThenAFailedRefreshIsAFailureNotNoOlderChats() {
        var load = OlderChatsLoad()
        goodRead(&load)
        #expect(load.status(isEmpty: true, cachedRows: false, searching: false) == .noOlderChats, "a successful read said so")
        failedRead(&load)
        #expect(load.status(isEmpty: true, cachedRows: false, searching: false) == .failed(rowsShown: false), "the refresh failed: nothing is confirmed")
        #expect(load.status(isEmpty: true, cachedRows: false, searching: true) == .failed(rowsShown: false), "also while the owner searches")
    }

    @Test func keptRowsStayUsableWithAnOutOfDateLineAndRetryWhenTheRefreshFails() {
        var load = OlderChatsLoad()
        #expect(load.status(isEmpty: false, cachedRows: true, searching: false) == .none, "rows from the cache show while the first read runs")
        failedRead(&load)
        #expect(load.status(isEmpty: false, cachedRows: true, searching: false) == .failed(rowsShown: true))
        #expect(OlderChatsLoad.failureLine(machine: "Studio", rowsShown: true) == "These older chats from Studio may be out of date.")
        #expect(OlderChatsLoad.failureLine(machine: "Studio", rowsShown: false) == "Could not read the older chats from Studio.")
    }

    @Test func aSuccessfulRetryRemovesTheWarningAndShowsTheRightEmptyStateOrRows() {
        var load = OlderChatsLoad()
        failedRead(&load)
        goodRead(&load)
        #expect(load.status(isEmpty: true, cachedRows: false, searching: false) == .noOlderChats)
        #expect(load.status(isEmpty: false, cachedRows: false, searching: false) == .none)
        #expect(load.status(isEmpty: true, cachedRows: false, searching: true) == .searching, "the search says its own no-match")
    }

    @Test func aCancelledReadIsNoErrorAndRestoresWhatTheScreenSaidBefore() {
        var fresh = OlderChatsLoad()
        fresh.begin()
        fresh.finish(read: false, cancelled: true)
        #expect(fresh.status(isEmpty: true, cachedRows: false, searching: false) == .reading, "no failure from a read nobody waits for")

        var refreshing = OlderChatsLoad()
        failedRead(&refreshing)
        refreshing.begin()
        #expect(refreshing.status(isEmpty: false, cachedRows: true, searching: false) == .none, "while the retry runs the line is gone")
        refreshing.finish(read: false, cancelled: true)
        #expect(refreshing.status(isEmpty: false, cachedRows: true, searching: false) == .failed(rowsShown: true), "the cancelled pull did not clear the warning")

        var good = OlderChatsLoad()
        goodRead(&good)
        good.begin()
        good.finish(read: false, cancelled: true)
        #expect(good.status(isEmpty: true, cachedRows: false, searching: false) == .noOlderChats, "a cancelled refresh keeps the earlier answer")
    }

    @Test func initialLoadAndPullToRefreshUseTheSameTransitions() {
        var load = OlderChatsLoad()
        goodRead(&load)
        failedRead(&load)
        goodRead(&load)
        #expect(load.status(isEmpty: false, cachedRows: false, searching: false) == .none)
    }

    @Test func aFailedReadOfARealUnreachableMachineKeepsWhatWasKept() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let kept = try #require(model.state.machines[0].sessions.first)
            model.rememberBrowsed([kept], on: endpoint.id)

            let answer = await model.allSessions(on: endpoint.id)

            #expect(answer == nil, "the machine does not answer")
            #expect(model.browsedSessions(on: endpoint.id)?.map(\.id) == [kept.id], "a failed read clears nothing")
            model.stop()
        }
    }
}
