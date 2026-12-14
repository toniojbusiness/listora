import Core
import Foundation
import ListoraAPI
import Testing
@testable import ClientUpdatesFeature

struct ClientUpdateMappingTests {
    private typealias Schemas = Components.Schemas

    private let client = Schemas.ItemClient(
        id: "client-jane", number: 1, name: "Jane Roe", codeLetters: "JR", color: .init(value1: .coral),
    )

    private func facts(estimated: Bool = false) -> Schemas.ClientUpdateFacts {
        .init(
            soldCount: 1,
            returnedCount: 0,
            owed: .init(amountCents: 3600, currency: .usd),
            owedEstimated: estimated,
            listedCount: 2,
            toListCount: 1,
            dueBackNowCount: 0,
            dueBackSoonCount: 0,
        )
    }

    private func update(
        channel: Schemas.ClientUpdateChannel? = .init(value1: .text),
        reach: [Schemas.ClientUpdateReach],
        sent: [Schemas.ClientUpdateSent] = [],
        estimated: Bool = false,
    ) -> Schemas.ClientUpdate {
        .init(
            client: client,
            cadence: .init(value1: .beforePayday),
            due: .init(due: true, dueOn: "2026-12-25", label: "Due today"),
            summary: "2 listed, 1 sold, $36.00 owed",
            channel: channel,
            reach: reach,
            text: "The text",
            email: .init(subject: "The subject", body: "The email"),
            facts: facts(estimated: estimated),
            sent: sent,
        )
    }

    @Test
    func `an update maps to the feature's values, word for word`() {
        let mapped = ClientUpdate(update(
            reach: [
                .init(channel: .init(value1: .text), address: "+1 555 010 0199"),
                .init(channel: .init(value1: .email), address: "jane.roe@example.com"),
            ],
            sent: [.init(id: "sent-1", sentOn: "2026-12-13", via: .init(value1: .email), createdAt: Date())],
            estimated: true,
        ))
        #expect(mapped == ClientUpdate(
            client: ClientReference(
                id: "client-jane",
                number: 1,
                name: "Jane Roe",
                codeLetters: "JR",
                colorName: "coral",
            ),
            cadence: .beforePayday,
            due: UpdateDue(isDue: true, label: "Due today"),
            summary: "2 listed, 1 sold, $36.00 owed",
            channel: .text,
            reach: [
                UpdateReach(channel: .text, address: "+1 555 010 0199"),
                UpdateReach(channel: .email, address: "jane.roe@example.com"),
            ],
            text: "The text",
            emailSubject: "The subject",
            emailBody: "The email",
            owedIsEstimated: true,
            sent: [SentUpdate(id: "sent-1", sentOn: "2026-12-13", via: .email)],
        ))
    }

    @Test
    func `a way, a cadence, or a color added after this build is not guessed at`() {
        let later = Schemas.ClientUpdate(
            client: .init(id: "client-new", number: 3, name: "New", codeLetters: "NW", color: .init(value2: "plum")),
            cadence: .init(value2: "daily"),
            due: .init(due: false, label: "Next due Dec 25"),
            summary: "0 listed, 0 sold",
            channel: .init(value2: "carrier_pigeon"),
            reach: [
                .init(channel: .init(value2: "carrier_pigeon"), address: "the roof"),
                .init(channel: .init(value1: .email), address: "new@example.com"),
            ],
            text: "The text",
            email: .init(subject: "The subject", body: "The email"),
            facts: facts(),
            sent: [.init(id: "sent-1", sentOn: "2026-12-13", via: .init(value2: "fax"), createdAt: Date())],
        )
        let mapped = ClientUpdate(later)
        #expect(mapped.client.colorName == "plum")
        #expect(mapped.cadence == .other)
        #expect(mapped.channel == nil)
        #expect(mapped.reach == [UpdateReach(channel: .email, address: "new@example.com")])
        #expect(mapped.sent.map(\.via) == [.unknown])
        #expect(mapped.sent.first?.line.hasPrefix("Sent ") == true)
    }

    @Test
    func `the list maps each client with the latest line of their log`() {
        let list = ClientUpdatesList(Schemas.ClientUpdateList(
            data: [
                .init(
                    client: client,
                    cadence: .init(value1: .weekly),
                    due: .init(due: true, dueOn: "2026-12-08", label: "Due 5 days ago"),
                    summary: "5 listed, 2 sold, $58.20 owed",
                    channel: .init(value1: .text),
                    lastSent: .init(id: "sent-9", sentOn: "2026-12-01", via: .init(value1: .other), createdAt: Date()),
                ),
            ],
            dueCount: 1,
        ))
        #expect(list.dueCount == 1)
        #expect(list.clients == [
            ClientUpdateSummary(
                client: ClientReference(
                    id: "client-jane",
                    number: 1,
                    name: "Jane Roe",
                    codeLetters: "JR",
                    colorName: "coral",
                ),
                cadence: .weekly,
                due: UpdateDue(isDue: true, label: "Due 5 days ago"),
                summary: "5 listed, 2 sold, $58.20 owed",
                lastSent: SentUpdate(id: "sent-9", sentOn: "2026-12-01", via: .other),
            ),
        ])
    }

    @Test
    func `the app records only the ways the server knows`() {
        #expect(SentVia.text.known == .text)
        #expect(SentVia.email.known == .email)
        #expect(SentVia.other.known == .other)
        #expect(SentVia.unknown.known == .other)
        #expect(UpdateChannel.text.known == .text)
        #expect(UpdateChannel.email.known == .email)
    }
}
