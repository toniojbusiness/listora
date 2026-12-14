import SwiftUI

/// The parts of a client's page, in the order the page shows them. Each comes from a different
/// feature, and a feature never imports another, so the page is put together from view builders
/// the features hand over (``ClientPageSections``).
public enum ClientPageSection: String, CaseIterable, Sendable {
    /// The scope's items, as a photo wall or a plain list, with posting them in bulk.
    case inventory
    /// The client's pickups and the 90-day clock: days left, and what to give back.
    case pickups
    /// What the client is owed: their sales' splits and statements.
    case money
    /// The update written for the client, ready to send.
    case updates
}

/// The sections of a client's page, by the feature that draws each. The app builds one and hands
/// it to every feature: a feature registers the section it owns, and the Clients feature, which
/// owns the page, asks for each section's view for the scope it shows. A section a feature has
/// not registered, or that does not apply to a scope (no money on the seller's own items), is
/// simply left out of the page.
///
/// A class, so a section registered after the page's feature was built is still found.
@MainActor
public final class ClientPageSections {
    /// Draws a section for a scope; nil when the section has nothing to say about that scope.
    public typealias Builder = @MainActor (ClientScope) -> AnyView?

    private var builders: [ClientPageSection: Builder] = [:]

    public init() {}

    /// Sets the feature that draws `section`; the last one registered wins.
    public func register(_ section: ClientPageSection, _ builder: @escaping Builder) {
        builders[section] = builder
    }

    /// The sections some feature draws, in page order.
    public var registered: [ClientPageSection] {
        ClientPageSection.allCases.filter { builders[$0] != nil }
    }

    /// One section's view for `scope`; nil when no feature draws it or it does not apply.
    public func view(for section: ClientPageSection, scope: ClientScope) -> AnyView? {
        builders[section]?(scope)
    }

    /// The page's sections for `scope`, in page order, without the ones left out.
    public func views(for scope: ClientScope) -> [(section: ClientPageSection, view: AnyView)] {
        ClientPageSection.allCases.compactMap { section in
            view(for: section, scope: scope).map { (section, $0) }
        }
    }
}
