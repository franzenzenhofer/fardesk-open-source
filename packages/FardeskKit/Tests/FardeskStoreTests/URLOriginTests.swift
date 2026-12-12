@testable import FardeskStore
import Foundation
import Testing

/// SSR-16: the hub's address and a pairing link for it name one daemon even when the host is written in another case
/// or the default port is spelled out.
struct URLOriginTests {
    private func url(_ text: String) -> URL { URL(string: text)! }

    @Test func theHostIsComparedWithoutCase() {
        #expect(url("http://Studio:4780").sameOrigin(as: url("http://studio:4780")))
    }

    @Test func aMissingPortIsTheDefaultPortOfTheScheme() {
        #expect(url("http://studio").sameOrigin(as: url("http://studio:80")))
        #expect(url("https://studio:443").sameOrigin(as: url("https://studio")))
    }

    @Test func anotherSchemeHostOrPortIsAnotherOrigin() {
        #expect(!url("http://studio:4780").sameOrigin(as: url("http://studio:4781")))
        #expect(!url("http://studio").sameOrigin(as: url("https://studio")))
        #expect(!url("http://studio:80").sameOrigin(as: url("http://laptop:80")))
        #expect(!url("http://studio:443").sameOrigin(as: url("https://studio:443")))
    }
}
