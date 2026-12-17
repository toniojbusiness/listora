import APIClient
import DesignSystem
import Foundation
import Observation

/// Pull items (docs/features/pack-check.md, "Pulling"): at the shelf the seller scans an item's
/// sticker, or types its code, and the server says at once whether it sold and waits to ship.
/// When it does the item is marked pulled, and the screen stays open for the next scan. The To
/// pull list under the camera counts down. The last pull can be put back with one tap. Nothing
/// here changes a listing, a sale, or anything on a shop.
@MainActor
@Observable
final class PullItemsModel {
    enum Phase: Equatable {
        case loading
        case loaded
        case signedOut
        case failed(message: String)
    }

    private(set) var phase: Phase = .loading
    /// The sold items still on the shelf, by bin, in the server's order and words.
    private(set) var list: PullList?
    /// What the last scan meant, shown large until the next one.
    private(set) var answer: PullScan?
    /// A scan is on its way to the server.
    private(set) var isChecking = false
    private(set) var isPuttingBack = false
    /// The last call's failure, safe to show, and the code to send again.
    private(set) var error: String?
    private(set) var failedCode: String?

    private let service: any PullService
    private let isSignedIn: @MainActor () -> Bool
    /// The tone and the tap a verdict is heard and felt by; tests record them.
    private let feedback: @MainActor (PullScan) -> Void
    private let now: @MainActor () -> Date
    /// One `Idempotency-Key` per scan of a code, kept until that scan is answered, so a retry
    /// after a failure is the same scan.
    private var keys: [String: String] = [:]
    /// The code answered last and when: the camera keeps seeing a sticker held in front of it.
    private var lastScan: (code: String, at: Date)?
    /// How long the same sticker in front of the camera is not a new scan.
    static let sameCodePause: TimeInterval = 3

    init(
        service: any PullService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        feedback: @escaping @MainActor (PullScan) -> Void = PullFeedback.play,
        now: @escaping @MainActor () -> Date = { Date() },
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.feedback = feedback
        self.now = now
    }

    /// Whether Pack check is on; off, the screen says so and how to turn it on.
    var isOff: Bool {
        list?.enabled == false
    }

    /// Reads the To pull list. A read that fails after one that worked keeps what it shows.
    func load() async {
        guard isSignedIn() else {
            phase = .signedOut
            return
        }
        if list == nil {
            phase = .loading
        }
        do {
            list = try await service.list()
            phase = .loaded
        } catch {
            if error.isUnauthenticated {
                phase = .signedOut
            } else if list == nil {
                phase = .failed(message: error.message)
            }
        }
    }

    /// The camera read a code, or the seller typed one.
    func scanned(_ raw: String) async {
        let code = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty, !isChecking else { return }
        if let lastScan, lastScan.code == code, now().timeIntervalSince(lastScan.at) < Self.sameCodePause {
            return
        }
        await send(code)
    }

    /// Sends the scan that failed again, as the same scan.
    func retry() async {
        guard let failedCode, !isChecking else { return }
        await send(failedCode)
    }

    private func send(_ code: String) async {
        isChecking = true
        error = nil
        failedCode = nil
        defer { isChecking = false }
        let key = keys[code] ?? UUID().uuidString
        keys[code] = key
        do {
            let scan = try await service.pull(code: code, idempotencyKey: key)
            keys[code] = nil
            lastScan = (code, now())
            answer = scan
            feedback(scan)
            await load()
        } catch {
            self.error = error.message
            failedCode = code
        }
    }

    /// "Put it back": undoes the pull the last scan made (or found), so the item is to pull again.
    func putBack() async {
        guard let answer, answer.canPutBack, !isPuttingBack,
              let itemID = answer.item?.itemId, let saleID = answer.order?.saleId else { return }
        isPuttingBack = true
        error = nil
        defer { isPuttingBack = false }
        do {
            let undone = try await service.putBack(saleID: saleID, itemID: itemID)
            // The same sticker scanned again right away is a new pull, not the camera lingering.
            lastScan = nil
            self.answer = undone
            feedback(undone)
            await load()
        } catch {
            self.error = error.message
        }
    }
}
