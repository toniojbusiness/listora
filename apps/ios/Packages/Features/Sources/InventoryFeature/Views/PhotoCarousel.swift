import DesignSystem
import ListoraAPI
import SwiftUI

/// The item's photos, swipeable, cover first, on the item's tag (the item screen hangs it), in a
/// frame three wide by two tall whatever the window's width. Each shows its thumbnail (already
/// cached by the inventory) until its listing size arrives, and all of them are fetched when the
/// screen opens, so a swipe finds the next photo ready.
struct PhotoCarousel: View {
    /// The photo's frame, width over height.
    static let shape: CGFloat = 3 / 2

    let photos: [Components.Schemas.Photo]

    var body: some View {
        if photos.isEmpty {
            PhotoView(url: nil, cornerRadius: Radius.small)
                .frame(height: 200)
        } else {
            TabView {
                ForEach(photos, id: \.id) { photo in
                    PhotoView(
                        url: photo.urls?.listing ?? photo.urls?.thumbnail,
                        preview: photo.urls?.thumbnail,
                        cornerRadius: Radius.small,
                    )
                    .accessibilityLabel("Photo \(photo.position + 1) of \(photos.count)")
                }
            }
            .tabViewStyle(.page(indexDisplayMode: photos.count > 1 ? .automatic : .never))
            // As tall as its width allows, three by two: on an iPhone about the 240 points it
            // always was, and in a wide window still a photo, not a strip across the garment.
            .aspectRatio(Self.shape, contentMode: .fit)
            .task(id: photos.map(\.id)) {
                RemoteImageLoader.shared.prefetch(photos.compactMap { $0.urls.flatMap { URL(string: $0.listing) } })
            }
        }
    }
}

/// The item as a tag: its photos hang on it, its marketplaces hang on the string below, and once
/// it sells it wears the sold stamp, pressed on when it sold while the screen was open.
struct ItemTag: View {
    let item: Item
    let soldWhileOpen: Bool

    var body: some View {
        HangingTag(railOverhang: nil) {
            PhotoCarousel(photos: item.photos)
                .overlay {
                    if item.isSold, let summary = item.saleSummary {
                        SoldStamp(
                            price: Formatting.money(summary.salePrice),
                            marketplace: summary.soldOn.map { Formatting.marketplaceName($0.id) },
                            lands: soldWhileOpen,
                        )
                    }
                }
        }
        // A tag, not a banner: in a wide window (an iPad's) it stops growing and hangs centered.
        .frame(maxWidth: Layout.readableWidth)
        .frame(maxWidth: .infinity)
    }
}
