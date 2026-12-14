import DesignSystem
import SwiftUI
import UIKit

/// A kept agreement, full screen: one page at a time, swiped through, each to pinch or
/// double-tap larger. The pages are drawn as pictures; nothing here lets their text be selected,
/// copied, or recognized, and nothing is kept once the screen closes.
struct AgreementViewerView: View {
    let model: AgreementViewerModel
    @State private var shown: AgreementSheet.ID?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            Palette.mediaBackground.color.ignoresSafeArea()
            content
        }
        .safeAreaInset(edge: .top, spacing: 0) { bar }
        .task {
            await model.load()
        }
        // The pages are paper on a dark screen in either appearance.
        .environment(\.colorScheme, .dark)
        .statusBarHidden()
    }

    private var bar: some View {
        ZStack {
            Text(title)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.onMedia)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("agreement.viewer.title")
            HStack {
                Spacer()
                Button("Done") { dismiss() }
                    .font(Typography.headline)
                    .foregroundStyle(Palette.onMedia)
                    .frame(minWidth: Layout.minimumTapTarget, minHeight: Layout.minimumTapTarget)
                    .contentShape(Rectangle())
                    .accessibilityIdentifier("agreement.viewer.done")
            }
        }
        .padding(.horizontal, Spacing.md)
        .background(Palette.mediaBackground.color.opacity(0.85))
    }

    /// "Page 2 of 5" once the pages are read.
    private var title: String {
        guard model.phase == .loaded, !model.sheets.isEmpty else { return "Signed agreement" }
        let index = model.sheets.firstIndex { $0.id == shown } ?? 0
        return "Page \(index + 1) of \(model.sheets.count)"
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            VStack(spacing: Spacing.sm) {
                BrandSpinner(color: Palette.onMedia)
                Text("Getting the agreement")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.onMedia)
            }
            .accessibilityElement(children: .combine)
        case let .failed(message):
            VStack(spacing: Spacing.md) {
                Text("Couldn't open the agreement")
                    .font(Typography.title3)
                    .foregroundStyle(Palette.onMedia)
                Text(message)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.onMedia)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("agreement.viewer.failure")
                Button("Try again") {
                    Task { await model.load() }
                }
                .buttonStyle(.listora(.secondary, size: .compact))
                .accessibilityIdentifier("agreement.viewer.retry")
            }
            .padding(Spacing.lg)
            .frame(maxWidth: Layout.readableWidth)
        case .loaded:
            TabView(selection: $shown) {
                ForEach(Array(model.sheets.enumerated()), id: \.element.id) { index, sheet in
                    AgreementSheetView(sheet: sheet, number: index + 1, count: model.sheets.count)
                        .tag(Optional(sheet.id))
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .onAppear {
                shown = shown ?? model.sheets.first?.id
            }
        }
    }
}

/// One page, drawn when it comes on screen and let go of when it leaves.
private struct AgreementSheetView: View {
    let sheet: AgreementSheet
    let number: Int
    let count: Int
    @State private var picture: Drawn = .drawing

    private enum Drawn {
        case drawing
        case image(UIImage)
        case unreadable
    }

    var body: some View {
        Group {
            switch picture {
            case .drawing:
                BrandSpinner(color: Palette.onMedia)
            case let .image(image):
                ZoomableImage(image: image)
                    .accessibilityElement()
                    .accessibilityLabel("Signed agreement, page \(number) of \(count)")
                    .accessibilityAddTraits(.isImage)
                    .accessibilityIdentifier("agreement.viewer.page.\(number)")
            case .unreadable:
                Text("This page can't be shown here. It is still kept, and is in your locked backup.")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.onMedia)
                    .multilineTextAlignment(.center)
                    .padding(Spacing.lg)
                    .frame(maxWidth: Layout.readableWidth)
                    .accessibilityIdentifier("agreement.viewer.unreadable.\(number)")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: sheet.id) {
            let source = sheet.source
            // Decoding a photo or drawing a PDF page takes a moment: off the main thread.
            let image = await Task.detached(priority: .userInitiated) {
                AgreementRendering
                    .image(of: source, maxPixels: AgreementRendering.viewerPixels)
                    .map { UIImage(cgImage: $0) }
            }.value
            guard !Task.isCancelled else { return }
            picture = image.map(Drawn.image) ?? .unreadable
        }
        .onDisappear {
            picture = .drawing
        }
    }
}

/// A picture that fits the screen, pinches up to five times larger, and zooms on a double tap.
private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> UIScrollView {
        let scroll = UIScrollView()
        scroll.delegate = context.coordinator
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 5
        scroll.bouncesZoom = true
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.backgroundColor = .clear

        let picture = context.coordinator.picture
        picture.contentMode = .scaleAspectFit
        picture.image = image
        picture.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(picture)
        NSLayoutConstraint.activate([
            picture.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            picture.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            picture.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            picture.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            picture.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            picture.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
        ])

        let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTapped))
        doubleTap.numberOfTapsRequired = 2
        scroll.addGestureRecognizer(doubleTap)
        return scroll
    }

    func updateUIView(_ scroll: UIScrollView, context: Context) {
        guard context.coordinator.picture.image !== image else { return }
        context.coordinator.picture.image = image
        scroll.zoomScale = 1
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        let picture = UIImageView()

        func viewForZooming(in _: UIScrollView) -> UIView? {
            picture
        }

        @objc
        func doubleTapped(_ tap: UITapGestureRecognizer) {
            guard let scroll = tap.view as? UIScrollView else { return }
            if scroll.zoomScale > 1 {
                scroll.setZoomScale(1, animated: true)
                return
            }
            let scale: CGFloat = 2.5
            let point = tap.location(in: picture)
            let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
            let origin = CGPoint(x: point.x - size.width / 2, y: point.y - size.height / 2)
            scroll.zoom(to: CGRect(origin: origin, size: size), animated: true)
        }
    }
}
