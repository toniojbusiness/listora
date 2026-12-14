import Foundation

/// What the seller calls the device the app runs on, for words only: "Saved on this iPad." The
/// app runs on both, and a sentence that said "this iPhone" on an iPad read as a mistake. The
/// layout never asks: it follows its window's width (`ShellLayout` in AppFeature).
public enum ThisDevice {
    /// "iPad" on an iPad, "iPhone" on anything else.
    public static let name = name(forModel: model)

    /// The name for a hardware model as the system identifies it ("iPad13,18", "iPhone17,3").
    public static func name(forModel model: String) -> String {
        model.hasPrefix("iPad") ? "iPad" : "iPhone"
    }

    /// The device's model identifier; the simulated device's in a simulator.
    private static var model: String {
        #if targetEnvironment(simulator)
            ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? ""
        #else
            var size = 0
            sysctlbyname("hw.machine", nil, &size, nil, 0)
            guard size > 0 else { return "" }
            var characters = [CChar](repeating: 0, count: size)
            sysctlbyname("hw.machine", &characters, &size, nil, 0)
            return String(cString: characters)
        #endif
    }
}
