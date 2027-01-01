import Foundation

/// An item with a Poshmark listing the seller said is the same garment, and undoing that answer.
extension StubAPIServer {
    static let answeredListingID = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a"

    func respondToSameItem(method: String, path: String) -> Data? {
        switch (method, path) {
        case ("GET", "/v1/items/\(Self.itemId)"):
            return Self.http(status: "200 OK", body: Self.answeredItem(undone: sameItemUndone))
        case ("POST", "/v1/listings/\(Self.answeredListingID)/different-item"):
            sameItemUndone = true
            return Self.http(
                status: "200 OK",
                body: #"{"itemId":"7e6d5c4b-3a29-4817-8f6e-5d4c3b2a1908","listingId":"\#(Self.answeredListingID)"}"#,
            )
        default:
            return nil
        }
    }

    private static func answeredItem(undone: Bool) -> String {
        func listing(_ id: String, _ marketplace: String, _ name: String) -> String {
            """
            {"id":"\(id)","itemId":"\(itemId)","marketplace":"\(marketplace)","mode":"automation",\
            "status":"active","statusDisplay":{"tone":"success","label":"For sale (confirmed by \(name))"},\
            "availableActions":[{"action":"end","mode":"api"}],\
            "createdAt":"2026-10-24T12:00:00Z","updatedAt":"2026-10-24T12:00:00Z"}
            """
        }
        let depop = listing("4d3c2b1a-0f9e-4e7d-8c6b-5a4f3e2d1c0b", "depop", "Depop")
        let listings = undone ? [depop] : [depop, listing(answeredListingID, "poshmark", "Poshmark")]
        let answers = undone ? "" : """
        "sameItemAnswers":[{"listingId":"\(answeredListingID)","marketplace":"poshmark",\
        "words":"You said this Poshmark listing is the same item.",\
        "undoLabel":"It's a different item","undoExplanation":"\(undoExplanation)"}],
        """
        return """
        {"id":"\(itemId)","sku":"AJ-000184","status":"listed","version":3,\
        "details":{"title":"Lululemon Align pant","brand":"Lululemon","sizeLabel":"6"},"photos":[],\
        "listings":[\(listings.joined(separator: ","))],\(answers)\
        "createdAt":"2026-10-24T12:00:00Z","updatedAt":"2026-10-24T12:00:00Z"}
        """
    }

    static let undoExplanation = "The Poshmark listing gets an item of its own, this item is as it was before "
        + "your answer, and nothing changes on Poshmark."
}
