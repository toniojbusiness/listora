import XCTest

@MainActor
extension XCUIElement {
    /// How far apart the lightest and the darkest pixel inside the element are, from 0 (one flat
    /// color: nothing is drawn there) to 1 (black on white). The accessibility tree still names
    /// a text that something is painted over, so only its pixels say whether it shows.
    func contrastInside() -> Double {
        guard let image = screenshot().image.cgImage else { return 0 }
        let width = image.width
        let height = image.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let drawn = pixels.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(
                data: bytes.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue,
            ) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard drawn else { return 0 }
        var darkest = 255.0
        var lightest = 0.0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            let luminance = 0.2126 * Double(pixels[index]) + 0.7152 * Double(pixels[index + 1])
                + 0.0722 * Double(pixels[index + 2])
            darkest = min(darkest, luminance)
            lightest = max(lightest, luminance)
        }
        return (lightest - darkest) / 255
    }
}
