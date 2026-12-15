import APIClient
import Core
import Foundation
import Testing
@testable import PhoneExecutionFeature

/// What the phone keeps and runs as the signed-in session changes: a renewed session changes
/// nothing; a session that ends, and another account's sign-in, stop the work of the account
/// before (the runner's `accountChanged`), and only another account's sign-in or a sign-out
/// removes the marketplace sessions the device kept.
@MainActor
struct PhoneExecutionEnvironmentTests {
    private let cookie = StoredCookie(
        name: "access_token",
        value: "depop-session",
        domain: ".depop.com",
        path: "/",
        expires: nil,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
    )

    @Test
    func `a change of the signed-in account stops the work of the one before; a renewed session does not`() async {
        let first = Self.grant(subject: "seller-a", serial: 1)
        let account = PhoneExecutionEnvironment.account(of: first)
        let sessions = InMemoryMarketplaceSessionStore(["depop": [cookie]], owner: first.identity)
        // Nobody is signed in as far as the runner can tell, so it claims nothing here.
        let phone = PhoneExecutionEnvironment(
            service: FakeWorkService(claims: []),
            sessions: sessions,
            isSignedIn: { false },
            appVersion: "1.0",
        )

        // The session the app launched with, then the same account's renewed token.
        await phone.follow(Self.stream([first, Self.grant(subject: "seller-a", serial: 2)]), from: account)
        #expect(phone.runner.accountEpoch == 0)
        #expect(sessions.cookies(for: "depop") == [cookie])

        // The session ends without a sign-out (the server refused it), and the same account signs
        // in again: its work stopped and starts over, and its marketplace sessions are still here.
        await phone.follow(Self.stream([nil, first]), from: account)
        #expect(phone.runner.accountEpoch == 2)
        #expect(sessions.cookies(for: "depop") == [cookie])

        // Another account signs in on the device: the sessions of the one before go.
        await phone.follow(Self.stream([Self.grant(subject: "seller-b", serial: 3)]), from: account)
        #expect(phone.runner.accountEpoch == 3)
        #expect(sessions.cookies(for: "depop").isEmpty)

        // Signing out removes the sessions and stops the work at once.
        sessions.save([cookie], for: "depop")
        phone.signedOut()
        #expect(phone.runner.accountEpoch == 4)
        #expect(sessions.cookies(for: "depop").isEmpty)
    }

    @Test
    func `an account is named by its sign-in identity, or by its email when its session names none`() {
        let grant = Self.grant(subject: "seller-a", serial: 1)
        #expect(PhoneExecutionEnvironment.account(of: grant) == "https://issuer.test#seller-a")
        let plain = AccessGrant(accessToken: "opaque", expiresAt: .distantFuture, email: "seller@example.com")
        #expect(PhoneExecutionEnvironment.account(of: plain) == "seller@example.com")
        #expect(PhoneExecutionEnvironment.account(of: nil) == nil)
    }

    /// A session whose token names its account as the API's tokens do (issuer and subject);
    /// `serial` tells a renewed token from the one before.
    private static func grant(subject: String, serial: Int) -> AccessGrant {
        let claims: [String: Any] = ["iss": "https://issuer.test", "sub": subject, "jti": serial]
        let payload = (try? JSONSerialization.data(withJSONObject: claims))?.base64EncodedString() ?? ""
        let encoded = payload
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return AccessGrant(
            accessToken: "header.\(encoded).signature",
            expiresAt: .distantFuture,
            email: "\(subject)@example.com",
        )
    }

    private static func stream(_ grants: [AccessGrant?]) -> AsyncStream<AccessGrant?> {
        AsyncStream { continuation in
            for grant in grants {
                continuation.yield(grant)
            }
            continuation.finish()
        }
    }
}
