import Core
import DesignSystem
import SwiftUI
import UIKit
import VisionKit

/// The camera of Pull items: it stays open and hands on every sticker it reads, one after
/// another, so the seller walks the shelves without tapping. Asks for the camera with plain
/// words first, like the packing table's scanner; in UI tests the scripted codes stand in for it,
/// one per tap of Scan.
struct PullCamera: View {
    let source: ScanSource
    let onCode: @MainActor (String) -> Void
    @State private var access: CameraAccess = .unknown

    var body: some View {
        pane
            .frame(maxWidth: .infinity)
            .frame(height: 240)
            .background(Palette.mediaBackground)
            .clipShape(RoundedRectangle(cornerRadius: Radius.large))
            .task { access = CameraAccess.current }
    }

    @ViewBuilder
    private var pane: some View {
        switch source {
        case let .scripted(scans):
            VStack(spacing: Spacing.md) {
                Image(systemName: "qrcode.viewfinder")
                    .font(.system(size: 64))
                    .foregroundStyle(Palette.onMedia)
                    .accessibilityHidden(true)
                Button("Scan") {
                    if let code = scans.next() {
                        onCode(code)
                    }
                }
                .buttonStyle(ListoraButtonStyle(.primary, size: .compact))
                .accessibilityIdentifier("scanner.scan")
            }
        case .camera:
            switch access {
            case .unknown:
                message(
                    "Listora reads each sticker with your camera. It doesn't take or keep a picture.",
                    systemImage: "camera.viewfinder",
                ) {
                    Button("Use the camera") {
                        Task { access = await CameraAccess.request() }
                    }
                    .buttonStyle(ListoraButtonStyle(.primary, size: .compact))
                    .accessibilityIdentifier("scanner.allowCamera")
                }
            case .granted where DataScannerViewController.isSupported && DataScannerViewController.isAvailable:
                StickerCamera(onCode: onCode)
                    .accessibilityLabel("Camera, looking for an item's sticker")
            case .granted:
                message(
                    "This \(ThisDevice.name) can't scan stickers here. Type the code under the camera.",
                    systemImage: "camera.badge.ellipsis",
                ) { EmptyView() }
            case .denied:
                message(
                    "The camera is off for Listora. Turn it on in Settings, or type the code under the camera.",
                    systemImage: "camera.badge.ellipsis",
                ) {
                    if let settings = URL(string: UIApplication.openSettingsURLString) {
                        Link("Open Settings", destination: settings)
                            .font(Typography.headline)
                            .foregroundStyle(Palette.onMedia)
                    }
                }
            }
        }
    }

    private func message(
        _ text: String,
        systemImage: String,
        @ViewBuilder action: () -> some View,
    ) -> some View {
        VStack(spacing: Spacing.sm) {
            Image(systemName: systemImage)
                .font(.system(size: 40))
                .foregroundStyle(Palette.onMedia)
                .accessibilityHidden(true)
            Text(text)
                .font(Typography.body)
                .foregroundStyle(Palette.onMedia)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            action()
        }
        .padding(Spacing.lg)
    }
}

/// VisionKit's live scanner, kept running: every barcode that comes into view is handed on. A
/// sticker held in front of it is one scan; it is a new one once it left the picture and came
/// back (the model also waits a moment before taking the same code again).
private struct StickerCamera: UIViewControllerRepresentable {
    let onCode: @MainActor (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr, .code128, .dataMatrix, .code39])],
            qualityLevel: .accurate,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isHighlightingEnabled: true,
        )
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_: DataScannerViewController, context _: Context) {}

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator _: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onCode: onCode)
    }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        private let onCode: @MainActor (String) -> Void

        init(onCode: @escaping @MainActor (String) -> Void) {
            self.onCode = onCode
        }

        func dataScanner(_: DataScannerViewController, didAdd items: [RecognizedItem], allItems _: [RecognizedItem]) {
            for item in items {
                if case let .barcode(barcode) = item, let payload = barcode.payloadStringValue, !payload.isEmpty {
                    onCode(payload)
                }
            }
        }
    }
}
