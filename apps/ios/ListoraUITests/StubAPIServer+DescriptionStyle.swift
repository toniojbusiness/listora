import Foundation

/// The description style (Settings): Listora's default until a save sends the seller's own, and
/// the layouts Listora offers. The layouts' words are invented.
extension StubAPIServer {
    static let defaultDepopStyle = "Write a title line with the size and one emoji, then the details."
    static let detailsListDepopStyle = "Write a title line, two plain sentences, a details list, three hashtags."

    func respondToDescriptionStyle(method: String, path: String, body: String) -> Data? {
        guard path == "/v1/account/description-style" else { return nil }
        switch method {
        case "GET":
            return Self.http(status: "200 OK", body: descriptionStyle())
        case "PUT":
            // Saved as sent, like the server: a style the body leaves out, or the default's own
            // words, goes back to the default.
            let sent = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: String] ?? [:]
            depopStyle = sent["depop"] == Self.defaultDepopStyle ? nil : sent["depop"]
            return Self.http(status: "200 OK", body: descriptionStyle())
        default:
            return nil
        }
    }

    private func descriptionStyle() -> String {
        let object: [String: Any] = [
            "depop": depopStyle ?? Self.defaultDepopStyle,
            "depopIsDefault": depopStyle == nil,
            "layouts": [
                [
                    "id": "default",
                    "name": "Listora's default",
                    "summary": "A title line with an emoji, an upbeat paragraph, and 4 or 5 hashtags.",
                    "depop": Self.defaultDepopStyle,
                ],
                [
                    "id": "details_list",
                    "name": "Details list",
                    "summary": "A title line, 2 or 3 plain sentences, a details list, and 3 hashtags.",
                    "depop": Self.detailsListDepopStyle,
                ],
            ],
        ]
        let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        return data.flatMap { String(bytes: $0, encoding: .utf8) } ?? "{}"
    }
}
