import Core
import SwiftUI
import Testing

struct ClientScopeTests {
    private let client = ClientReference(id: "c1", number: 1, name: "Morgan Lee", codeLetters: "ML", colorName: "teal")

    @Test
    func `a client reads as their number in a list, and with their name and letters on their own page`() {
        #expect(client.label == "Client 1")
        #expect(client.heading == "Client 1 - Morgan Lee - ML")
        #expect(ClientScope.client(client).title == "Client 1")
        #expect(ClientScope.client(client).heading == "Client 1 - Morgan Lee - ML")
    }

    @Test
    func `the views that are not one client's have plain names`() {
        #expect(ClientScope.everyone.title == "Everyone")
        #expect(ClientScope.own.title == "My own")
        #expect(ClientScope.unsorted.title == "To sort")
        #expect(ClientScope.own.heading == "My own")
        #expect(ClientScope.everyone.client == nil)
        #expect(ClientScope.client(client).client == client)
    }

    @Test
    func `a scope's items have one ownership, except everyone's, which mixes them`() {
        #expect(ClientScope.everyone.ownership == nil)
        #expect(ClientScope.client(client).ownership == .client)
        #expect(ClientScope.own.ownership == .own)
        #expect(ClientScope.unsorted.ownership == .unsorted)
        #expect(ItemOwnership.allCases.map(\.rawValue) == ["unsorted", "own", "client"])
    }

    @Test
    func `every scope has its own stable key`() {
        let other = ClientReference(id: "c2", number: 2, name: "Priya Shah", codeLetters: "PS", colorName: nil)
        let scopes: [ClientScope] = [.everyone, .client(client), .client(other), .own, .unsorted]
        #expect(scopes.map(\.key) == ["everyone", "client-c1", "client-c2", "own", "unsorted"])
    }
}

@MainActor
struct ClientPageSectionsTests {
    private let client = ClientScope.client(
        ClientReference(id: "c1", number: 1, name: "Morgan Lee", codeLetters: "ML", colorName: "teal"),
    )

    @Test
    func `a page shows the sections features registered, in page order, whatever order they came in`() {
        let sections = ClientPageSections()
        #expect(sections.registered.isEmpty)
        #expect(sections.views(for: client).isEmpty)

        sections.register(.updates) { _ in AnyView(EmptyView()) }
        sections.register(.inventory) { _ in AnyView(EmptyView()) }
        sections.register(.money) { _ in AnyView(EmptyView()) }

        #expect(sections.registered == [.inventory, .money, .updates])
        #expect(sections.views(for: client).map(\.section) == [.inventory, .money, .updates])
        #expect(sections.view(for: .pickups, scope: client) == nil)
    }

    @Test
    func `a section that does not apply to a scope is left out of that scope's page`() {
        let sections = ClientPageSections()
        sections.register(.inventory) { _ in AnyView(EmptyView()) }
        // The seller's own items have no split and no clock.
        sections.register(.money) { scope in scope.client == nil ? nil : AnyView(EmptyView()) }

        #expect(sections.views(for: client).map(\.section) == [.inventory, .money])
        #expect(sections.views(for: .own).map(\.section) == [.inventory])
        #expect(sections.registered == [.inventory, .money])
    }

    @Test
    func `a section is asked for the scope the page shows, and the last feature registered draws it`() {
        let sections = ClientPageSections()
        var asked: [String] = []
        sections.register(.pickups) { _ in
            asked.append("first")
            return nil
        }
        sections.register(.pickups) { scope in
            asked.append(scope.key)
            return AnyView(EmptyView())
        }

        #expect(sections.view(for: .pickups, scope: client) != nil)
        #expect(asked == ["client-c1"])
    }
}
