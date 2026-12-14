/// Client updates (docs/features/client-updates.md): the message written for each client, which
/// the seller reads, changes, and sends from their own number or mail. Listora never sends it
/// and uses no messaging service. It draws the `updates` section of a client's page
/// (`ClientPageSections` in Core) and the Client updates screen of Settings > Business. The app
/// wires it in `AppDependencies+ClientUpdates.swift` from a ``ClientUpdatesEnvironment``.
///
/// What is here:
/// - **Who is due** (``ClientUpdatesModel``): every client with their update in one line, the
///   ones due first. The rule (weekly, or before payday) and its sentence are the server's.
/// - **A client's update** (``ClientUpdateModel``, `ClientUpdateView`): the words the server
///   wrote, as a text or as an email; the way the client gets it, kept for them; opening it in
///   Messages or Mail addressed to the client; Copy; and the sent log.
/// - **What this device can do** (``SendingWay``, ``UpdateDevice``): the screen says which ways
///   it has. Texting needs Messages; from an iPad, a text to someone without iMessage needs Text
///   Message Forwarding turned on on the seller's iPhone. Copy always works.
/// - **Never false success.** An update is logged as sent only when the seller sent it in
///   Messages or Mail, or says they sent it another way; a closed or failed message is not.
public enum ClientUpdatesFeature {}
