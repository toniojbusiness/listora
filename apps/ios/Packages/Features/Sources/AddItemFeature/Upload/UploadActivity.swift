import Observation

/// What the upload queue is doing right now, beyond what the database records: whether someone is
/// signed in, which photos' bytes are in flight, and whether the queue is waiting for a
/// connection. Views read it together with the drafts.
@MainActor
@Observable
final class UploadActivity {
    private(set) var isSignedIn = false
    private(set) var transferring: Set<String> = []
    /// The server could not be reached: what is saved here uploads once the connection is back.
    private(set) var isOffline = false

    func update(isSignedIn: Bool, transferring: Set<String>, isOffline: Bool = false) {
        if self.isOffline != isOffline {
            self.isOffline = isOffline
        }
        if self.isSignedIn != isSignedIn {
            self.isSignedIn = isSignedIn
        }
        if self.transferring != transferring {
            self.transferring = transferring
        }
    }
}
