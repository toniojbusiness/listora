import Foundation
import ListoraAPI

/// Whose a sale's figures are, in a sentence under its money (docs/features/sales.md,
/// "Correcting a sale"): the shop's, hers, or the ones she corrected.
enum SaleFigureWords {
    /// "Depop reported what it sold for and the day. You corrected the fees and the label cost."
    /// nil for a sale she marked sold herself and never corrected: every figure is as she
    /// typed it, which needs no saying.
    static func note(for sale: Sale) -> String? {
        let corrected = (sale.correctedFigures ?? []).compactMap(\.value1)
        let fromShop = sale.detectionSource.value1 != .manual
        var sentences: [String] = []
        if fromShop {
            let reported = [KnownSaleFigure.salePrice, .soldAt].filter { !corrected.contains($0) }
            if !reported.isEmpty {
                sentences.append("\(sale.marketplace.name) reported \(list(reported.map(words))).")
            }
        }
        if !corrected.isEmpty {
            sentences.append("You corrected \(list(order(corrected).map(words))).")
        }
        return sentences.isEmpty ? nil : sentences.joined(separator: " ")
    }

    private typealias KnownSaleFigure = Components.Schemas.KnownSaleFigure

    private static func order(_ figures: [KnownSaleFigure]) -> [KnownSaleFigure] {
        KnownSaleFigure.allCases.filter(figures.contains)
    }

    private static func words(_ figure: KnownSaleFigure) -> String {
        switch figure {
        case .salePrice: "what it sold for"
        case .soldAt: "the day"
        case .marketplace: "where it sold"
        case .shippingCharged: "the shipping the buyer paid"
        case .fees: "the fees"
        case .shippingCost: "the label cost"
        }
    }

    /// "the fees", "the fees and the day", "the fees, the day, and the label cost".
    private static func list(_ parts: [String]) -> String {
        switch parts.count {
        case 0: ""
        case 1: parts[0]
        case 2: "\(parts[0]) and \(parts[1])"
        default: "\(parts.dropLast().joined(separator: ", ")), and \(parts[parts.count - 1])"
        }
    }
}
