import DesignSystem
import ListoraAPI
import Testing
@testable import ConsignmentFeature

struct ConsignmentWordingTests {
    @Test
    func `amounts read as dollars, a return's with its minus`() {
        #expect(ConsignmentFormatting.money(usd(3600)) == "$36.00")
        #expect(ConsignmentFormatting.money(usd(-3600)) == "-$36.00")
        #expect(ConsignmentFormatting.money(cents: 123_456) == "$1,234.56")
        #expect(ConsignmentFormatting.rate(basisPoints: 4000) == "40%")
        #expect(ConsignmentFormatting.rate(basisPoints: 3750) == "37.5%")
        #expect(ConsignmentFormatting.items(1) == "1 item")
        #expect(ConsignmentFormatting.items(3) == "3 items")
    }

    @Test
    func `a line is named by its title, with its code and where it sold beside it`() {
        let sold = line()
        #expect(sold.name == "Invented wool coat")
        #expect(sold.detail(year: 2026) == "JR001 · Sold Nov 20 on Poshmark")
        #expect(sold.deductionCents == 1000)

        // Without a title the code is the name, and is not said twice.
        let untitled = line(title: nil)
        #expect(untitled.name == "JR001")
        #expect(untitled.detail(year: 2026) == "Sold Nov 20 on Poshmark")

        let returned = line(kind: ._return, occurredOn: "2026-12-02", price: -10000, net: -9000, clientShare: -3600)
        #expect(returned.isReturn)
        #expect(returned.detail(year: 2026) == "JR001 · Returned Dec 2")
    }

    @Test
    func `only the marketplace's own fees or a typed payout make a line final`() {
        #expect(!line(basis: .marketplace).isEstimated)
        #expect(!line(basis: .entered).isEstimated)
        #expect(line(basis: .estimated).isEstimated)
        // A basis added after this build is treated as not final.
        var unknown = line()
        unknown.basis = .init(value2: "audited")
        #expect(unknown.isEstimated)
    }

    @Test
    func `a statement says where it stands in a few words`() {
        let owed = makeStatement(lines: [line()])
        #expect(owed.standing.label == "Owed")
        #expect(owed.standing.tone == .actionNeeded)

        let estimated = makeStatement(lines: [line(basis: .estimated), line(basis: .estimated)])
        #expect(estimated.standing.label == "2 estimated")
        #expect(estimated.standing.tone == .actionNeeded)

        #expect(makeStatement(lines: []).standing.label == "Nothing owed")

        // Marked paid by the seller: the one state that may look done.
        let paid = makeStatement(
            lines: [line()],
            payout: .init(paidOn: "2026-12-05", amount: usd(3600), markedAt: .init(timeIntervalSince1970: 0)),
        )
        #expect(paid.standing.label == "Paid Dec 5")
        #expect(paid.standing.tone == .success)
        #expect(summary(of: paid).standing.label == "Paid Dec 5")
        // December's statement paid in the new year says which year.
        let nextYear = makeStatement(
            lines: [line()],
            month: "2026-12",
            payout: .init(paidOn: "2027-01-03", amount: usd(3600), markedAt: .init(timeIntervalSince1970: 0)),
        )
        #expect(nextYear.standing.label == "Paid Jan 3, 2027")

        var settled = makeStatement(lines: [])
        settled.status = .init(value1: .settled)
        settled.settledByMonth = "2026-12"
        #expect(settled.standing.label == "Settled in December")
        #expect(settled.standing.tone == .neutral)
    }

    @Test
    func `a status or a reason this build does not know is shown as closed, never as payable`() {
        var future = makeStatement(lines: [line()])
        future.status = .init(value2: "disputed")
        #expect(future.standing.label == "disputed")
        #expect(future.standing.tone == .neutral)
        #expect(!future.status.isOpen)

        var blocked = makeStatement(lines: [line()])
        blocked.payBlocker = .init(value2: "client_on_hold")
        #expect(blocked.standing.label == "Can't be paid yet")
    }

    @Test
    func `the Money screen is one column in a narrow window and two once both fit`() {
        // An iPhone, and an iPad's narrow side of a split.
        #expect(MoneyLayout.columns(forWidth: 0) == 1)
        #expect(MoneyLayout.columns(forWidth: 358) == 1)
        #expect(MoneyLayout.columns(forWidth: 703) == 1)
        // Two 340-point columns and the gap between them.
        #expect(MoneyLayout.columns(forWidth: 704) == 2)
        #expect(MoneyLayout.columns(forWidth: 1000) == 2)
    }

    @Test
    func `a client reads by number, with the name on their own pages`() {
        #expect(jane.label == "Client 1")
        #expect(jane.heading == "Client 1 - Jane Roe - JR")
        #expect(jane.markColor == .coral)
        // A shade added after this build falls back to the suggestion for the client's number.
        var later = jane
        later.color = .init(value2: "periwinkle")
        #expect(later.markColor == ClientColor.suggested(forClientNumber: 1))
        #expect(Components.Schemas.ClientPayoutMethod(label: "Venmo", handle: "@jane").text == "Venmo @jane")
        #expect(Components.Schemas.ClientPayoutMethod(label: "Zelle").text == "Zelle")
    }

    @Test
    func `the split's payout is called typed, or what her corrected fees come to, as the server says`() {
        var split = SaleSplit(
            saleId: "sale-1",
            lines: [line()],
            sitePayout: usd(8000),
            sitePayoutNeeded: false,
            sitePayoutAllowed: true,
        )
        #expect(split.sitePayoutLabel == "Payout you typed")
        split.sitePayoutFromCorrection = false
        #expect(split.sitePayoutLabel == "Payout you typed")
        split.sitePayoutFromCorrection = true
        #expect(split.sitePayoutLabel == "Payout after the fees you corrected")
    }
}
