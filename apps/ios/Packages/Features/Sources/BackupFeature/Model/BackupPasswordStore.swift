import Foundation
import Security
import Synchronization

/// Where the password of the weekly backup is kept, per signed-in person, so the weekly backup
/// can be locked without asking. Only on this device: the server never has it.
protocol BackupPasswordStore: Sendable {
    func password(for account: String) -> String?
    /// Keeps the password; false when the device refused to keep it.
    func save(_ password: String, for account: String) -> Bool
    func remove(for account: String)
    /// Forgets every person's password.
    func removeAll()
}

/// ``BackupPasswordStore`` in the Keychain: readable only while the device is unlocked, never
/// synced to iCloud and never moved to another device with a device backup. With an access
/// group (`AppConfiguration.phoneKeychainGroup`) it stays in the app's own group, out of the one
/// shared with the Share Extension.
struct KeychainBackupPasswordStore: BackupPasswordStore {
    private let service: String
    private let accessGroup: String?

    init(service: String = "com.listora.app.backup-password", accessGroup: String? = nil) {
        self.service = service
        self.accessGroup = accessGroup
    }

    func password(for account: String) -> String? {
        var query = baseQuery(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data
        else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    func save(_ password: String, for account: String) -> Bool {
        remove(for: account)
        var item = baseQuery(account)
        item[kSecValueData as String] = Data(password.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    func remove(for account: String) {
        SecItemDelete(baseQuery(account) as CFDictionary)
    }

    func removeAll() {
        SecItemDelete(serviceQuery as CFDictionary)
    }

    private func baseQuery(_ account: String) -> [String: Any] {
        var query = serviceQuery
        query[kSecAttrAccount as String] = account
        return query
    }

    private var serviceQuery: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrSynchronizable as String: false,
        ]
        if let accessGroup {
            query[kSecAttrAccessGroup as String] = accessGroup
        }
        return query
    }
}

/// ``BackupPasswordStore`` in memory, for tests and previews.
final class InMemoryBackupPasswordStore: BackupPasswordStore {
    private let passwords = Mutex<[String: String]>([:])
    /// When false, `save` fails, as a device that refuses to keep the item.
    private let saves: Bool

    init(saves: Bool = true) {
        self.saves = saves
    }

    func password(for account: String) -> String? {
        passwords.withLock { $0[account] }
    }

    func save(_ password: String, for account: String) -> Bool {
        guard saves else { return false }
        passwords.withLock { $0[account] = password }
        return true
    }

    func remove(for account: String) {
        passwords.withLock { $0[account] = nil }
    }

    func removeAll() {
        passwords.withLock { $0.removeAll() }
    }
}
