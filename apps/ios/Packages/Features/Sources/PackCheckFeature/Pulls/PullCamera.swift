import Core
import SwiftUI

/// The camera of Pull items: the app's one scanner (``ScannerPane``), kept reading, so every
/// sticker that comes into view is handed on and the seller walks the shelves without tapping.
/// In UI tests the scripted codes stand in for it, one per tap of Scan. A sticker held in front
/// of the camera is one scan; the model also waits a moment before taking the same code again.
struct PullCamera: View {
    /// How tall the camera stands on Pull items.
    static let height: CGFloat = 240

    let source: ScanSource
    let onCode: @MainActor (String) -> Void

    var body: some View {
        ScannerPane(
            source: source,
            withoutCamera: "You can type the code under the camera.",
            keepsReading: true,
        ) { code in
            // An item's sticker goes on as `LISTORA:<SKU>`, whichever of its two forms it holds.
            onCode(StickerScan.itemCode(scanned: code))
        }
        .frame(height: Self.height)
    }
}
