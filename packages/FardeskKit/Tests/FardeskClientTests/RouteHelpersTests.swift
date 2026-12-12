@testable import FardeskClient
import Foundation
import Testing

/// #384: the route layer spells the session prefix and the optional query items once.
struct RouteHelpersTests {
    @Test func aSessionRouteStartsWithItsSessionPath() {
        #expect(FardeskAPI.sessionPath("s1") == ["v1", "sessions", "s1"])
        #expect(FardeskAPI.sessionPath("s1", "activity", "a1", "detail") == ["v1", "sessions", "s1", "activity", "a1", "detail"])
    }

    @Test func aQueryListLeavesOutThePairsWithoutAValueAndKeepsTheOrder() {
        let items = URLQueryItem.list([("before", nil), ("limit", "20"), ("kind", "event"), ("since", nil)])
        #expect(items == [URLQueryItem(name: "limit", value: "20"), URLQueryItem(name: "kind", value: "event")])
        #expect(URLQueryItem.list([("q", nil)]).isEmpty)
    }
}
