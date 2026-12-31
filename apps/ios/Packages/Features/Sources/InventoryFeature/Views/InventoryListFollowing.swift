import DesignSystem
import SwiftUI


extension View {
    /// Tells the list while this row of `itemID` is on screen, so it loads the next page before
    /// she reaches the end and reads again a part that may have changed since it was read. The
    /// read is the list's own, so it goes on when the row scrolls away.
    func onScreen(in model: InventoryListModel, itemID: String) -> some View {
        onAppear { Task { await model.rowAppeared(itemID) } }
            .onDisappear { model.rowDisappeared(itemID) }
    }
}

extension View {
    /// Reads the list's rows on screen again, in place, when the app comes back to the front
    /// and when what was changing her items without the list's doing ends
    /// (`InventoryEnvironment.isChangingItems`).
    func readsAgain(_ model: InventoryListModel, after isChangingItems: (@MainActor () -> Bool)?) -> some View {
        modifier(ReadsAgain(model: model, isChangingItems: isChangingItems))
    }
}

private struct ReadsAgain: ViewModifier {
    let model: InventoryListModel
    let isChangingItems: (@MainActor () -> Bool)?
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            // Back from the background, where anything may have changed meanwhile.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    Task { await model.refresh() }
                }
            }
            // A check of her shops, an import, or a change this device was making ended.
            .onChange(of: isChangingItems?() ?? false) { _, changing in
                if !changing {
                    Task { await model.refresh() }
                }
            }
    }
}

extension View {
    /// Keeps the scrolled list where the list's model asks (``InventoryScroll``): at the top when
    /// it starts over (another search, filter, or order), where she was when the app starts
    /// again, and where it is when rows are added or removed above it.
    func keepsPlace(in model: InventoryListModel) -> some View {
        modifier(KeepsPlace(model: model))
    }

    /// Tells the list where this row of `itemID` is on screen.
    func reportsPlace(in model: InventoryListModel, itemID: String) -> some View {
        onGeometryChange(for: InventoryScroll.Span.self) { proxy in
            let frame = proxy.frame(in: .scrollView(axis: .vertical))
            return InventoryScroll.Span(top: frame.minY, height: frame.height)
        } action: { span in
            model.scroll.rowMoved(itemID, to: span)
        }
    }
}

private struct KeepsPlace: ViewModifier {
    @MainActor
    private final class Offset {
        var y: CGFloat = 0
    }

    let model: InventoryListModel
    @State private var position = ScrollPosition(idType: String.self, edge: .top)
    /// The last request answered: coming back to the list asks for nothing again.
    @State private var answered = 0
    /// How far the list is scrolled from its top, as `scrollTo(y:)` counts it; kept apart, so scrolling draws nothing
    /// again.
    @State private var offset = Offset()
    /// How much of the list shows between the bars, in points.
    @State private var visibleHeight: CGFloat = 0
    /// The list as the app starts is not drawn until it stands where she was.
    @State private var isPlaced = false

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onScrollGeometryChange(for: String.self) {
                "off \($0.contentOffset.y) in \($0.contentInsets.top) \($0.contentInsets.bottom) cont \($0.containerSize.height) size \($0.contentSize.height)"
            .opacity(isPlaced || !model.scroll.isRestoring ? 1 : 0)
            // The container's size is what shows between the bars: the insets are not in it.
            .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.height } action: { _, height in
                visibleHeight = height
            }
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { _, y in
                offset.y = y
            }
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top <= 1
            } action: { _, isAtTop in
                model.scroll.isAtTop = isAtTop
            }
            .onScrollPhaseChange { _, phase in
                if phase == .idle {
                    model.stoppedScrolling()
                } else {
                    model.scroll.startedScrolling()
                }
            }
            .onChange(of: model.scroll.request, initial: true) { _, request in
                guard let request, request.number != answered else { return }
                placeLog
                    .notice(
                        "ask \(request.number) \(String(describing: request.target), privacy: .public) gaps \(model.scroll.leadingGaps) vis \(visibleHeight) off \(offset.y)",
                show(request.target)
            }
            .task(id: model.scroll.request?.number) {
                guard let request = model.scroll.request, request.number != answered else { return }
                if case let .row(row) = request.target {
                    await settle(row)
                }
                guard !Task.isCancelled else { return }
                answered = request.number
                isPlaced = true
            }
    }

    private func show(_ target: InventoryScroll.Target) {
        switch target {
        case .top: position.scrollTo(edge: .top)
        case let .row(row): position.scrollTo(id: row.itemID, anchor: anchor(for: row.span))
        }
    }

    /// Looks at where the row really came to stand, and corrects it. Rows never drawn yet have
    /// only a guessed height, so the first try can be some rows off, as the app starts most of
    /// all; the bars also take their place only then. It ends when the row stands still where it
    /// should, when it can go no nearer (the end of the list), or when she scrolls.
    private func settle(_ row: InventoryScroll.Row) async {
        var steady = 0
        var last: Double?
        var wentByDistance = false
        defer {
            // Left where it is, as after a scroll of hers: held to a distance, the system moved
            // it when the list was laid out again (back from the background).
            if wentByDistance {
                position = ScrollPosition(idType: String.self)
            }
        }
        for _ in 1 ... Self.mostAttempts {
            try? await Task.sleep(for: .milliseconds(30))
            guard !Task.isCancelled, !model.scroll.isScrolling, steady < Self.steadyLooks else { return }
            let top = model.scroll.top(of: row.itemID)
            if let top, abs(top - row.span.top) <= 1 || top == last {
                steady += 1
                continue
            }
            steady = 0
            last = top
            if let top {
                // The same row asked for again would not move: the rest of the way is a distance.
                position.scrollTo(y: offset.y + top - row.span.top)
                wentByDistance = true
            } else {
                show(.row(row))
            }
        }
    }

    private static let mostAttempts = 25
    private static let steadyLooks = 3

    /// The point of the row and of the screen that meet when the row stands where `span` says.
    private func anchor(for span: InventoryScroll.Span) -> UnitPoint {
        let room = visibleHeight - span.height
        guard abs(room) > 1 else { return .top }
        return UnitPoint(x: 0, y: span.top / room)
    }
}

/// How many items are loaded and how many there are in all for what she is looking at ("120 of
/// 456 items"), under the quick filters, where it stays in sight while the items scroll.
struct LoadedCount: View {
    let model: InventoryListModel

    var body: some View {
        if let label = model.countLabel {
            Text(label)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.xxs)
                .accessibilityIdentifier("inventory.count")
        }
    }
}
