# iOS app

The details and commands are in [apps/ios/README.md](../../apps/ios/README.md).

- `apps/ios/project.yml` is the only source of the Xcode project. XcodeGen generates
  `Listora.xcodeproj`, which is gitignored and never edited by hand.
- Swift 6 language mode with complete strict concurrency, and warnings are errors.
- Code lives in local Swift packages: `Core` (models and utilities, no UI), `DesignSystem`
  (palette, typography, spacing, components), `APIClient` (the client generated from the
  OpenAPI contract, with the session's bearer token and the error model), and `Features` (one
  library per feature). A feature never imports another
  feature; `AppFeature` composes them into the tab shell. The app target only starts
  `AppFeature`; the Share Extension target only starts `ShareLinkFeature`. When one feature
  opens another's screens (Add Item opens the review), it gets a view builder from
  `AppDependencies` and talks through a value type in `Core` (`ItemReviewRequest`,
  `ItemReviewOutcome`).
- One app for iPhone and iPad. The layout follows the window's horizontal size class, never the
  device: a wide window has a sidebar, a narrow one the tab rail (`ShellLayout`, `ShellView` in
  AppFeature; apps/ios/README.md "iPad"). No `UIDevice` idiom check and no iPad-only code path;
  a screen that wants more columns measures its own width.
- A screen made of parts from several features (a client's page) is put together from view
  builders the features register (`ClientPageSections` in Core), keyed by a value type that says
  what the screen is about (`ClientScope`); Settings > Business takes its rows the same way
  (`BusinessScreens`). The app wires each feature in its own `AppDependencies+<Feature>.swift`.
- The app and the Share Extension share the signed-in session through an App Group
  (`APP_GROUP_IDENTIFIER` in `Base.xcconfig`): the session is a keychain item in the group's
  access group (`SESSION_KEYCHAIN_GROUP`, `KeychainAccessGrantStorage.session(accessGroup:)`).
  Personal device builds, signed by a free team that has no App Groups, use a Keychain Sharing
  group instead (apps/ios/README.md, Installing on your iPhone). The same access group carries
  a marketplace's emailed sign-in link from the extension to the app's open sign-in page
  (`KeychainSignInLinkHandoff`, [marketplace-linking.md](marketplace-linking.md#emailed-sign-in-links-depop)).
- Configuration comes only from the build configuration's xcconfig file (`Dev-Debug`,
  `Staging-Release`, `Prod-Release`) through Info.plist. `AppConfiguration` validates it at
  launch and stops the app with an error that names the bad key. Only Dev may use plain HTTP.
- On-device state the user creates (drafts and their photos) is written to the GRDB database
  first, and work against the server goes through a persistent queue whose every request has a
  stored `Idempotency-Key`, so it resumes after a relaunch without duplicates and shows each
  failure the server answered with a Retry. With no connection the queue waits and goes on by
  itself, stopping for nothing ([offline.md](offline.md)). The Add Item upload queue is the
  model (`apps/ios/README.md`).
- A screen the seller looks things up on still shows something with no connection: its model
  makes its read inside `OfflineRead.saved` (APIClient), which keeps the server's answers on the
  device and answers from them when the server cannot be reached, and the screen says "Last
  updated" with Core's words (`SavedCopy`, `NeedsInternet`). One line in the model, no storage in
  the feature; what is kept is one account's and is erased at sign-out
  ([offline.md](offline.md)).
  Interactive steps (review, cost, price) save to the server before the next screen opens, so a
  relaunch resumes from the server's state; every wait on the server has a deadline and ends in
  a failure with a Retry, never an endless spinner ([review.md](review.md)).
- A screen's `.task` loads its data once: SwiftUI can show a screen again, restarting its task,
  while later screens are pushed over it, so a flow's model guards its first load
  (`ReviewFlowModel.appeared()`). A setting that a navigation host reads lives in its model, not
  in `@AppStorage`, which redraws the view on every `UserDefaults` write.
- No `ForEach` inside a `ViewThatFits`, directly or in a view it holds: write the items out.
  ViewThatFits builds the choices it measures while it measures them, which SwiftUI does on its
  own render thread when the main thread is busy during an animation, and a ForEach there calls
  its main-actor content off the main thread, which stops the app (the item screen's actions,
  `ActionButtons` in InventoryFeature, October 2026). `BrandSpinner` runs on Core
  Animation, not a `TimelineView(.animation)`: one redrawing every frame kept the app from ever
  going idle while it showed, and UI tests wait for idle before every tap (60 seconds each).
- Views use `DesignSystem` tokens and components, never raw colors, sizes, or their own button
  and card styling, so light and dark mode stay consistent. A test checks WCAG AA contrast for
  every text and background pair. The design system and its rules are in
  [design.md](design.md).
- Work outside a screen: the photo upload queue's background `URLSession`, and the marketplace
  work this phone runs ([phone-execution.md](phone-execution.md)) on a push, on background app
  refresh, and in an overnight `BGProcessingTask` (`UIBackgroundModes` and
  `BGTaskSchedulerPermittedIdentifiers` in `project.yml`). `ListoraAppDelegate` exists only for
  what UIKit alone reports: the APNs token and a push that wakes the app. The installation id and
  the marketplace sessions the phone keeps are Keychain items readable after the first unlock,
  never synced (`Core/Phone`); the sessions are in the app's own keychain group, never the one
  shared with the Share Extension (`PHONE_KEYCHAIN_GROUP` in personal device builds,
  [phone-execution.md](phone-execution.md#where-a-marketplace-runs)).
- Tests use Swift Testing; UI tests use XCTest. `make ios-lint` (SwiftLint and SwiftFormat)
  must be clean.
- Releases are plain `xcodebuild`, no fastlane: `scripts/ios-release.sh` archives
  (`make ios-archive` unsigned, `make ios-testflight` signed with an App Store Connect team API
  key and uploaded). The hand-dispatched TestFlight workflow runs it; the build number is the
  workflow's run number. Bundle ids and the team id are xcconfig settings.
