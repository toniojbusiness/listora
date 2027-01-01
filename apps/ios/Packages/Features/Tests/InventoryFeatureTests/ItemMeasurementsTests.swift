import Core
import ListoraAPI
import Testing
@testable import InventoryFeature

/// The measurements the item's screen lists under its size, and a listing's text under its size
/// line: the item's own, in the order a buyer reads them for its category.
struct ItemMeasurementsTests {
    private static func item(category: String?, _ measurements: [Schemas.Measurement]?) -> Schemas.Item {
        var item = Fixtures.item()
        item.details.category = category
        item.details.measurements = measurements
        return item
    }

    private static func inches(_ name: String, _ value: Double) -> Schemas.Measurement {
        .init(name: name, value: value, unit: ._in)
    }

    @Test
    func `a top's measurements read pit to pit then length, however they were saved`() {
        let top = Self.item(category: "clothing/tops/t_shirts", [
            Self.inches("length", 27.5),
            Self.inches("pit_to_pit", 21),
        ])
        #expect(top.orderedMeasurements.map(\.title) == ["Pit to pit", "Length"])
        #expect(top.orderedMeasurements.map(\.valueText) == ["21\"", "27.5\""])
    }

    @Test
    func `centimeters stay centimeters, and a measurement the app has no name for still shows`() {
        let item = Self.item(category: nil, [
            .init(name: "sleeve_length", value: 60, unit: .cm),
            .init(name: "waist", value: 38.5, unit: .cm),
        ])
        #expect(item.orderedMeasurements.map(\.title) == ["Waist", "Sleeve length"])
        #expect(item.orderedMeasurements.map(\.valueText) == ["38.5 cm", "60 cm"])
    }

    @Test
    func `an item with no measurements lists none`() {
        #expect(Self.item(category: "clothing/tops/t_shirts", nil).orderedMeasurements.isEmpty)
        #expect(Self.item(category: "clothing/tops/t_shirts", []).orderedMeasurements.isEmpty)
    }
}
