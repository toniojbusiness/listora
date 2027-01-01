import APIClient
import Core
import DesignSystem
import Foundation
import Observation

/// Scan a sticker (docs/features/pack-check.md): what a scanned code is, and the item or the bin
/// it names. It only reads: nothing about the item, the bin, or a listing changes.
@MainActor
@Observable
final class StickerLookupModel {
    /// What a sticker named, opened on the scanner's own navigation stack.
    enum Found: Hashable, Sendable {
        case item(id: String)
        case bin(id: String)
    }

    /// Why a scan opened nothing, in the seller's words.
    struct Problem: Equatable, Sendable {
        var title: String
        var message: String
        /// Listora could not answer, so the same sticker is worth another scan.
        var isFailure = false
    }

    enum Phase: Equatable, Sendable {
        case scanning
        /// Finding what the sticker names, and while its screen is open.
        case looking
        case problem(Problem)
    }

    /// The item with this system code; nil when the account has none.
    typealias FindItem = @MainActor (_ sku: String) async throws(APIFailure) -> String?

    static let explainedKey = "packCheck.stickerScan.explained"

    private(set) var phase: Phase = .scanning
    var path: [Found] = []
    /// Counts the cameras: each reads one code, so the next scan starts a new one.
    private(set) var round = 0
    /// What an item's sticker is for, shown until the seller has read it once.
    private(set) var explainsSticker: Bool
    private let bins: any BinsService
    private let findItem: FindItem
    private let isSignedIn: @MainActor () -> Bool
    private let defaults: UserDefaults

    init(
        bins: any BinsService,
        findItem: @escaping FindItem,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        defaults: UserDefaults = .standard,
    ) {
        self.bins = bins
        self.findItem = findItem
        self.isSignedIn = isSignedIn
        self.defaults = defaults
        explainsSticker = !defaults.bool(forKey: Self.explainedKey)
    }

    /// The camera read a code.
    func scanned(_ text: String) async {
        await open(StickerScan(text))
    }

    /// Opens what the scan names, or says why it can't.
    func open(_ scan: StickerScan) async {
        guard phase != .looking else { return }
        if case let .other(read) = scan {
            stop(.notASticker(read))
            return
        }
        guard isSignedIn() else {
            stop(.signedOut)
            return
        }
        phase = .looking
        do {
            switch scan {
            case let .item(sku):
                if let id = try await findItem(sku) {
                    show(.item(id: id))
                } else {
                    stop(.noItem)
                }
            case let .bin(code):
                if let bin = try await bins.bins().bins.first(where: { BinCode.normalized($0.code) == code }) {
                    show(.bin(id: bin.id))
                } else {
                    stop(.noBin(code))
                }
            case .other:
                break
            }
        } catch {
            stop(.failed(error.message))
        }
    }

    /// Back at the camera, for the next sticker.
    func scanAgain() {
        phase = .scanning
        round += 1
    }

    /// The seller read what the sticker is for; it is not shown again.
    func gotIt() {
        defaults.set(true, forKey: Self.explainedKey)
        explainsSticker = false
    }

    private func show(_ found: Found) {
        Haptics.play(.success)
        path = [found]
    }

    private func stop(_ problem: Problem) {
        Haptics.play(problem.isFailure ? .failure : .warning)
        phase = .problem(problem)
    }
}

extension StickerLookupModel.Problem {
    /// A shipping label, another app's code, or a web address: what it read, cut short.
    static func notASticker(_ read: String) -> Self {
        let shown = read.count > 60 ? read.prefix(60) + "..." : Substring(read)
        return Self(
            title: "That is not a Listora sticker",
            message: read.isEmpty
                ? "Listora stickers are the ones you print from an item's screen or a bin's screen."
                : "It reads \"\(shown)\". Listora stickers are the ones you print from an item's screen "
                + "or a bin's screen.",
        )
    }

    static let noItem = Self(
        title: "Listora has no item for this sticker",
        message: "The item may have been deleted from Listora, or the sticker was printed from another "
            + "Listora account.",
    )

    static func noBin(_ code: String) -> Self {
        Self(
            title: "Listora has no bin \(code)",
            message: "The bin may have been deleted or given another code, or the sticker was printed from "
                + "another Listora account.",
        )
    }

    static let signedOut = Self(
        title: "Sign in to open what a sticker names",
        message: "Close this, sign in to Listora, then scan the sticker again.",
    )

    static func failed(_ message: String) -> Self {
        Self(title: "Listora could not look that sticker up", message: message, isFailure: true)
    }
}
