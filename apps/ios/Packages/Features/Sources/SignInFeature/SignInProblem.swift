import APIClient
import Foundation

/// Why the last step did not work, in words the person can act on.
public struct SignInProblem: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        /// The code does not match; another try may work.
        case wrongCode
        /// The code (or the sign-in it belongs to) has ended: only a new code works.
        case codeExpired
        /// This address cannot sign in to Listora.
        case emailNotAllowed
        /// No connection to Listora (or to the user pool).
        case offline
        /// Too many tries for now.
        case rateLimited
        /// Anything else, in the server's words.
        case other
    }

    public let kind: Kind
    public let message: String

    public init(kind: Kind, message: String) {
        self.kind = kind
        self.message = message
    }
}

extension SignInModel {
    /// One `@` with something on both sides and a dot in the domain; the server has the last word.
    static func isPlausibleEmail(_ text: String) -> Bool {
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).split(
            separator: "@",
            omittingEmptySubsequences: false,
        )
        guard parts.count == 2, !parts[0].isEmpty, !parts[0].contains(" ") else { return false }
        let domain = parts[1]
        return domain.contains(".") && !domain.hasPrefix(".") && !domain.hasSuffix(".") && !domain.contains(" ")
    }

    /// The failure in words the person can act on. The API's dev driver and the user pool name the
    /// same problems differently (docs/features/auth.md), so this goes by the code and status.
    static func problem(for failure: APIFailure, codeStep: Bool) -> SignInProblem {
        switch failure.code {
        case "network_unavailable":
            return SignInProblem(
                kind: .offline,
                message: "Can't reach Listora. Check that you are online, then try again.",
            )
        case "rate_limited":
            return SignInProblem(kind: .rateLimited, message: failure.message)
        case "invalid_code":
            return SignInProblem(kind: .wrongCode, message: "That code isn't right. Check the email and try again.")
        case "code_expired":
            return SignInProblem(kind: .codeExpired, message: "That code has expired. Send a new code.")
        case "sign_in_unavailable":
            return SignInProblem(kind: .emailNotAllowed, message: notAllowed)
        default:
            break
        }
        if failure.statusCode == 403 || (!codeStep && failure.isUnauthenticated) {
            return SignInProblem(kind: .emailNotAllowed, message: notAllowed)
        }
        if codeStep, failure.isUnauthenticated {
            // The dev driver's wrong or expired code, or a user pool sign-in that has ended: its
            // own words say which, and either way the code field starts empty.
            return SignInProblem(kind: .wrongCode, message: failure.message)
        }
        if failure.statusCode == 400 || failure.statusCode == 422, !codeStep {
            return SignInProblem(kind: .other, message: "Enter your whole email address, like you@example.com.")
        }
        return SignInProblem(kind: .other, message: failure.message)
    }

    static let notAllowed = "This email can't sign in to Listora. Check the address, or if you're new, "
        + "sign up with the invite code you were sent."
}
