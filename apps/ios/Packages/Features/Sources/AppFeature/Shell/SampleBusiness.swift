#if DEBUG
    import Core
    import DesignSystem
    import SettingsFeature
    import SwiftUI

    /// `LISTORA_SAMPLE_BUSINESS=1` (debug builds): invented clients and items in every slot the
    /// consignment features fill, so the shell can be seen, UI tested, and screenshotted before
    /// those features exist and with no server: the sidebar's clients, a client's page put
    /// together from registered sections, the photo wall with its bright tags, and the rows of
    /// Settings > Business. Nothing here is real data, and a feature that wires its own part
    /// replaces the sample's.
    @MainActor
    enum SampleBusiness {
        nonisolated static let clients = [
            ClientReference(id: "sample-1", number: 1, name: "Morgan Lee", codeLetters: "ML", colorName: "magenta"),
            ClientReference(id: "sample-2", number: 2, name: "Priya Shah", codeLetters: "PS", colorName: "teal"),
            ClientReference(id: "sample-3", number: 3, name: "Sam Ortiz", codeLetters: "SO", colorName: "tangerine"),
        ]

        static func install(into business: inout BusinessFeatures) {
            let sections = business.clientPage
            if sections.view(for: .inventory, scope: .everyone) == nil {
                sections.register(.inventory) { scope in AnyView(SampleWall(scope: scope)) }
            }
            if sections.view(for: .pickups, scope: .client(clients[0])) == nil {
                sections.register(.pickups) { scope in
                    scope.client.map { AnyView(SamplePickup(client: $0)) }
                }
            }
            if business.clients == nil {
                business.clients = ClientsShell(
                    entries: { [.everyone] + clients.map(ClientScope.client) + [.own] },
                    page: { scope in AnyView(SampleClientPage(scope: scope, sections: sections)) },
                )
            }
            for destination in BusinessDestination.allCases where !business.screens.destinations.contains(destination) {
                business.screens.register(destination, BusinessScreen {
                    AnyView(SampleBusinessScreen(destination: destination))
                })
            }
        }
    }

    /// An invented item of the sample wall.
    private struct SampleItem: Identifiable {
        let id: Int
        let title: String
        let symbol: String
        let price: String
        /// The client's number, or nil for the seller's own.
        let client: Int?
        let daysLeft: Int?
        let isSold: Bool
        let aspectRatio: CGFloat

        var owner: ClientReference? {
            client.map { SampleBusiness.clients[$0 - 1] }
        }

        var code: String? {
            owner.map { "\($0.codeLetters)\(String(format: "%03d", id))" }
        }

        var color: ClientColor? {
            owner.map { ClientColor.named($0.colorName, clientNumber: $0.number) }
        }

        static let all: [SampleItem] = [
            SampleItem(1, "Wool blend coat, camel", "jacket", "$64", client: 1, daysLeft: 62, aspectRatio: 0.72),
            SampleItem(2, "Denim jacket, light wash", "jacket", "$38", client: 2, daysLeft: 12, aspectRatio: 1),
            SampleItem(
                3,
                "Leather crossbody bag",
                "handbag",
                "$45",
                client: 1,
                daysLeft: 62,
                isSold: true,
                aspectRatio: 0.8,
            ),
            SampleItem(4, "Linen shirt, white", "tshirt", "$22", client: 3, daysLeft: 80, aspectRatio: 1),
            SampleItem(5, "Canvas high-top sneakers", "shoe", "$30", client: nil, daysLeft: nil, aspectRatio: 0.9),
            SampleItem(6, "Wide brim sun hat", "hat.widebrim", "$18", client: 2, daysLeft: 12, aspectRatio: 0.75),
            SampleItem(7, "Striped cotton tee", "tshirt", "$14", client: 1, daysLeft: 41, aspectRatio: 1),
            SampleItem(
                8,
                "Tortoise sunglasses",
                "eyeglasses",
                "$26",
                client: 3,
                daysLeft: 80,
                isSold: true,
                aspectRatio: 1.2,
            ),
            SampleItem(9, "Quilted tote bag", "bag", "$34", client: nil, daysLeft: nil, aspectRatio: 0.8),
        ]

        init(
            _ id: Int,
            _ title: String,
            _ symbol: String,
            _ price: String,
            client: Int?,
            daysLeft: Int?,
            isSold: Bool = false,
            aspectRatio: CGFloat,
        ) {
            self.id = id
            self.title = title
            self.symbol = symbol
            self.price = price
            self.client = client
            self.daysLeft = daysLeft
            self.isSold = isSold
            self.aspectRatio = aspectRatio
        }

        static func items(in scope: ClientScope) -> [SampleItem] {
            switch scope {
            case .everyone: all
            case let .client(client): all.filter { $0.client == client.number }
            case .own: all.filter { $0.client == nil }
            case .unsorted: []
            }
        }
    }

    /// The sample of a client's page: the scope's heading, then each registered section.
    private struct SampleClientPage: View {
        let scope: ClientScope
        let sections: ClientPageSections

        var body: some View {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.lg) {
                        Text(scope.heading)
                            .font(Typography.largeTitle)
                            .foregroundStyle(Palette.textPrimary)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("clientPage.heading")
                        ForEach(sections.views(for: scope), id: \.section) { section in
                            section.view
                        }
                    }
                    .padding(Spacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Palette.background)
                .navigationTitle(scope.title)
                .navigationBarTitleDisplayMode(.inline)
            }
        }
    }

    private struct SampleWall: View {
        let scope: ClientScope

        var body: some View {
            PhotoCardWall(SampleItem.items(in: scope), heightRatio: { 1 / $0.aspectRatio + 0.5 }, card: card)
                .accessibilityIdentifier("clientPage.wall")
        }

        private func card(_ item: SampleItem) -> some View {
            PhotoCard(title: item.title, aspectRatio: item.aspectRatio, clientColor: item.color) {
                ZStack {
                    (item.color?.tokens.soft ?? Palette.brandSoft).color
                    Image(systemName: item.symbol)
                        .font(Typography.largeTitle)
                        .foregroundStyle(item.color?.tokens.ink ?? Palette.brand)
                }
            } tags: {
                if let code = item.code, let color = item.color {
                    BrightTag(code, style: .client(color))
                }
                BrightTag(item.price, style: .ink)
                if item.isSold {
                    BrightTag("Sold", systemImage: "checkmark", style: .tone(.success))
                } else if let days = item.daysLeft {
                    BrightTag(
                        "\(days) days left",
                        systemImage: "clock",
                        style: days <= 15 ? .tone(.actionNeeded) : .plain,
                    )
                }
            }
        }
    }

    private struct SamplePickup: View {
        let client: ClientReference

        var body: some View {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                SectionHeader("Pickups")
                ListRow(
                    "Picked up \(client.number * 4) weeks ago",
                    subtitle: "Sample: the pickup's dates and the 90-day clock show here.",
                    systemImage: "bag",
                )
                .cardStyle(.flat)
            }
        }
    }

    private struct SampleBusinessScreen: View {
        let destination: BusinessDestination

        var body: some View {
            EmptyStateView(
                systemImage: "sparkles",
                title: destination.title,
                message: "Sample: this screen arrives with its feature.",
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Palette.background)
            .navigationTitle(destination.title)
            .navigationBarTitleDisplayMode(.inline)
        }
    }
#endif
