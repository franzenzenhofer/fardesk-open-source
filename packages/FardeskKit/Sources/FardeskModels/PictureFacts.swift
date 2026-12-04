import Foundation

/// A picture a user message names, as its machine measured it when it was stored (feature "picture-preview"): the size
/// in pixels, upright, and `blur`, a ThumbHash in standard base64 that decodes to a small blurred preview.
public struct PictureFacts: Codable, Sendable, Hashable {
    public let path: String
    public let width: Int
    public let height: Int
    /// Absent when the machine could make no preview.
    public let blur: String?

    public init(path: String, width: Int, height: Int, blur: String?) {
        self.path = path
        self.width = width
        self.height = height
        self.blur = blur
    }

    /// Width divided by height.
    public var aspectRatio: Double { Double(width) / Double(height) }
}

extension PictureFacts {
    private enum CodingKeys: String, CodingKey {
        case path, width, height, blur
    }

    /// A size that is no size is no measurement: refused, so the list it is in is ignored as a whole.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        path = try c.decode(String.self, forKey: .path)
        width = try c.decode(Int.self, forKey: .width)
        height = try c.decode(Int.self, forKey: .height)
        blur = c.tolerant(String.self, forKey: .blur)
        guard width > 0, height > 0 else {
            throw DecodingError.dataCorruptedError(forKey: .width, in: c, debugDescription: "a picture has a size above zero")
        }
    }
}
