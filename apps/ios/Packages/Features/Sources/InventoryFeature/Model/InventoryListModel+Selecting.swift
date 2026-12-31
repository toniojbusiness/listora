import ListoraAPI

/// Select mode, for a change to several items at once.
extension InventoryListModel {
    /// The chosen items, in the list's order.
    var selectedItems: [ItemSummary] {
        items.filter { selection.contains($0.id) }
    }

    var allSelected: Bool {
        !items.isEmpty && items.allSatisfy { selection.contains($0.id) }
    }

    /// Not from a saved copy: every change to the chosen items needs the server.
    func startSelecting(with itemID: String? = nil) {
        guard savedCopy == nil else { return }
        isSelecting = true
        selection = itemID.map { [$0] } ?? []
    }

    func stopSelecting() {
        isSelecting = false
        selection = []
    }

    func toggle(_ itemID: String) {
        if selection.contains(itemID) {
            selection.remove(itemID)
        } else {
            selection.insert(itemID)
        }
    }

    /// Every item loaded so far, or none once they all are.
    func toggleAll() {
        selection = allSelected ? [] : Set(items.map(\.id))
    }
}

/// What the list says of itself.
extension InventoryListModel {
    /// Every filter and the search, keeping the order.
    func clearFilters() {
        query = query.unfiltered
    }

    /// A filter or search narrows the list (the order is not a filter).
    var isFiltered: Bool {
        query != query.unfiltered
    }

    /// A search, marketplace, brand, or owner narrows the list (shown as chips with Clear).
    var hasMenuFilters: Bool {
        !query.search.isEmpty || query.marketplace != nil || query.brand != nil || query.owner != nil
    }

    /// "120 of 456 items" while there are more to scroll to, "456 items" once they are all
    /// loaded; nil with nothing to count, or while the server has not said how many there are.
    var countLabel: String? {
        guard !items.isEmpty else { return nil }
        guard hasMore else { return items.count == 1 ? "1 item" : "\(items.count) items" }
        // A total read before the rows under it were is never less than what is loaded.
        return total.map { "\(items.count) of \(max($0, items.count)) items" }
    }
}

extension InventoryListModel {
    /// The brands known so far with the ones of `items`, each once whatever its case, in order.
    static func brands(_ known: [String], adding items: [ItemSummary]) -> [String] {
        let seen = Set(known.map { $0.lowercased() })
        let new = items.compactMap(\.brand).filter { !$0.isEmpty && !seen.contains($0.lowercased()) }
        guard !new.isEmpty else { return known }
        var unique: [String] = []
        for brand in new where !unique.contains(where: { $0.lowercased() == brand.lowercased() }) {
            unique.append(brand)
        }
        return (known + unique).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }
}
