/// Clients (docs/features/clients.md): the people the seller sells for, each with a number that is
/// theirs for good, code letters, and a color; the side list of them on a wide window; and each
/// client's page, put together from the sections other features register (`ClientPageSections` in
/// Core). The app wires it in `AppDependencies+Clients.swift` from a ``ClientsEnvironment``.
///
/// What is here:
/// - **The clients** (``ClientDirectoryModel``): read when the app opens, the side list's rows
///   (Everyone, each client by number, My own, and To sort while anything waits there).
/// - **A client's page** (`ClientPageView`): the head with the client's name, their details, and
///   the other features' sections. Where no feature draws a scope's items the page shows them
///   itself, as large photo cards or a plain list. Pulling the page down reads its items again.
/// - **The item sheet** (`ItemSheet`, ``ClientsEnvironment/itemSheet(for:)``): what a card of the
///   page opens: the item's code to change, moving it to another client or to the seller's own,
///   and the way on to the item's own screen.
/// - **Everyone** (``EveryoneModel``): every client's items and the seller's own lined up by
///   client and code, as the server sorts them, for cross-checking.
/// - **Adding and editing a client** (``ClientEditorModel``): letters suggested from the name,
///   a warning when another client has them, and a color to pick and change.
/// - **To sort** (`SortingView`, ``ItemMoveModel``): items from before clients, moved to a client
///   or to the seller's own, a selection at a time.
/// - **Codes** (``ItemCodeModel``, ``ItemCodesModel``): a client's next code, or one typed by
///   hand, with the server's warning when another item has it.
/// - **The signed agreement** (``ClientAgreementModel``, ``AgreementDraftModel``,
///   ``AgreementViewerModel``): up to six pages kept with a client, added with the camera or
///   from Photos or Files, looked at full screen, replaced, and removed. A page is held in
///   memory only while its screen is open; it is never written to the device, read for text, or
///   shown anywhere but the client's own page.
public enum ClientsFeature {}
