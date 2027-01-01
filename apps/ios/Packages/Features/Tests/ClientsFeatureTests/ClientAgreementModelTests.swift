import APIClient
import Foundation
import Testing
@testable import ClientsFeature

/// The signed agreement on a client's page: whether one is kept, how it reads, and removing it.
@MainActor
struct ClientAgreementModelTests {
    private let service = FakeAgreementService()

    private func model(signedIn: Bool = true) -> ClientAgreementModel {
        ClientAgreementModel(clientID: "client-1", service: service, isSignedIn: { signedIn })
    }

    @Test
    func `a client with no agreement reads as none kept`() async {
        let model = model()
        #expect(model.phase == .loading)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(!model.hasAgreement)
        #expect(model.pages.isEmpty)
    }

    @Test
    func `a kept agreement reads with its pages counted`() async {
        service.seed(clientID: "client-1", files: [AgreementSample.photo(), AgreementSample.photo()])
        let model = model()
        await model.load()
        #expect(model.hasAgreement)
        #expect(model.summary == "2 pages")
    }

    @Test
    func `another client's agreement is not this client's`() async {
        service.seed(clientID: "client-2", files: [AgreementSample.photo()])
        let model = model()
        await model.load()
        #expect(!model.hasAgreement)
    }

    @Test
    func `says a page count, a PDF file, or files when photos and PDF files are mixed`() {
        let photo = AgreementPage(id: "a", kind: .photo, byteSize: 1, sha256: "")
        let pdf = AgreementPage(id: "b", kind: .pdf, byteSize: 1, sha256: "")
        #expect(AgreementRules.summary(of: [photo]) == "1 page")
        #expect(AgreementRules.summary(of: [photo, photo, photo]) == "3 pages")
        #expect(AgreementRules.summary(of: [pdf]) == "1 PDF file")
        #expect(AgreementRules.summary(of: [pdf, pdf]) == "2 PDF files")
        #expect(AgreementRules.summary(of: [photo, pdf]) == "2 files")
    }

    @Test
    func `the add screen's notice asks once to cover bank and ID numbers`() {
        #expect(AgreementRules.numbersNotice.contains("cover or leave out any bank, card, or ID numbers"))
        #expect(AgreementRules.numbersNotice.contains("Listora keeps none of those"))
    }

    @Test
    func `a read that fails says why, and trying again reads it`() async {
        service.seed(clientID: "client-1", files: [AgreementSample.photo()])
        service.readFailure = FakeClientsService.offline
        let model = model()
        await model.load()
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
        #expect(!model.hasAgreement)
        service.readFailure = nil
        await model.load()
        #expect(model.hasAgreement)
    }

    @Test
    func `signed out, nothing is asked`() async {
        let model = model(signedIn: false)
        await model.load()
        #expect(service.readCalls == 0)
    }

    @Test
    func `an answer to an earlier read is dropped once a draft has saved newer pages`() async {
        let model = model()
        let newer = [AgreementPage(id: "new", kind: .photo, byteSize: 9, sha256: "")]
        service.duringRead = { await MainActor.run { model.saved(newer) } }
        await model.load()
        #expect(model.pages == newer)
        #expect(model.phase == .loaded)
    }

    @Test
    func `removing deletes the agreement on the server and shows none kept`() async {
        service.seed(clientID: "client-1", files: [AgreementSample.photo(), AgreementSample.pdf()])
        let model = model()
        await model.load()
        #expect(await model.remove())
        #expect(!model.hasAgreement)
        #expect(service.pages(of: "client-1").isEmpty)
        #expect(service.storedCount(of: "client-1") == 0)
    }

    @Test
    func `a remove that fails keeps the agreement and says why`() async {
        service.seed(clientID: "client-1", files: [AgreementSample.photo()])
        service.removeFailure = FakeClientsService.offline
        let model = model()
        await model.load()
        #expect(await !model.remove())
        #expect(model.hasAgreement)
        #expect(model.removeFailure == "Can't reach Listora. Check that you are online.")
        #expect(!model.isRemoving)
    }

    @Test
    func `nothing is removed where no agreement is kept`() async {
        let model = model()
        await model.load()
        #expect(await !model.remove())
        #expect(service.removeCalls == 0)
    }

    @Test
    func `a draft saved from the page becomes the agreement shown`() async {
        let model = model()
        await model.load()
        let draft = model.draft()
        #expect(!draft.replaces)
        draft.add([AgreementSample.photo()])
        #expect(await draft.save())
        #expect(model.hasAgreement)
        #expect(model.summary == "1 page")
    }

    @Test
    func `the viewer reads the kept pages' files, and the page model holds none`() async {
        let photo = AgreementSample.photo()
        service.seed(clientID: "client-1", files: [photo])
        let model = model()
        await model.load()
        #expect(service.fileReads.isEmpty)
        let viewer = model.viewer()
        await viewer.load()
        #expect(viewer.sheets.map(\.source) == [.photo(photo)])
        #expect(service.fileReads == model.pages.map(\.id))
    }
}
