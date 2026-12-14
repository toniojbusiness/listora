import Foundation
import Testing
@testable import ClientUpdatesFeature

struct SendingWaysTests {
    private let both = [
        UpdateReach(channel: .text, address: "+1 555 010 0199"),
        UpdateReach(channel: .email, address: "jane.roe@example.com"),
    ]

    private func ways(
        reach: [UpdateReach],
        canSendText: Bool = true,
        canSendMail: Bool = true,
        relaysTexts: Bool = false,
    ) -> [SendingWay] {
        SendingWay.ways(
            for: jane,
            reach: reach,
            on: SendingAbilities(canSendText: canSendText, canSendMail: canSendMail, relaysTexts: relaysTexts),
        )
    }

    @Test
    func `a phone that can text and mail offers both, a text first`() {
        let ways = ways(reach: both)
        #expect(ways.map(\.channel) == [.text, .email])
        #expect(ways.map(\.isAvailable) == [true, true])
        #expect(ways[0].detail == "Opens Messages with the update written, to +1 555 010 0199.")
        #expect(ways[1].detail == "Opens Mail with the update written, to jane.roe@example.com.")
    }

    @Test
    func `an iPad that can text says a text may go through the iPhone`() {
        let text = ways(reach: both, relaysTexts: true)[0]
        #expect(text.isAvailable)
        #expect(text.detail == "Opens Messages with the update written, to +1 555 010 0199. "
            + "A text to someone without iMessage goes through your iPhone: "
            + "turn on Text Message Forwarding for this device there.")
    }

    @Test
    func `an iPad that cannot text says how to link it to the iPhone, and that Copy still works`() {
        let text = ways(reach: both, canSendText: false, relaysTexts: true)[0]
        #expect(!text.isAvailable)
        #expect(text.address == "+1 555 010 0199")
        #expect(text.detail == "This device can't send texts yet. Sign in to Messages here, or on your iPhone "
            + "turn on Text Message Forwarding for this device (Settings > Apps > Messages). Copy still works.")
    }

    @Test
    func `a phone that cannot text says so plainly`() {
        let text = ways(reach: both, canSendText: false)[0]
        #expect(!text.isAvailable)
        #expect(text.detail == "This device can't send texts. Copy still works.")
    }

    @Test
    func `with no account in Mail the email still opens, in the mail app`() {
        let email = ways(reach: both, canSendMail: false)[1]
        #expect(email.isAvailable)
        #expect(email.detail == "Mail isn't set up on this device, so this opens your mail app "
            + "with the update written, to jane.roe@example.com.")
    }

    @Test
    func `a way the client's profile has no address for is off, and says what to add`() {
        let ways = ways(reach: [])
        #expect(ways.map(\.isAvailable) == [false, false])
        #expect(ways.map(\.address) == [nil, nil])
        #expect(ways[0].detail == "Client 1 has no phone number. Add one on their profile to text them.")
        #expect(ways[1].detail == "Client 1 has no email address. Add one on their profile to email them.")
    }

    @Test
    func `a mail link carries the address, the subject, and the words, encoded`() throws {
        let link = try #require(MailLink.url(
            to: "jane.roe@example.com",
            subject: "Update on your items, Dec 13",
            body: "Hi Jane,\nSold so far: 1 + 1 & more?\nYour share: $36.00",
        ))
        #expect(link.absoluteString == "mailto:jane.roe@example.com"
            + "?subject=Update%20on%20your%20items,%20Dec%2013"
            + "&body=Hi%20Jane,%0ASold%20so%20far:%201%20%2B%201%20%26%20more?%0AYour%20share:%20$36.00")
    }

    @Test
    func `a day reads as a short date, and anything else as given`() {
        let english = Locale(identifier: "en_US")
        #expect(UpdateFormatting.day("2026-12-13", locale: english) == "Dec 13")
        #expect(UpdateFormatting.day("2027-01-02", locale: english) == "Jan 2")
        #expect(UpdateFormatting.day("soon", locale: english) == "soon")
        #expect(SentUpdate(id: "1", sentOn: "soon", via: .unknown).line == "Sent soon")
    }
}
