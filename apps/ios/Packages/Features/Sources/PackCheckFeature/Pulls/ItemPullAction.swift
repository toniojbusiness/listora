import APIClient
import Core
import DesignSystem
import Observation
import SwiftUI

/// One item's place in the pulling stage, for the item's own screen: nothing while the item is
/// not sold and waiting to ship; "I pulled it" to tap once it is pulled from the shelf; and,
/// pulled, that its order is ready, with "Put it back". The words are the server's. The item's
/// screen keeps it while it shows, reads it (``load()``), and draws ``row()`` while ``isShown``.
@MainActor
@Observable
public final class ItemPullModel {
    /// What the server says of the item; `nil` until read, and when it could not be read.
    private(set) var standing: PullScan?
    private(set) var isWorking = false
    private(set) var error: String?

    private let service: any PullService
    private let code: String
    private let feedback: @MainActor (PullScan) -> Void
    /// The key of this screen's "I pulled it" tap, kept for a retry of the same tap.
    private var key: String?

    /// `sku` is the item's system code, as its sticker holds it.
    init(
        sku: String,
        service: any PullService,
        feedback: @escaping @MainActor (PullScan) -> Void = PullFeedback.play,
    ) {
        code = StickerScan.itemCode(sku: sku)
        self.service = service
        self.feedback = feedback
    }

    /// Whether the item's screen shows anything of pulling: only for an item sold and waiting to
    /// ship, pulled or not.
    public var isShown: Bool {
        switch standing?.verdict.value1 {
        case .toPull, .pulled, .alreadyPulled, .putBack: true
        default: false
        }
    }

    /// Reads where the item stands. Only reads; a failure shows nothing, as before pulls.
    public func load() async {
        if let read = try? await service.check(code: code) {
            // "Put back" is what the item's last tap answered; from then on it is to pull again.
            standing = read
        }
    }

    /// "I pulled it": the item is off the shelf for its order.
    func pull() async {
        guard standing?.canPull == true || standing?.verdict.value1 == .putBack, !isWorking else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        let key = key ?? UUID().uuidString
        self.key = key
        do {
            let scan = try await service.pull(code: code, idempotencyKey: key)
            self.key = nil
            standing = scan
            feedback(scan)
        } catch {
            self.error = error.message
        }
    }

    /// "Put it back": the item is to pull again.
    func putBack() async {
        guard let standing, standing.canPutBack, !isWorking,
              let itemID = standing.item?.itemId, let saleID = standing.order?.saleId else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            self.standing = try await service.putBack(saleID: saleID, itemID: itemID)
        } catch {
            self.error = error.message
        }
    }
}

extension ItemPullModel {
    /// What the item's screen shows while ``isShown``: the server's sentence, with "Ready to
    /// pack" or, once pulled, "Put it back".
    public func row() -> some View {
        ItemPullRow(model: self)
    }
}

/// The row the item's screen shows for ``ItemPullModel``.
struct ItemPullRow: View {
    let model: ItemPullModel

    var body: some View {
        if model.isShown, let standing = model.standing {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                Banner(
                    standing.headline,
                    message: standing.detail,
                    tone: StatusTone(standing.tone),
                    identifier: "item.pull.standing",
                )
                if let error = model.error {
                    Banner("That did not go through", message: error, tone: .failed)
                }
                if standing.canPutBack {
                    Button { Task { await model.putBack() } } label: {
                        Label("Put it back", systemImage: "arrow.uturn.backward")
                    }
                    .buttonStyle(ListoraButtonStyle(.secondary))
                    .disabled(model.isWorking)
                    .accessibilityIdentifier("item.pull.putBack")
                } else {
                    Button { Task { await model.pull() } } label: {
                        Label("I pulled it", systemImage: "tray.and.arrow.up")
                    }
                    // Pack, above it, is the order's next step; pulling first is only an aid.
                    .buttonStyle(ListoraButtonStyle(.secondary))
                    .disabled(model.isWorking)
                    .accessibilityIdentifier("item.pull.ready")
                }
            }
        }
    }
}
