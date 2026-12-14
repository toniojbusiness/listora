import Core
import Testing

@Suite("What the seller calls the device the app runs on")
struct ThisDeviceTests {
    @Test
    func `an iPad is an iPad, and anything else an iPhone`() {
        #expect(ThisDevice.name(forModel: "iPad13,18") == "iPad")
        #expect(ThisDevice.name(forModel: "iPhone17,3") == "iPhone")
        // A model the app has no word for (a Mac running the tests) reads as it always did.
        #expect(ThisDevice.name(forModel: "arm64") == "iPhone")
        #expect(ThisDevice.name(forModel: "") == "iPhone")
    }

    @Test
    func `the device's own name is one of the two`() {
        #expect(["iPhone", "iPad"].contains(ThisDevice.name))
    }
}
