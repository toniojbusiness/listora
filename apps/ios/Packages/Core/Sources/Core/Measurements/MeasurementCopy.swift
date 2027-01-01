import Foundation

/// Writes an item's measurements into a listing's description, in the description's own style: one
/// spec line per measurement ("• Pit to pit: 21\""), with the bullet of the description's details
/// list (a seller's layout's, and Listora's default style's). They go right under the list's size
/// line ("• Size: Medium"), since a buyer reads the measurements as the size; in a list with no
/// size line they follow its last line, and a description with no bullets gets them as their own
/// lines at the end, above the hashtags a description ends with. Writing again replaces the lines
/// it wrote before, so changing or clearing a measurement on the review changes the copy too, and
/// it never adds a line twice.
///
/// Depop, Poshmark, and Vinted listings carry them: the sites a seller's own layout is used on.
/// They are plain lines of the description like any other, so they count toward each site's
/// length limit, which the analysis leaves room for (`MEASUREMENT_LINES_RESERVE` in
/// @listora/analysis). The other marketplaces' copy is left as the analysis wrote it.
public enum MeasurementCopy {
    /// The marketplaces whose description carries the measurements. A Vinted listing has no draft
    /// of its own from the analysis: it starts from the item's own description, which gets them
    /// when the listing is filled.
    public static let marketplaces: Set<String> = ["depop", "poshmark", "vinted"]

    /// `copy` for `marketplace` with `measurements` written in; unchanged for another marketplace.
    public static func applying(
        _ measurements: [ItemMeasurement],
        to copy: ListingCopy,
        marketplace: String,
    ) -> ListingCopy {
        guard marketplaces.contains(marketplace) else { return copy }
        var copy = copy
        copy.description = written(measurements, into: copy.description)
        return copy
    }

    /// `description` with one line per measurement, in the order given; no measurements removes
    /// the lines written before.
    public static func written(_ measurements: [ItemMeasurement], into description: String) -> String {
        let names = Set(measurements.map { $0.title.lowercased() })
        let original = description.components(separatedBy: "\n")
        var lines = original.filter { !isMeasurementLine($0, replacing: names) }
        if lines.count == original.count, measurements.isEmpty {
            return description
        }
        lines = collapsedBlankLines(lines)
        guard !measurements.isEmpty else {
            return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let bullet = lines.lazy.compactMap(bulletMarker).first
        let written = measurements.map { "\(bullet ?? "")\($0.title): \($0.valueText)" }
        if bullet != nil, let after = lines.firstIndex(where: isSizeLine)
            ?? lines.lastIndex(where: { bulletMarker($0) != nil })
        {
            lines.insert(contentsOf: written, at: after + 1)
        } else {
            while lines.last?.trimmingCharacters(in: .whitespaces).isEmpty == true {
                lines.removeLast()
            }
            // The hashtags a description ends with (Poshmark's and Vinted's, which have no field
            // for them) stay its last line: the measurements go above them.
            var ending: [String] = []
            if let last = lines.last, isHashtagLine(last) {
                ending = ["", last]
                lines.removeLast()
                while lines.last?.trimmingCharacters(in: .whitespaces).isEmpty == true {
                    lines.removeLast()
                }
            }
            lines += (lines.isEmpty ? [] : [""]) + written + ending
        }
        return lines.joined(separator: "\n")
    }

    /// A line of hashtags and nothing else ("#levis #denimjacket #90s").
    static func isHashtagLine(_ line: String) -> Bool {
        line.wholeMatch(of: /\s*#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)*\s*/) != nil
    }

    /// A bulleted line that states the size ("• Size: Medium", "- Tagged size: 32"): the line the
    /// measurements go under.
    static func isSizeLine(_ line: String) -> Bool {
        guard bulletMarker(line) != nil else { return false }
        return line.firstMatch(of: /^\s*[•●▪◦·\-–*]\s+(?:\p{L}+\s+)?size\s*:/.ignoresCase()) != nil
    }

    /// The bullet a spec line starts with, with the spacing after it ("• ", "- "); nil for a line
    /// that is not bulleted.
    static func bulletMarker(_ line: String) -> String? {
        line.firstMatch(of: /^\s*[•●▪◦·\-–*]\s+/).map { String($0.output) }
    }

    /// A line Listora wrote for a measurement (any of the review's, with a number and a unit), or
    /// any line for a measurement in `replacing` (the ones being written now, however the seller
    /// typed it).
    static func isMeasurementLine(_ line: String, replacing names: Set<String>) -> Bool {
        let titles = MeasurementKind.allCases.map(\.title).joined(separator: "|")
        let pattern = "^\\s*(?:[•●▪◦·\\-–*]\\s*)?(\(titles))\\s*:\\s*\\d+(?:\\.\\d+)?\\s*(?:\"|”|in|inches|cm)\\s*$"
        if let regex = try? Regex(pattern).ignoresCase(), line.wholeMatch(of: regex) != nil {
            return true
        }
        guard let label = line.firstMatch(of: /^\s*(?:[•●▪◦·\-–*]\s*)?([^:]{1,40}):/) else { return false }
        return names.contains(label.output.1.trimmingCharacters(in: .whitespaces).lowercased())
    }

    /// No two blank lines in a row where a removed line left a gap.
    private static func collapsedBlankLines(_ lines: [String]) -> [String] {
        var result: [String] = []
        for line in lines {
            let blank = line.trimmingCharacters(in: .whitespaces).isEmpty
            if blank, result.last?.trimmingCharacters(in: .whitespaces).isEmpty == true {
                continue
            }
            result.append(line)
        }
        return result
    }
}
