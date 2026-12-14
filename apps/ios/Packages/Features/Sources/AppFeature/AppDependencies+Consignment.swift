import ConsignmentFeature
import SalesFeature
import SettingsFeature
import SwiftUI

extension AppDependencies {
    /// Consignment money (docs/features/consignment.md): the `money` section of a client's page
    /// (a client's statements, this month's payday for "Everyone", nothing for the seller's own
    /// items, which have no split), the Money screen of Settings > Business (payday, statements
    /// and marking them paid, the supplies log, take-home), and the split on a sale's screen,
    /// which the Sales feature shows through its `saleSplit` slot.
    static func installConsignment(into business: inout BusinessFeatures, _ context: BusinessContext) {
        let consignment = ConsignmentEnvironment(
            apiClient: context.apiClient,
            accessTokens: context.accessTokens,
            onSignIn: context.showSignIn,
        )
        // A statement's line opens its sale, and a sale shows its split: each feature hands the
        // other a view builder, since neither imports the other.
        consignment.saleScreen = { [weak sales = context.sales] saleID in
            AnyView(sales?.saleScreen(saleID: saleID))
        }
        context.sales.saleSplit = SaleSplitEntry { request, onChanged in
            AnyView(consignment.saleSplitSection(
                saleID: request.saleID,
                revision: request.revision,
                expectsSplit: request.hasClientItem,
                onChanged: onChanged,
            ))
        }
        business.clientPage.register(.money) { scope in consignment.clientSection(for: scope) }
        business.screens.register(.money, BusinessScreen(
            summary: {
                consignment.summary.map { SettingsSummary($0.text, needsAttention: $0.needsAttention) }
            },
            screen: { AnyView(consignment.moneyScreen()) },
        ))
        business.refreshers.append { await consignment.refresh() }
        business.signOutHandlers.append { consignment.signedOut() }
    }
}
