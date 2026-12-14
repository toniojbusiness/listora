import Foundation
import Security
import Synchronization

/// What the app keeps of server discovery between launches.
public struct KeptServerSettings: Codable, Equatable, Sendable {
    /// The last settings file the app accepted, as it was fetched. It is checked again every time
    /// it is read, so a copy changed on the device is ignored like any other bad file.
    public var file: Data
    /// The server (``ServerSettings/identity``) the signed-in session was started with.
    public var sessionServer: String?

    public init(file: Data, sessionServer: String? = nil) {
        self.file = file
        self.sessionServer = sessionServer
    }
}

/// Keeps the last good settings file on the device.
public protocol ServerSettingsStore: Sendable {
    func load() -> KeptServerSettings?
    func save(_ kept: KeptServerSettings?)
}

/// The kept file in the Keychain group the app shares with its Share Extension (the session's,
/// `AppConfiguration.sessionKeychainGroup`), so the extension finds the server the app found.
/// That group is the one place both can read in every build: a personal device build has no App
/// Group. The file is no secret; it is kept there to be shared, and it outlives a reinstall.
public struct KeychainServerSettingsStore: ServerSettingsStore {
    public static let defaultService = "com.listora.app.server-settings"

    private let service: String
    private let accessGroup: String?

    public init(accessGroup: String?, service: String = KeychainServerSettingsStore.defaultService) {
        self.accessGroup = accessGroup
        self.service = service
    }

    public func load() -> KeptServerSettings? {
        var query = query
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data
        else {
            return nil
        }
        return try? JSONDecoder().decode(KeptServerSettings.self, from: data)
    }

    public func save(_ kept: KeptServerSettings?) {
        SecItemDelete(query as CFDictionary)
        guard let kept, let data = try? JSONEncoder().encode(kept) else { return }
        var item = query
        item[kSecValueData as String] = data
        // Read at launch, which may be in the background before the device is unlocked again.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private var query: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "kept",
        ]
        if let accessGroup {
            query[kSecAttrAccessGroup as String] = accessGroup
            query[kSecUseDataProtectionKeychain as String] = true
        }
        return query
    }
}

/// The kept file in memory only: for tests and previews.
public final class InMemoryServerSettingsStore: ServerSettingsStore {
    private let kept: Mutex<KeptServerSettings?>

    public init(_ kept: KeptServerSettings? = nil) {
        self.kept = Mutex(kept)
    }

    public func load() -> KeptServerSettings? {
        kept.withLock { $0 }
    }

    public func save(_ kept: KeptServerSettings?) {
        self.kept.withLock { $0 = kept }
    }
}
