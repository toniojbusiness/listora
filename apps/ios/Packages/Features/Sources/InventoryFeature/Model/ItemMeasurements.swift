import Core
import ListoraAPI

extension Item {
    /// The item's measurements in the order a buyer reads them for its category (pit to pit and
    /// length for a top; waist, inseam, and rise for pants), as the item's screen lists them under
    /// its size and as a listing's text states them under its size line.
    var orderedMeasurements: [ItemMeasurement] {
        let measurements = (details.measurements ?? []).map {
            ItemMeasurement(name: $0.name, value: $0.value, unit: $0.unit == .cm ? .centimeters : .inches)
        }
        return ItemMeasurement.ordered(measurements, category: details.category)
    }
}
