import XCTest

@MainActor
extension XCUIScreenshot {
    /// The picture as the seller sees the screen: turned upright when the device is on its side.
    /// A screenshot of the whole screen is the device's own upright picture, so with an iPad on
    /// its side the app shows sideways in it.
    var uprightPNG: Data {
        let orientation = XCUIDevice.shared.orientation
        guard orientation.isLandscape else { return pngRepresentation }
        let source = image
        let size = CGSize(width: source.size.height, height: source.size.width)
        let format = UIGraphicsImageRendererFormat()
        format.scale = source.scale
        return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            context.cgContext.translateBy(x: size.width / 2, y: size.height / 2)
            context.cgContext.rotate(by: orientation == .landscapeLeft ? -.pi / 2 : .pi / 2)
            source.draw(in: CGRect(
                x: -source.size.width / 2,
                y: -source.size.height / 2,
                width: source.size.width,
                height: source.size.height,
            ))
        }
    }
}
