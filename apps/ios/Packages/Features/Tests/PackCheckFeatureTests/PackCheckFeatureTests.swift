import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
import UIKit
@testable import PackCheckFeature

@MainActor
struct PackSessionModelTests {
    @Test func `the order's own label is green and packs`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(orders: [order("sale-a", title: "tee")], service: service)
        await model.scannedLabel(DoublePrint.labelA)
        guard case let .verdict(result, _) = model.stage else { Issue.record("no verdict"); return }
        #expect(result.verdict.value1 == .match)
        #expect(result.canPack)
        await model.pack()
        #expect(model.stage == .packed)
        #expect(model.current?.pack != nil)
        #expect(await service.packCalls.map(\.saleID) == ["sale-a"])
    }

    @Test func `an order packs with nothing scanned, and the session goes on`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(
            orders: [order("sale-a", title: "tee"), order("sale-b", title: "dress")],
            service: service,
        )
        await model.packWithoutScanning()
        #expect(model.stage == .packed)
        #expect(await service.handPacks == ["sale-a"])
        #expect(await service.packCalls.isEmpty)
        model.next()
        #expect(model.current?.saleId == "sale-b")
        #expect(model.unpacked.map(\.saleId) == ["sale-b"])
    }

    @Test func `another order's label is a red stop and never packs`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(orders: [order("sale-a", title: "tee")], service: service)
        await model.scannedLabel(DoublePrint.labelB)
        guard case let .verdict(result, _) = model.stage else { Issue.record("no verdict"); return }
        #expect(result.verdict.value1 == .wrongOrder)
        #expect(!result.canPack)
        await model.pack()
        #expect(await service.packCalls.isEmpty)
    }

    @Test func `a double-printed label is caught on the second package`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(
            orders: [order("sale-a", title: "tee"), order("sale-b", title: "dress")],
            service: service,
        )
        await model.scannedLabel(DoublePrint.labelA)
        await model.pack()
        model.next()
        #expect(model.current?.saleId == "sale-b")
        #expect(model.progress == "Order 2 of 2")
        await model.scannedLabel(DoublePrint.labelACopy)
        guard case let .verdict(result, _) = model.stage else { Issue.record("no verdict"); return }
        #expect(result.verdict.value1 == .alreadyPacked)
        #expect(!result.canPack)
        // The right label still packs it.
        model.scanAgain()
        await model.scannedLabel(DoublePrint.labelB)
        await model.pack()
        #expect(await service.packCalls.map(\.saleID) == ["sale-a", "sale-b"])
    }

    @Test func `the end of a session names the orders still not packed`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(
            orders: [order("sale-a", title: "tee"), order("sale-b", title: "dress")],
            service: service,
        )
        await model.scannedLabel(DoublePrint.labelA)
        await model.pack()
        model.next()
        model.skip()
        #expect(model.stage == .finished)
        #expect(model.unpacked.map(\.saleId) == ["sale-b"])
    }

    @Test func `a retried pack keeps its idempotency key`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(orders: [order("sale-a", title: "tee")], service: service)
        await model.scannedLabel(DoublePrint.labelA)
        await model.pack()
        await model.unpack()
        await model.scannedLabel(DoublePrint.labelA)
        await model.pack()
        let keys = await service.packCalls.map(\.key)
        #expect(keys.count == 2)
        #expect(keys[0] == keys[1])
    }

    @Test func `the sticker scanned with the label goes with the pack`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(orders: [order("sale-a", title: "tee")], service: service)
        await model.scannedLabel(DoublePrint.labelA)
        await model.scannedSticker("LISTORA:AJ-000184")
        await model.pack()
        #expect(await service.packCalls.first?.sticker == "LISTORA:AJ-000184")
    }

    @Test func `the package photo is kept with the order`() async throws {
        let service = FakePackService()
        let model = try PackSessionModel(orders: [order("sale-a", title: "tee")], service: service)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 10)).image { _ in }
        await model.savePhoto(image)
        #expect(await service.photos == ["sale-a"])
        #expect(model.photoError == nil)
    }
}

@MainActor
struct PackOrdersModelTests {
    @Test func `opening the list asks for the missing labels and runs the phone's reads`() async {
        let service = FakePackService()
        var ran = 0
        let model = PackOrdersModel(service: service, runPhoneWork: { ran += 1 }, pause: { _ in })
        await model.refresh()
        #expect(model.phase == .loaded)
        #expect(model.unpacked.count == 2)
        #expect(await service.refreshes == 1)
        #expect(ran == 1)
        #expect(model.readingLabels == 0)
    }

    @Test func `signed out it never calls the server`() async {
        let service = FakePackService()
        let model = PackOrdersModel(service: service, isSignedIn: { false })
        await model.refresh()
        #expect(model.phase == .signedOut)
        #expect(await service.refreshes == 0)
    }
}

@MainActor
struct PackCheckSettingsModelTests {
    @Test func `it is off until turned on, and remembers it`() async throws {
        let defaults = try #require(UserDefaults(suiteName: "pack-settings-\(UUID().uuidString)"))
        let service = FakePackService()
        var ran = 0
        let model = PackCheckSettingsModel(service: service, defaults: defaults, onEnabled: { ran += 1 })
        await model.load()
        #expect(!model.isEnabled)
        await model.setEnabled(true)
        #expect(model.isEnabled)
        #expect(ran == 1)
        #expect(PackCheckSettingsModel(service: service, defaults: defaults).isEnabled)
    }

    @Test func `a failed save stays off and says why`() async throws {
        let defaults = try #require(UserDefaults(suiteName: "pack-settings-\(UUID().uuidString)"))
        let service = FakePackService()
        await service.setFailSave(true)
        let model = PackCheckSettingsModel(service: service, defaults: defaults)
        await model.setEnabled(true)
        #expect(!model.isEnabled)
        #expect(model.saveError != nil)
    }
}

@MainActor
struct StickerTests {
    @Test func `a sticker's QR code holds the link that names its SKU`() throws {
        let request = StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12")
        #expect(request.code == "listora://item/AJ-000184")
        let image = try #require(StickerSheet.qrImage(request.code, side: 72))
        let detector = try #require(CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: nil))
        let features = try detector.features(in: #require(CIImage(image: image)))
        #expect((features.first as? CIQRCodeFeature)?.messageString == "listora://item/AJ-000184")
    }

    @Test(arguments: StickerFormat.allCases)
    func `every format prints a PDF`(format: StickerFormat) {
        let request = StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12")
        let pdf = StickerSheet.pdf(Array(repeating: request, count: 31), format: format)
        #expect(pdf.starts(with: Data("%PDF".utf8)))
    }

    @Test func `a packing slip prints`() {
        let slip = PackingSlip(
            buyerFirstName: "Sarah",
            orderNumber: "m61572195470",
            marketplace: "Mercari",
            items: [.init(title: "Nike sports bra", clientCode: nil, photo: nil)],
        )
        #expect(slip.pdf(format: .label4x6).starts(with: Data("%PDF".utf8)))
    }

    @Test func `the package photo leaves without its metadata, at most 1600 pixels`() throws {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 2400, height: 1200)).image { _ in }
        let jpeg = try #require(PackPhoto.jpeg(from: image))
        let source = try #require(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let properties = try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        #expect(properties[kCGImagePropertyGPSDictionary] == nil)
        #expect((properties[kCGImagePropertyPixelWidth] as? Int) == 1600)
    }
}
