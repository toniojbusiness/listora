import APIClient
import Foundation
import Testing
import UniformTypeIdentifiers
@testable import ClientsFeature

/// Putting an agreement together and saving it: the pages picked, the limits, and the save that
/// sends each page once and then makes them the agreement in one step.
@MainActor
struct AgreementDraftModelTests {
    private let service = FakeAgreementService()
    private let savedPages = SavedPages()

    private func draft(kept: [String] = []) -> AgreementDraftModel {
        AgreementDraftModel(clientID: "client-1", keptPageIDs: kept, service: service) { [savedPages] pages in
            savedPages.all.append(pages)
        }
    }

    @Test
    func `photos and PDF files are added in the order picked`() {
        let draft = draft()
        #expect(!draft.canSave)
        draft.add([AgreementSample.photo(), AgreementSample.pdf(), AgreementSample.photo(type: .png)])
        #expect(draft.pages.map(\.kind) == [.photo, .pdf, .photo])
        #expect(draft.countText == "3 of 6 pages")
        #expect(draft.freeSlots == 3)
        #expect(draft.problem == nil)
        #expect(draft.canSave)
    }

    @Test
    func `a seventh page is left out and the seller is told why`() {
        let draft = draft()
        draft.add(Array(repeating: AgreementSample.photo(), count: 7))
        #expect(draft.pages.count == 6)
        #expect(draft.freeSlots == 0)
        #expect(draft.problem == "An agreement holds up to 6 pages. Remove one to add another.")
    }

    @Test
    func `a file that is not a photo or a PDF is left out, and the rest are still added`() {
        let draft = draft()
        draft.add([Data("just some words".utf8), AgreementSample.photo()])
        #expect(draft.pages.map(\.kind) == [.photo])
        #expect(draft.problem == "A page must be a photo or a PDF file.")
        draft.add([AgreementSample.photo()])
        #expect(draft.problem == nil)
    }

    @Test
    func `a page is taken out again before saving`() throws {
        let draft = draft()
        draft.add([AgreementSample.photo(), AgreementSample.pdf()])
        try draft.remove(#require(draft.pages.first?.id))
        #expect(draft.pages.map(\.kind) == [.pdf])
    }

    @Test
    func `saving sends each page once, then makes them the agreement in order`() async {
        let draft = draft()
        let photo = AgreementSample.photo()
        let pdf = AgreementSample.pdf()
        draft.add([photo, pdf])
        #expect(await draft.save())
        #expect(service.uploadKeys.count == 2)
        #expect(Set(service.uploadKeys).count == 2)
        #expect(service.saves.count == 1)
        #expect(service.pages(of: "client-1").map(\.kind) == [.photo, .pdf])
        #expect(savedPages.all == [service.pages(of: "client-1")])
        #expect(!draft.isSaving)
        #expect(draft.failure == nil)
    }

    @Test
    func `a photo leaves the device as a JPEG, a PDF as it is`() async throws {
        let draft = draft()
        let pdf = AgreementSample.pdf()
        draft.add([AgreementSample.photo(type: .png), pdf])
        #expect(await draft.save())
        let pages = service.pages(of: "client-1")
        let sentPhoto = try await service.agreementFile(clientID: "client-1", pageID: #require(pages.first?.id))
        #expect(sentPhoto.starts(with: [0xFF, 0xD8, 0xFF]))
        let sentPDF = try await service.agreementFile(clientID: "client-1", pageID: #require(pages.last?.id))
        #expect(sentPDF == pdf)
    }

    @Test
    func `a page that fails to send stops the save, and trying again sends only what is missing`() async {
        let draft = draft()
        draft.add([AgreementSample.photo(), AgreementSample.photo(), AgreementSample.photo()])
        service.uploadFailure = (call: 2, failure: FakeClientsService.offline)
        #expect(await !draft.save())
        #expect(draft.failure == "Can't reach Listora. Check that you are online.")
        #expect(service.saves.isEmpty)
        #expect(savedPages.all.isEmpty)

        service.uploadFailure = nil
        #expect(await draft.save())
        // Page 1 was sent once; page 2 again under its own key; page 3 for the first time.
        #expect(service.uploadKeys.count == 4)
        #expect(service.uploadKeys[1] == service.uploadKeys[2])
        #expect(Set(service.uploadKeys).count == 3)
        #expect(service.pages(of: "client-1").count == 3)
    }

    @Test
    func `the server's reason for refusing a page is shown`() async {
        let draft = draft()
        draft.add([AgreementSample.photo()])
        service.uploadFailure = (
            call: 1,
            failure: FakeClientsService.failure(422, "validation_failed", "A page can be up to 5 MB."),
        )
        #expect(await !draft.save())
        #expect(draft.failure == "A page can be up to 5 MB.")
    }

    @Test
    func `pages the server no longer has are sent again by the next save`() async throws {
        let draft = draft()
        draft.add([AgreementSample.photo(), AgreementSample.photo()])
        service.saveFailure = FakeClientsService.offline
        #expect(await !draft.save())
        #expect(draft.failure == "Can't reach Listora. Check that you are online.")
        let firstKeys = service.uploadKeys

        // The pages waited too long unsaved, and the server deleted one.
        service.saveFailure = nil
        try service.lose(pageID: #require(service.saves.first?.first), clientID: "client-1")
        #expect(await !draft.save())
        #expect(draft.failure == "The pages need to be sent again. Tap Save to try once more.")
        #expect(service.uploadKeys == firstKeys)

        #expect(await draft.save())
        #expect(service.uploadKeys.count == 4)
        #expect(Set(service.uploadKeys).count == 4)
        #expect(service.pages(of: "client-1").count == 2)
        #expect(service.storedCount(of: "client-1") == 2)
    }

    @Test
    func `saving over a kept agreement replaces it, and the old pages are deleted`() async {
        let old = service.seed(clientID: "client-1", files: [AgreementSample.photo(), AgreementSample.photo()])
        let draft = draft(kept: old.map(\.id))
        #expect(draft.replaces)
        draft.add([AgreementSample.pdf()])
        #expect(await draft.save())
        #expect(service.pages(of: "client-1").map(\.kind) == [.pdf])
        #expect(service.storedCount(of: "client-1") == 1)
    }

    @Test
    func `a kept agreement stays whole while a replacement fails to send`() async {
        let old = service.seed(clientID: "client-1", files: [AgreementSample.photo()])
        let draft = draft(kept: old.map(\.id))
        draft.add([AgreementSample.photo(), AgreementSample.photo()])
        service.uploadFailure = (call: 2, failure: FakeClientsService.offline)
        #expect(await !draft.save())
        #expect(service.pages(of: "client-1") == old)
    }

    @Test
    func `leaving without saving takes the pages already sent off the server`() async {
        let draft = draft()
        draft.add([AgreementSample.photo(), AgreementSample.photo()])
        service.uploadFailure = (call: 2, failure: FakeClientsService.offline)
        #expect(await !draft.save())
        #expect(service.storedCount(of: "client-1") == 1)
        await draft.discard()
        #expect(service.storedCount(of: "client-1") == 0)
        #expect(service.pages(of: "client-1").isEmpty)
    }

    @Test
    func `leaving a replacement unsaved keeps the agreement as it was`() async {
        let old = service.seed(clientID: "client-1", files: [AgreementSample.photo()])
        let draft = draft(kept: old.map(\.id))
        draft.add([AgreementSample.photo(), AgreementSample.photo()])
        service.uploadFailure = (call: 2, failure: FakeClientsService.offline)
        #expect(await !draft.save())
        #expect(service.storedCount(of: "client-1") == 2)
        await draft.discard()
        #expect(service.pages(of: "client-1") == old)
        #expect(service.storedCount(of: "client-1") == 1)
    }

    @Test
    func `leaving with nothing sent, or after a save, asks the server for nothing`() async {
        let unsent = draft()
        unsent.add([AgreementSample.photo()])
        await unsent.discard()
        #expect(service.removeCalls == 0)
        #expect(service.saves.isEmpty)

        #expect(await unsent.save())
        await unsent.discard()
        #expect(service.removeCalls == 0)
        #expect(service.saves.count == 1)
        #expect(service.pages(of: "client-1").count == 1)
    }

    @Test
    func `says which page is being sent, then that it is saving, and locks the pages meanwhile`() async throws {
        let draft = draft()
        draft.add([AgreementSample.photo(), AgreementSample.photo()])
        #expect(draft.savingText == nil)
        let first = try #require(draft.pages.first?.id)
        let said = SavedTexts()
        service.duringUpload = {
            await MainActor.run {
                said.all.append(draft.savingText ?? "")
                // A page cannot be taken out while it is being sent.
                draft.remove(first)
                said.canSave.append(draft.canSave)
            }
        }
        service.duringSave = { await MainActor.run { said.all.append(draft.savingText ?? "") } }
        #expect(await draft.save())
        #expect(said.all == ["Sending page 1 of 2", "Sending page 2 of 2", "Saving"])
        #expect(said.canSave == [false, false])
        #expect(draft.pages.count == 2)
        #expect(draft.savingText == nil)
    }
}

/// What a draft handed back when it saved.
@MainActor
final class SavedPages {
    var all: [[AgreementPage]] = []
}

/// What a draft said while it was saving.
@MainActor
final class SavedTexts {
    var all: [String] = []
    var canSave: [Bool] = []
}
