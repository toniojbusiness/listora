import Core
import Testing

/// Invented listings only: never a real shop's text.
struct MeasurementCopyTests {
    private static let pitToPit = ItemMeasurement(name: "pit_to_pit", value: 21, unit: .inches)
    private static let length = ItemMeasurement(name: "length", value: 27.5, unit: .inches)

    private static let defaultStyle = """
    Such a cute vintage flannel! Soft cotton with a relaxed fit.

    • Brand: Acme Outfitters
    • Size: Medium
    • Color: Red plaid

    Please review photos for overall condition and normal signs of wear.
    """

    @Test
    func `writes each measurement as a spec line right under the size, with the list's bullet`() {
        let written = MeasurementCopy.written([Self.pitToPit, Self.length], into: Self.defaultStyle)
        #expect(written == """
        Such a cute vintage flannel! Soft cotton with a relaxed fit.

        • Brand: Acme Outfitters
        • Size: Medium
        • Pit to pit: 21"
        • Length: 27.5"
        • Color: Red plaid

        Please review photos for overall condition and normal signs of wear.
        """)
    }

    @Test
    func `a list with no size line gets the measurements after its last line, as before`() {
        let noSize = "Great jeans.\n• Brand: Acme\n• Color: Indigo\n\nWorn twice."
        #expect(MeasurementCopy.written([Self.pitToPit], into: noSize)
            == "Great jeans.\n• Brand: Acme\n• Color: Indigo\n• Pit to pit: 21\"\n\nWorn twice.")
        // A sentence that only mentions the size is no size line, and neither is another detail.
        let mentioned = "Runs a size small.\n• Brand: Acme\n• Sizing: runs small\n• Color: Indigo"
        #expect(MeasurementCopy.written([Self.pitToPit], into: mentioned) == mentioned + "\n• Pit to pit: 21\"")
    }

    @Test
    func `the size line is found however a layout labels it`() {
        for size in ["- Size: 32", "* size: 32", "• Tagged size: 32", "• SIZE : 32"] {
            let layout = "Great jeans.\n\(size)\n\(size.prefix(1)) Color: Indigo"
            let lines = MeasurementCopy.written([Self.pitToPit], into: layout).components(separatedBy: "\n")
            #expect(lines.count == 4, "\(size)")
            #expect(lines[1] == size, "\(size)")
            #expect(lines[2].hasSuffix("Pit to pit: 21\""), "\(size): \(lines)")
        }
    }

    @Test
    func `writing again replaces the lines it wrote, and no measurements removes them`() {
        let first = MeasurementCopy.written([Self.pitToPit, Self.length], into: Self.defaultStyle)
        let changed = ItemMeasurement(name: "pit_to_pit", value: 22.25, unit: .inches)
        let second = MeasurementCopy.written([changed], into: first)
        #expect(second.contains("• Pit to pit: 22.25\""))
        #expect(!second.contains("21\""), "the old value is gone")
        #expect(!second.contains("Length:"), "a cleared measurement's line is gone")
        #expect(second.components(separatedBy: "Pit to pit").count == 2, "written once")
        #expect(MeasurementCopy.written([], into: first) == Self.defaultStyle)
    }

    @Test
    func `follows a seller's own bullet, and adds its own lines to a description without bullets`() {
        let dashes = "Great jeans.\n- Brand: Acme\n- Size: 32"
        #expect(MeasurementCopy.written([Self.pitToPit], into: dashes) == dashes + "\n- Pit to pit: 21\"")
        let plain = "Great jeans, barely worn.\n\n"
        #expect(MeasurementCopy
            .written([Self.pitToPit], into: plain) == "Great jeans, barely worn.\n\nPit to pit: 21\"")
        #expect(MeasurementCopy.written([Self.pitToPit], into: "") == "Pit to pit: 21\"")
    }

    @Test
    func `replaces a measurement the seller typed in, and keeps other details that share a word`() {
        let typed = "Nice.\n• Waist: about 30 inches flat\n• Rise: High rise"
        let waist = ItemMeasurement(name: "waist", value: 15, unit: .inches)
        #expect(MeasurementCopy.written([waist], into: typed) == "Nice.\n• Rise: High rise\n• Waist: 15\"")
    }

    @Test
    func `leaves a description without measurements exactly as it is`() {
        let untouched = "  Spacing kept.\n\n\n• Brand: Acme  "
        #expect(MeasurementCopy.written([], into: untouched) == untouched)
    }

    @Test
    func `writes Depop's, Poshmark's, and Vinted's copy, in centimeters when measured in them`() {
        let copy = ListingCopy(title: "Flannel", description: "Cozy.", hashtags: ["flannel"])
        let centimeters = ItemMeasurement(name: "pit_to_pit", value: 53, unit: .centimeters)
        #expect(MeasurementCopy.marketplaces == ["depop", "poshmark", "vinted"])
        for marketplace in ["depop", "poshmark", "vinted"] {
            let written = MeasurementCopy.applying([centimeters], to: copy, marketplace: marketplace)
            #expect(written.description == "Cozy.\n\nPit to pit: 53 cm", "\(marketplace)")
            #expect(written.title == "Flannel")
            #expect(written.hashtags == ["flannel"])
        }
        for marketplace in ["ebay", "mercari"] {
            #expect(MeasurementCopy.applying([centimeters], to: copy, marketplace: marketplace) == copy)
        }
    }

    /// A seller's layout as Poshmark and Vinted take it: the paragraph, the details list, and the
    /// three hashtags on the description's last line (neither site has a field for them).
    private static let layoutWithHashtags = """
    A relaxed flannel in a soft red plaid. It has a point collar and two chest pockets.

    • Brand: Acme Outfitters
    • Size: Medium
    • Material: 100% cotton
    • Condition: Preowned, with light fading at the cuffs

    #acmeoutfitters #flannel #casual
    """

    @Test
    func `writes the measurements under the size of a layout's details list, and leaves the hashtags last`() {
        let written = MeasurementCopy.written([Self.pitToPit, Self.length], into: Self.layoutWithHashtags)
        #expect(written == """
        A relaxed flannel in a soft red plaid. It has a point collar and two chest pockets.

        • Brand: Acme Outfitters
        • Size: Medium
        • Pit to pit: 21"
        • Length: 27.5"
        • Material: 100% cotton
        • Condition: Preowned, with light fading at the cuffs

        #acmeoutfitters #flannel #casual
        """)
        // Changing one rewrites its line, and clearing them all gives the layout back.
        let changed = ItemMeasurement(name: "length", value: 28, unit: .inches)
        let again = MeasurementCopy.written([Self.pitToPit, changed], into: written)
        #expect(again == written.replacingOccurrences(of: "27.5\"", with: "28\""))
        #expect(MeasurementCopy.written([], into: again) == Self.layoutWithHashtags)
    }

    @Test
    func `keeps the hashtags a description without bullets ends with as its last line`() {
        let plain = "A relaxed flannel in a soft red plaid.\n\n#acmeoutfitters #flannel #casual"
        let written = MeasurementCopy.written([Self.pitToPit, Self.length], into: plain)
        #expect(written == """
        A relaxed flannel in a soft red plaid.

        Pit to pit: 21"
        Length: 27.5"

        #acmeoutfitters #flannel #casual
        """)
        #expect(MeasurementCopy.written([Self.pitToPit, Self.length], into: written) == written, "written once")
        #expect(MeasurementCopy.written([], into: written) == plain)
        // Hashtags alone, and a word with a # in a sentence, are told apart.
        let line = "Pit to pit: 21\""
        #expect(MeasurementCopy.written([Self.pitToPit], into: "#flannel #plaid") == "\(line)\n\n#flannel #plaid")
        #expect(MeasurementCopy.written([Self.pitToPit], into: "Our #1 flannel.") == "Our #1 flannel.\n\n\(line)")
    }

    @Test
    func `the longest measurement lines take no more room than the analysis leaves for them`() {
        // `MEASUREMENT_LINES_RESERVE` in @listora/analysis: five lines of "\n• Pit to pit: 999.99 cm".
        let reserve = 5 * "\n• Pit to pit: 999.99 cm".count
        let all = MeasurementKind.allCases.map {
            ItemMeasurement(name: $0.rawValue, value: 999.99, unit: .centimeters)
        }
        let written = MeasurementCopy.written(all, into: Self.layoutWithHashtags)
        #expect(all.count == 5)
        #expect(written.utf16.count - Self.layoutWithHashtags.utf16.count <= reserve)
    }

    @Test
    func `asks only for the measurements that fit the category`() {
        #expect(MeasurementKind.fitting(category: "clothing/tops/t_shirts") == [.pitToPit, .length])
        #expect(MeasurementKind.fitting(category: "clothing/bottoms/jeans") == [.waist, .inseam, .rise, .length])
        #expect(MeasurementKind.fitting(category: "clothing/bottoms/skirts") == [.waist, .length])
        #expect(MeasurementKind.fitting(category: "clothing/dresses/dresses") == [.pitToPit, .waist, .length])
        #expect(MeasurementKind.fitting(category: "clothing/outerwear") == [.pitToPit, .length])
        #expect(MeasurementKind.fitting(category: "shoes/sneakers").isEmpty)
        #expect(MeasurementKind.fitting(category: "bags/totes").isEmpty)
        #expect(MeasurementKind.fitting(category: "clothing/intimates/bras").isEmpty)
        #expect(MeasurementKind.fitting(category: nil).isEmpty)
    }

    @Test
    func `orders measurements as a buyer reads them for the category, others last`() {
        let waist = ItemMeasurement(name: "waist", value: 15, unit: .inches)
        let other = ItemMeasurement(name: "sleeve", value: 24, unit: .inches)
        let ordered = ItemMeasurement.ordered([Self.length, other, waist], category: "clothing/bottoms/jeans")
        #expect(ordered == [waist, Self.length, other])
        #expect(other.title == "Sleeve")
    }

    @Test
    func `writes numbers without trailing zeros`() {
        #expect(ItemMeasurement.number(21) == "21")
        #expect(ItemMeasurement.number(21.5) == "21.5")
        #expect(ItemMeasurement.number(21.25) == "21.25")
        #expect(ItemMeasurement.number(9.05) == "9.05")
    }
}
