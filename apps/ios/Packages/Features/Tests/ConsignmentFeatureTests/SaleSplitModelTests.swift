import APIClient
import Testing
@testable import ConsignmentFeature

@MainActor
struct SaleSplitModelTests {
    private func estimated() -> SaleSplit {
        .init(saleId: "sale-1", lines: [line(basis: .estimated)], sitePayoutNeeded: true, sitePayoutAllowed: true)
    }

    @Test
    func `it reads the sale's split in the seller's time zone`() async {
        let service = FakeConsignmentService(split: estimated())
        let model = SaleSplitModel(saleID: "sale-1", service: service, timeZone: "America/New_York")
        #expect(!model.hasLines)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.hasLines)
        #expect(model.split?.sitePayoutNeeded == true)
        #expect(service.calls == [.saleSplit("sale-1", timeZone: "America/New_York")])
    }

    @Test
    func `a sale with no client's item has nothing to show`() async {
        let service = FakeConsignmentService(
            split: .init(saleId: "sale-1", lines: [], sitePayoutNeeded: false, sitePayoutAllowed: false),
        )
        let model = SaleSplitModel(saleID: "sale-1", service: service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(!model.hasLines)
    }

    @Test
    func `typing the site's payout shows the final split the server answers with`() async {
        let service = FakeConsignmentService(split: estimated())
        let model = SaleSplitModel(saleID: "sale-1", service: service)
        await model.load()
        let refused = await model.setPayout(cents: 8250)
        #expect(refused == nil)
        #expect(model.split?.sitePayout == usd(8250))
        #expect(model.split?.sitePayoutNeeded == false)
        #expect(model.split?.lines.first?.clientShare == usd(3300))
        #expect(model.split?.lines.first?.isEstimated == false)
        #expect(!model.isSaving)
        #expect(service.calls.last == .setSitePayout("sale-1", cents: 8250))
    }

    @Test
    func `a payout the server refuses is said in its words, and the split stays as it was`() async {
        let service = FakeConsignmentService(split: estimated())
        let model = SaleSplitModel(saleID: "sale-1", service: service)
        await model.load()
        service.fail("setSitePayout", with: refusal(
            .validationFailed,
            "payout.amountCents must be at most $100.00, what the buyer paid",
            status: 422,
        ))
        let refused = await model.setPayout(cents: 20000)
        #expect(refused == "payout.amountCents must be at most $100.00, what the buyer paid")
        #expect(model.split?.sitePayoutNeeded == true)
        #expect(model.split?.sitePayout == nil)
        #expect(!model.isSaving)
    }

    @Test
    func `clearing the payout reads the split again, an estimate once more`() async {
        let service = FakeConsignmentService(split: estimated())
        let model = SaleSplitModel(saleID: "sale-1", service: service, timeZone: "America/New_York")
        await model.load()
        _ = await model.setPayout(cents: 8250)
        let refused = await model.clearPayout()
        #expect(refused == nil)
        #expect(model.split?.sitePayoutNeeded == true)
        #expect(model.split?.sitePayout == nil)
        #expect(service.calls.suffix(2) == [
            .clearSitePayout("sale-1"),
            .saleSplit("sale-1", timeZone: "America/New_York"),
        ])
    }

    @Test
    func `a failed read keeps what was shown and says why; signed out, nothing is called`() async {
        let service = FakeConsignmentService(split: estimated())
        let model = SaleSplitModel(saleID: "sale-1", service: service)
        await model.load()
        service.fail("saleSplit", with: .networkUnavailable)
        await model.load()
        #expect(model.phase == .failed(message: APIFailure.networkUnavailable.message))
        #expect(model.hasLines)

        let signedOut = SaleSplitModel(saleID: "sale-1", service: service, isSignedIn: { false })
        let before = service.calls.count
        await signedOut.load()
        #expect(signedOut.phase == .signedOut)
        #expect(service.calls.count == before)
    }
}
