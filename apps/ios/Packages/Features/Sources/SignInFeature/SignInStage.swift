import Foundation

extension SignInModel {
    public enum Stage: Equatable {
        case unavailable
        /// A build that finds its server has not found one yet: the setup screen.
        case settingUp
        case enterEmail
        case enterCode
        case signedIn(email: String)
    }

    /// A new code can be requested this long after the last one.
    public static let resendCooldown: TimeInterval = 30
    public static let sessionEnded = "Your sign-in has ended. Sign in again to pick up where you left off."
    public static let serverMoved = "Listora has moved. Sign in again to carry on. "
        + "Your drafts and photos are still here."
}

extension SignInModel.Stage {
    /// Who is signed in, or nil.
    public var signedInEmail: String? {
        if case let .signedIn(email) = self {
            email
        } else {
            nil
        }
    }
}
