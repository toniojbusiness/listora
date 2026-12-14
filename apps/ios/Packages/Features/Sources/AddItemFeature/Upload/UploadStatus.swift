import Foundation

/// What a photo's upload looks like to the user. Derived from its record and the queue's
/// activity; "Uploaded" means the server has attached the photo to the item, nothing less.
enum PhotoUploadStatus: Equatable, Sendable {
    case waiting
    case readingTag
    case uploading
    case uploaded
    /// A request failed and is retried at its `retryAt` (`attempt` of `maxAttempts`).
    case retrying(attempt: Int, maxAttempts: Int)
    case waitingForSignIn
    /// The server cannot be reached: the photo is saved here and uploads once it can.
    case waitingForConnection
    case failed(message: String)

    init(
        photo: DraftPhotoRecord,
        isTransferring: Bool,
        isSignedIn: Bool,
        isOffline: Bool = false,
        policy: RetryPolicy = .standard,
    ) {
        if let failure = photo.retry.failure {
            self = .failed(message: failure)
        } else if photo.step == .done, photo.serverRole == photo.role {
            self = .uploaded
        } else if isTransferring {
            self = .uploading
        } else if photo.role == .tag, photo.tagReadState == .pending {
            self = .readingTag
        } else if !isSignedIn {
            self = .waitingForSignIn
        } else if isOffline {
            self = .waitingForConnection
        } else if photo.retry.retryAt != nil, photo.retry.attempt > 0 {
            self = .retrying(attempt: photo.retry.attempt, maxAttempts: policy.maxAttempts)
        } else {
            self = .waiting
        }
    }

    var isFailed: Bool {
        if case .failed = self {
            true
        } else {
            false
        }
    }

    var label: String {
        switch self {
        case .waiting: "Waiting to upload"
        case .readingTag: "Reading tag"
        case .uploading: "Uploading"
        case .uploaded: "Uploaded"
        case .retrying: "Uploading"
        case .waitingForSignIn: "Sign in to upload"
        case .waitingForConnection: "Waiting for internet"
        case .failed: "Upload failed"
        }
    }

    var systemImage: String {
        switch self {
        case .waiting: "clock"
        case .readingTag: "text.viewfinder"
        case .uploading: "arrow.up.circle"
        case .uploaded: "checkmark.circle.fill"
        case .retrying: "arrow.clockwise.circle"
        case .waitingForSignIn: "person.crop.circle.badge.exclamationmark"
        case .waitingForConnection: "wifi.slash"
        case .failed: "exclamationmark.triangle.fill"
        }
    }
}

/// One line about a whole draft's upload, for the draft list and the editor's banner.
struct DraftUploadSummary: Equatable, Sendable {
    enum Tone: Equatable, Sendable {
        case neutral
        /// Nothing to upload yet.
        case empty
        case success
        case warning
        case danger
    }

    let text: String
    /// A few words for the draft list's status badge.
    let badge: String
    let tone: Tone
    /// True when retries stopped and the user can start them again.
    let canRetry: Bool
    /// True when the server has every photo attached in order: the item can be reviewed.
    let isComplete: Bool
    /// True when Listora refused the item for its owner (the client or pickup is gone): the
    /// seller chooses who it is for again; asking again as it is would be refused again.
    let needsOwner: Bool

    /// `isOffline`: the upload queue cannot reach the server (``UploadActivity/isOffline``). What
    /// is not uploaded yet then says it is saved here and goes on its own, instead of counting
    /// uploads that are not moving.
    init(draft: Draft, transferring: Set<String>, isSignedIn: Bool, isOffline: Bool = false) {
        let statuses = draft.photos.map {
            PhotoUploadStatus(
                photo: $0,
                isTransferring: transferring.contains($0.id),
                isSignedIn: isSignedIn,
                isOffline: isOffline,
            )
        }
        let total = statuses.count
        let uploaded = statuses.count(where: { $0 == .uploaded })
        let failed = statuses.count(where: \.isFailed)
        if draft.record.ownerRefused, let failure = draft.record.retry.failure {
            self.init(text: failure, badge: "Choose who it's for", tone: .danger, canRetry: false, needsOwner: true)
        } else if let failure = draft.record.retry.failure {
            self.init(
                text: "Couldn't save the draft to Listora: \(failure)",
                badge: "Upload failed",
                tone: .danger,
                canRetry: true,
            )
        } else if total == 0 {
            self.init(text: "No photos yet. Add photos to continue.", badge: "No photos", tone: .empty, canRetry: false)
        } else if failed > 0 {
            let photos = failed == 1 ? "1 photo" : "\(failed) photos"
            self.init(text: "\(photos) failed to upload", badge: "Upload failed", tone: .danger, canRetry: true)
        } else if total > 0, uploaded == total,
                  draft.record.syncedPhotoOrder == draft.photos.compactMap(\.serverPhotoID)
        {
            let photos = total == 1 ? "1 photo" : "all \(total) photos"
            self.init(
                text: "Saved to Listora with \(photos)",
                badge: "Saved to Listora",
                tone: .success,
                canRetry: false,
                isComplete: true,
            )
        } else {
            self = .waiting(uploaded: uploaded, of: total, isSignedIn: isSignedIn, isOffline: isOffline)
        }
    }

    /// A draft whose photos are not all on the server yet, with nothing stopped: waiting for a
    /// sign-in, for the connection, or uploading.
    private static func waiting(uploaded: Int, of total: Int, isSignedIn: Bool, isOffline: Bool) -> Self {
        if !isSignedIn {
            Self(
                text: "Saved on this phone. Sign in to upload.",
                badge: "Sign in to upload",
                tone: .warning,
                canRetry: false,
            )
        } else if isOffline {
            Self(text: offlineText, badge: "Waiting for internet", tone: .warning, canRetry: false)
        } else {
            Self(
                text: "Uploading photos (\(uploaded) of \(total) done)",
                badge: "Uploading \(uploaded) of \(total)",
                tone: .neutral,
                canRetry: false,
            )
        }
    }

    /// What a draft says while the server cannot be reached (docs/features/offline.md).
    static let offlineText = "Saved here. It uploads on its own once you're back online."

    private init(
        text: String,
        badge: String,
        tone: Tone,
        canRetry: Bool,
        isComplete: Bool = false,
        needsOwner: Bool = false,
    ) {
        self.text = text
        self.badge = badge
        self.tone = tone
        self.canRetry = canRetry
        self.isComplete = isComplete
        self.needsOwner = needsOwner
    }
}
