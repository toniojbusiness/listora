import APIClient
import DesignSystem
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

private func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

/// One call to ``SaleCorrecting``.
private struct SentCorrection: Equatable {
    let saleID: String
    let figures: SaleFigures
    let timeZone: String
}

/// A scripted ``SaleCorrecting`` that records what it was sent.
private final class FakeCorrections: SaleCorrecting, @unchecked Sendable {
    private let lock = NSLock()
    private var _sent: [SentCorrection] = []
    private var _failures: [APIFailure] = []

    var sent: [SentCorrection] {
        lock.withLock { _sent }
    }

    func fail(with failure: APIFailure) {
        lock.withLock { _failures.append(failure) }
    }

    func correct(saleID: String, _ figures: SaleFigures, timeZone: String) async throws(APIFailure) -> Sale {
        let failure = lock.withLock { () -> APIFailure? in
            _sent.append(SentCorrection(saleID: saleID, figures: figures, timeZone: timeZone))
            return _failures.isEmpty ? nil : _failures.removeFirst()
        }
        if let failure {
            throw failure
        }
        return SaleEditModelTests.sale()
    }
}

/// Edit on a sale: it opens as the sale is, sends only what she changed, and asks the server's
/// question before it saves a change to a sale on a paid statement.
@MainActor
struct SaleEditModelTests {
    private let service = FakeCorrections()
    nonisolated private static let soldAt = Date(timeIntervalSince1970: 1_797_300_000) // 2026-12-13, 05:20 UTC
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York") ?? .gmt
        return calendar
    }()

    nonisolated fileprivate static func sale(
        source: Schemas.KnownSaleDetectionSource = .manual,
        corrected: [Schemas.KnownSaleFigure]? = nil,
        estimated: Bool = true,
    ) -> Schemas.Sale {
        .init(
            id: "sale-1",
            marketplace: .init(value1: .depop),
            items: [
                .init(itemId: "item-1", sku: "AJ-000001", title: "Invented jacket", salePrice: usd(4000)),
                .init(itemId: "item-2", sku: "AJ-000002", title: "Invented scarf", salePrice: usd(1500)),
            ],
            soldAt: soldAt,
            salePrice: usd(5500),
            shippingCharged: usd(500),
            fees: [
                .init(_type: .init(value1: .marketplace), amount: usd(400), source: estimated ? .estimated : .actual),
                .init(_type: .init(value1: .payment), amount: usd(150), source: estimated ? .estimated : .actual),
            ],
            feesEstimated: estimated,
            detectionSource: .init(value1: source),
            correctedFigures: corrected.map { $0.map { .init(value1: $0) } },
            status: .init(value1: .confirmed),
            availableActions: [],
            isDoubleSale: false,
            delistRuns: [],
            doubleSales: [],
            createdAt: soldAt,
            updatedAt: soldAt,
        )
    }

    private func model(_ sale: Schemas.Sale = sale()) -> SaleEditModel {
        SaleEditModel(sale: sale, service: service, calendar: calendar, timeZone: "America/New_York")
    }

    @Test
    func `it opens with the sale as it is, and nothing to save`() async {
        let model = model()
        #expect(model.prices == ["item-1": 4000, "item-2": 1500])
        #expect(model.shippingChargedCents == 500)
        #expect(model.feesCents == 550)
        #expect(model.labelCostCents == nil)
        #expect(model.marketplace == .depop)
        #expect(model.figures == nil)
        #expect(!model.canSave)
        #expect(await model.save() == nil)
        #expect(service.sent.isEmpty)
    }

    @Test
    func `only the figures she changed are sent, with her time zone`() async throws {
        let model = model()
        model.prices["item-2"] = 1200
        model.labelCostCents = 525
        #expect(model.canSave)
        #expect(await model.save() != nil)
        let sent = try #require(service.sent.first)
        #expect(sent.saleID == "sale-1")
        #expect(sent.timeZone == "America/New_York")
        #expect(sent.figures == SaleFigures(
            items: [.init(itemId: "item-2", salePrice: usd(1200))],
            shippingCost: usd(525),
        ))
        #expect(model.failure == nil)
    }

    @Test
    func `the day she picks keeps the sale's time of day, and the same day is no change`() throws {
        let model = model()
        // The same day at another moment: still the sale's day.
        model.soldOn = Self.soldAt.addingTimeInterval(600)
        #expect(model.figures == nil)
        // Two days earlier, as her calendar counts days.
        model.soldOn = try #require(calendar.date(byAdding: .day, value: -2, to: Self.soldAt))
        #expect(model.figures == SaleFigures(soldAt: Self.soldAt.addingTimeInterval(-2 * 86400)))
    }

    @Test
    func `fees, shipping, and where it sold are sent when changed; an emptied fees field leaves the fees`() {
        let model = model()
        model.feesCents = 610
        model.shippingChargedCents = nil
        model.marketplace = .poshmark
        #expect(model.figures == SaleFigures(marketplace: .poshmark, shippingCharged: usd(0), fees: usd(610)))
        model.feesCents = nil
        #expect(model.figures == SaleFigures(marketplace: .poshmark, shippingCharged: usd(0)))
    }

    @Test
    func `a sale read from a shop keeps where it sold, and says whose the fees are`() {
        let read = model(Self.sale(source: .poll, estimated: false))
        #expect(!read.canChangeShop)
        read.marketplace = .poshmark
        #expect(read.figures == nil)
        #expect(read.feesHint == "As Depop reported them.")
        #expect(model().feesHint == "Listora's estimate. Type what Depop took to make it exact.")
        #expect(model(Self.sale(corrected: [.fees], estimated: false)).feesHint
            == "As you corrected them. A later read of Depop leaves them.")
    }

    @Test
    func `figures that cannot be are said before Save, and nothing is sent`() async {
        let model = model()
        model.prices["item-1"] = nil
        #expect(model.problem == "Type what each item sold for.")
        #expect(!model.canSave)
        model.prices["item-1"] = 100
        model.feesCents = 5000
        #expect(model.problem == "The fees can't be more than what the buyer paid.")
        #expect(await model.save() == nil)
        #expect(service.sent.isEmpty)
    }

    @Test
    func `a sale on a paid statement asks the server's sentence, and saves once she answered`() async {
        let model = model()
        model.prices["item-1"] = 4400
        let sentence = "This sale is on Client 2's statement for November 2026, which you marked paid."
        // The server adds how a client asks again; the box says that itself.
        let asked = sentence + " Nothing has changed yet. To save the change anyway, type the word and send it again."
        service.fail(with: APIFailure(statusCode: 409, code: "confirmation_required", message: asked, retryable: false))
        #expect(await model.save() == nil)
        // Not a failure: the question, in the server's words, with the typed word to answer it.
        #expect(model.failure == nil)
        #expect(model.asking?.message == sentence)
        #expect(model.asking?.title == "Save the change to a paid sale?")
        #expect(model.asking?.choices.map(\.removes) == [true])
        // Answered, the same Save goes again with the same figures.
        #expect(await model.save() != nil)
        #expect(service.sent.map(\.figures) == Array(repeating: SaleFigures(
            items: [.init(itemId: "item-1", salePrice: usd(4400))],
        ), count: 2))
    }

    @Test
    func `a refusal says why and keeps what she typed`() async {
        let model = model()
        model.labelCostCents = 300
        service.fail(with: .networkUnavailable)
        #expect(await model.save() == nil)
        #expect(model.failure == APIFailure.networkUnavailable.message)
        #expect(model.asking == nil)
        #expect(model.labelCostCents == 300)
        #expect(!model.isSaving)
    }

    @Test
    func `the sale's screen says whose its figures are`() {
        #expect(SaleFigureWords.note(for: Self.sale()) == nil)
        #expect(SaleFigureWords.note(for: Self.sale(source: .poll))
            == "Depop reported what it sold for and the day.")
        #expect(SaleFigureWords.note(for: Self.sale(source: .poll, corrected: [.fees, .salePrice]))
            == "Depop reported the day. You corrected what it sold for and the fees.")
        #expect(SaleFigureWords.note(for: Self.sale(corrected: [.shippingCost, .soldAt, .marketplace]))
            == "You corrected the day, where it sold, and the label cost.")
    }

    @Test
    func `the sale's history is its own changes, newest first, and only once she corrected a figure`() {
        func entry(_ id: String, _ kind: Schemas.KnownActivityKind, _ title: String) -> Schemas.ActivityEntry {
            .init(
                id: id,
                at: Self.soldAt,
                kind: .init(value1: kind),
                source: .init(value1: .you),
                outcome: .init(value1: .info),
                title: title,
            )
        }
        var explanation = saleExplanation()
        explanation.entries = [
            entry("item:2", .item, "You changed the fees from $5.50 to $6.10"),
            entry("package:1", .package, "Packed with the label ending 8490"),
            entry("sale_check:1", .saleCheck, "Checked Depop for sales"),
            entry("item:1", .item, "Sold on Depop"),
        ]
        // A sale as it was recorded shows no history: when it sold is already on the screen.
        #expect(SaleFigureWords.history(of: explanation, sale: Self.sale()).isEmpty)
        let corrected = SaleFigureWords.history(of: explanation, sale: Self.sale(corrected: [.fees]))
        #expect(corrected.map(\.title) == ["You changed the fees from $5.50 to $6.10", "Sold on Depop"])
    }

    @Test
    func `a fee line says whose it is: Listora's estimate, the shop's, or hers once corrected`() throws {
        let estimated = Self.sale()
        #expect(try SaleFigureWords.feeNote(#require(estimated.fees?.first), of: estimated) == "Estimated")
        let reported = Self.sale(source: .poll, estimated: false)
        #expect(try SaleFigureWords.feeNote(#require(reported.fees?.first), of: reported) == "From Depop")
        let hers = Self.sale(source: .poll, corrected: [.fees], estimated: false)
        #expect(try SaleFigureWords.feeNote(#require(hers.fees?.first), of: hers) == "Corrected by you")
    }
}
