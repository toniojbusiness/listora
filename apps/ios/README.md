# Listora iOS app

The native app for iPhone and iPad: Swift 6 (strict concurrency), SwiftUI, iOS 18 and later. One
app runs on both, laid out by the width of its window ([iPad](#ipad)). It is not an npm
workspace. Read [docs/architecture.md](../../docs/architecture.md) first.

The app talks to the backend only through the generated `ListoraAPI` Swift package in
`packages/api-contract/swift`; see
[its README](../../packages/api-contract/README.md#using-the-contract).

## Prerequisites

- Xcode 26.3 or 27.1 with the iPhone 17 simulator (Xcode > Settings > Components installs the
  iOS runtime). CI builds with 26.3; Xcode 27.1's stricter concurrency checks pass too, and
  warnings stay errors on both. The tests reuse that simulator and never create one. To run the
  app or its tests on an iPad, create an iPad simulator once and name it in `IOS_SIMULATOR`
  ([iPad](#ipad)).
- XcodeGen, SwiftLint, and SwiftFormat from Homebrew:

  ```sh
  brew install xcodegen swiftlint swiftformat
  ```

  The `make` targets stop with this hint when a tool is missing.

## Commands

Run these from the repository root.

| Command                      | What it does                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| `make ios-generate`          | Generate `apps/ios/Listora.xcodeproj` from `project.yml`                               |
| `make ios-open`              | Generate the project and open it in Xcode                                              |
| `make ios-build`             | Build the app, Share Extension, and packages for the simulator                         |
| `make ios-test`              | Run package, unit, and UI tests on the simulator, the UI tests in the local stack      |
| `make ios-unit-test`         | Only the package and unit tests (no backend)                                           |
| `make ios-ui-test`           | Only the UI tests, in the local stack; `IOS_UI_SHARD=2/3` runs one CI shard            |
| `make ios-build-for-testing` | Build the app and every test target; `IOS_PREBUILT=1` then skips the tests' own build  |
| `make e2e-full`              | The full-stack suite (`FullStackUITests`; docs/features/e2e.md)                        |
| `make ios-lint`              | SwiftLint (strict) and the SwiftFormat check                                           |
| `make ios-format`            | Rewrite Swift files with SwiftFormat and apply SwiftLint fixes                         |
| `make ios-clean`             | Delete the generated project and `.build/ios`                                          |
| `make ios-tag-fixtures`      | Re-render the tag-reading test photos (see Tag reading)                                |
| `make ios-batch-fixtures`    | Re-render the batch hauls and record their Vision signals (docs/features/batch.md)     |
| `make ios-app-icon`          | Render the app icon from its SVG sources (see App icon)                                |
| `make ios-screenshots`       | Screenshot every screen in four variants (see Design)                                  |
| `make ios-archive`           | Unsigned release archive; needs no Apple account (Releases)                            |
| `make ios-testflight`        | Signed release archive uploaded to TestFlight (Releases)                               |
| `make ios-install-device`    | Install and launch on your own iPhone with a free Apple ID (Installing on your iPhone) |

`make ios-test` writes DerivedData, SwiftPM caches, and the result bundles
(`.build/ios/Unit.xcresult` and `.build/ios/UI.xcresult`) to `.build/ios` in this checkout, never
to `~/Library`. To use a
different simulator, pass its name: `make ios-test IOS_SIMULATOR='iPhone 17 Pro'`. It also needs
the backend's dependencies (`npm ci` at the repository root); see
[Testing against the API](#testing-against-the-api).

## The Xcode project

`project.yml` is the only source of the Xcode project. XcodeGen writes `Listora.xcodeproj` and
the Info.plist files in `Generated/`; both are gitignored. Never edit the generated project:
change `project.yml` and run `make ios-generate`. New Swift files in an existing folder need no
project change, because targets include their whole folder.

| Target           | Type          | Contents                                                                           |
| ---------------- | ------------- | ---------------------------------------------------------------------------------- |
| `Listora`        | App           | `Listora/`: the `@main` entry point; links `AppFeature`                            |
| `ShareExtension` | App extension | `ShareExtension/`: links a shared listing URL to an item; links `ShareLinkFeature` |
| `ListoraTests`   | Unit tests    | `ListoraTests/`: run inside the app against its real bundle                        |
| `ListoraUITests` | UI tests      | `ListoraUITests/`: drive the app, and Safari's share sheet, on the simulator       |

The `Listora` scheme runs every test target, including each package's tests.

## Modules

Code lives in local Swift packages under `Packages/`. The app target only composes them.

```text
Packages/
  Core/          Models and utilities with no screens of their own: AppConfiguration,
                 AppEnvironment, AppVersion, the TagReader protocol with its TagReading model,
                 the VoiceTranscriber protocol, the listing URL parser (ListingURL,
                 SharedContent), the vocabulary's display names (VocabularyName), and what the
                 features share about clients: whose items a screen is about (ClientScope,
                 ClientReference, ItemOwnership) and the sections of a client's page
                 (ClientPageSections), and the words every screen uses with no connection
                 (Offline: SavedCopy, NeedsInternet)
  DesignSystem/  Palette (light and dark colors, the client colors), Typography, Spacing, Radius,
                 Elevation, Motion, Haptics, and the shared components, the photo wall and its
                 bright tags among them (docs/features/design.md)
  APIClient/     The generated ListoraAPI client over URLSession, the signed-in session (Keychain),
                 APIFailure (the contract's error model), the sign-in clients (dev, Cognito), and
                 the answers kept on the device for when there is no connection (Offline:
                 OfflineRead, SavedAnswerStore; docs/features/offline.md)
  Features/      One library per feature:
    AppFeature        The root shell (the tab rail in a narrow window, the sidebar in a wide one)
                      and AppDependencies (composes the features)
    TodayFeature      Today tab (the home): what needs the seller, the money summary, and the
                      morning summary setting
    InventoryFeature  Inventory tab
    AddItemFeature    Add Item tab: guided capture, library import, drafts (GRDB), upload queue
    ReviewFeature     Analysis progress, confidence-first review, cost, price, and the saved item
    TasksFeature      Tasks tab
    SettingsFeature   Profile and settings (opened from the avatar in the Today and Sales
                      headers): the profile (names, photo), help, the legal documents, signing
                      out, deleting the account, and the hidden Diagnostics
                      (docs/features/profile.md)
    SignInFeature     The session and the screens that start it, the app's root while nobody is
                      signed in: welcome with the email, then the code (an emailed code, or the
                      developer sign-in in Dev builds)
    MarketplacesFeature  Marketplaces screen (from Settings): each marketplace's connection
                      health, connecting eBay through ASWebAuthenticationSession, Retry
                      check, and the connection banner Inventory shows
    TagReadingFeature On-device tag reading with Vision (VisionTagReader); no UI
    VoiceInputFeature On-device speech to text for spoken corrections (AppleSpeechTranscriber,
                      and ScriptedVoiceTranscriber for UI tests); no UI
    PhotoSignalsFeature On-device grouping signals of batch photos with Vision
                      (VisionPhotoSignalReader, implementing Core's PhotoSignalReader); no UI
    ShareLinkFeature  The Share Extension's screen (ShareLinkView, ShareLinkModel)
    MarketplaceLinkingFeature  Settings > Link accounts: sign in on a marketplace's own page
                      in a web view and hand Listora its session; Settings > Sale emails
                      (docs/features/marketplace-linking.md)
    PhoneExecutionFeature  The marketplace work Listora hands this phone: the runner, the
                      phone runtime in off-screen web views (Resources/phone-runtime.js, built
                      by `npm run phone:bundle`), handing a check to the seller, and the
                      background tasks (docs/features/phone-execution.md)
    PackCheckFeature  Pack check (Settings > Pack check, Sales > Pack orders): the to-ship
                      list, label and sticker scans (VisionKit), packing, the package photo,
                      item stickers and packing slips through AirPrint
                      (docs/features/pack-check.md)
    ClientsFeature, PickupsFeature, ConsignmentFeature, BackupFeature, ClientUpdatesFeature
                      The consignment side of the app: clients, pickups and the 90-day clock,
                      the money (splits, statements, supplies, take-home), backup, and the
                      updates written for clients. Their targets, test targets, and places in
                      the app are registered ([Consignment features](#consignment-features));
                      their screens are built one feature at a time
```

Dependency rules:

- `Core`, `DesignSystem`, and `APIClient` do not depend on each other or on any feature.
- A feature depends on `Core`, `DesignSystem`, and (when it talks to the API) `APIClient` and
  the generated `ListoraAPI` types, never on another feature. `AppFeature` is the only module
  that imports features; the Share Extension target imports only `ShareLinkFeature`.
- Add a feature as a new target and library product in `Packages/Features/Package.swift`, and
  its tests as a test target there. List new test targets in the scheme in `project.yml`.
- The layout follows the window's horizontal size class and never the device
  (`ShellLayout`): no `UIDevice` idiom check, no `#if` for iPad. A screen that needs more columns
  in a wide window measures its own width (`PhotoCardWall`).
- Views use `Palette`, `Typography`, and `Spacing`, not raw colors, fonts, or numbers, and the
  DesignSystem components (buttons, cards, badges, banners, the bottom action bar) instead of
  styling their own. `PaletteTests` checks that every text color meets WCAG AA contrast on every
  background in both light and dark mode; `ComponentLayoutTests` checks tap targets and wrapping
  at the largest text size.
- Tests use Swift Testing (`import Testing`); UI tests use XCTest.
- A feature that other features use without UI (such as `TagReadingFeature`) implements a
  protocol from `Core`. `AppDependencies` builds the implementation and the features that need
  it receive the protocol, so no feature imports another.
- A feature whose screens another feature opens (`ReviewFeature`, opened from Add Item) is
  handed over as a view builder (`ItemReviewDestination`), with the request and outcome as value
  types in `Core` (`ItemReviewRequest`, `ItemReviewOutcome`).

## iPad

The app runs on iPad as the same app (`TARGETED_DEVICE_FAMILY: '1,2'` in `project.yml`): an
iPhone stays upright, an iPad turns every way and its window can be any size (Split View, Slide
Over, iPadOS 26's windows). `ShellView` (AppFeature) lays the signed-in app out by the window's
horizontal size class:

- **Narrow** (an iPhone, an iPad's Slide Over or the small side of a split): the tab rail under
  the tabs, as before.
- **Wide** (an iPad full screen or the large side of a split): a sidebar beside the tabs' screens
  instead of the rail (`Sidebar`): the five areas, then the clients (Everyone, each client by
  number with their color, My own) once the Clients feature lists them, and the seller's profile
  at the foot, which opens Settings. A client's row opens their page beside the sidebar.

The tabs' screens are one `TabView` of the five tabs in both layouts, at the same place in the
view tree, so turning or resizing an iPad keeps every screen's state; only the rail and the
sidebar trade places. A client's page lies over the tabs, not among them: a sixth tab is one too
many for a narrow window, which moves every tab past the fourth into the system's More list (it
once put Sales behind a back button). The tab under a client's page is kept (`ShellSelection`),
so a window that narrows shows that tab again and one that widens shows the page again.

What a screen needs to be right in a wide window:

- A navigation bar keeps the screen margin on each side (`BrandAppearance`). UIKit measures a
  bar's margin from the window's edge, and beside the sidebar the bar starts 280 points in, so
  a large title and the search field sat flush against the sidebar.
- A sheet is a small form in a wide window unless it says otherwise. Settings holds whole
  screens (Money, Pickups, Backup, Client updates), so it opens as a page
  (`presentationSizing(.page)`), where Money has room for its two columns.
- What is as wide as its screen on an iPhone needs a limit: an item's photo keeps a three by two
  frame and its tag stops at `Layout.readableWidth`.
- Words that name the device use `ThisDevice.name` (Core): "Saved on this iPad." The server's
  own words about the device that runs the marketplaces are shown as they come.
- A container that gets an accessibility identifier is made a container first
  (`accessibilityElement(children: .contain)`): on a plain stack the identifier replaces every
  one of its children's. `disabled` goes after `accessibilityElement(children: .ignore)`, or the
  one element that results reads as enabled.
- A view that loads something hangs its `task` on a view that is always there: on a `Group`
  around content that is not there yet the task never starts (the split on a client's sale).
- A background on a view pinned under the navigation bar (`safeAreaInset(edge: .top)`) reaches
  up under the bar unless it is told its edges, and there it paints over a large title, which
  the system draws under it: Inventory's title was a blank band. Inventory's quick filters keep
  their background within the filters, and let it reach up only once items have scrolled under
  the bar, where it keeps them from showing through (`quickFilters(_:attention:itemsUnderBar:)`).
  The accessibility tree names a title that is painted over all the same, so the UI test reads
  its pixels (`contrastInside()`, in `InventorySortUITests`).

The simulator tests run on one simulator, the iPhone 17 by default. An iPad simulator is not made
for you; create one once (any iPad of an installed iOS runtime), then name it:

```sh
xcrun simctl create 'Listora iPad' 'iPad (A16)'
make ios-unit-test IOS_SIMULATOR='Listora iPad'
make ios-ui-test IOS_SIMULATOR='Listora iPad' IOS_UI_TESTS='-only-testing:ListoraUITests/ShellUITests'
```

`ShellUITests` checks the frame on whichever it runs on (the sidebar on an iPad in both
orientations, the rail on an iPhone) and, with `TEST_RUNNER_LISTORA_SCREENSHOT_DIR=<folder>`,
saves a screenshot of each step there. The whole UI suite runs on either: a test reaches the five
areas through `app.areaButton("Sales")` and `app.shell` (`ListoraUITests/TabRail.swift`), which
are the rail's or the sidebar's, never through `app.tabRail` alone. The screens have had their
iPad pass on the simulator (docs/features/design.md, "iPad pass"); the camera, on-device text
reading, speech, and printing are still unproven on a real iPad.

## Consignment features

Clients, pickups, money, backup, and client updates each have a feature target, a test target
(in `Package.swift` and the scheme), and a file in AppFeature that wires them,
`AppDependencies+<Feature>.swift`. Building one of them means adding files to its own folders and
filling in its own wiring file; no shared list changes. What a feature can fill in
(`BusinessFeatures`, built by `AppDependencies.makeBusiness`):

| Slot                                    | Shows as                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------ |
| `clients` (`ClientsShell`)              | The sidebar's client rows and the page each opens (Clients)              |
| `clientPage.register(section)`          | A section of a client's page: `inventory`, `pickups`, `money`, `updates` |
| `screens.register(destination, screen)` | A row of Settings > Business, with an optional line of its own           |
| `refreshers`, `signOutHandlers`         | What it loads when the app opens, and forgets at sign-out                |

A client's page belongs to the Clients feature, and its sections to other features, which may not
import each other. So the page is put together from view builders: each feature registers the
section it draws in `ClientPageSections` (Core), and the page asks for each section's view for the
scope it shows (`ClientScope`: Everyone, one client, My own, To sort). A section nobody registered,
or that answers nil for a scope (no money on the seller's own items), is left out. The same goes
for Settings > Business (`BusinessScreens` in SettingsFeature), the way to these features in a
narrow window: a row shows once its feature registers a screen.

Until those features exist, `LISTORA_SAMPLE_BUSINESS=1` (debug builds, `SampleBusiness`) fills
every slot with invented clients and items drawn on the device, so the shell, the photo wall, and
Settings > Business can be seen and tested with no server.

## Tag reading

`VisionTagReader` (in `TagReadingFeature`) reads photos whose role is `tag`, on the device and
off the main actor. It runs Vision text recognition (accurate, language correction off, Latin
languages only) and barcode detection (EAN-13 including UPC-A, EAN-8, UPC-E, Code 128, QR) on
the upright photo, then a size-tab pass. That pass re-reads the photo in overlapping 3 x 3 tiles,
because the whole-photo pass skips or misreads small isolated sizes such as "M", "8", or "XS".
The result, `TagReading`, holds each line and barcode with its bounding box, and the time each
pass took. `TagReading.upload` is the `ocrLines` and `barcodes` of the contract's `PhotoCreate`,
which the upload queue sends with each tag photo. Reading is cancellable: cancel the task and it
throws `CancellationError` at the next pass or tile.

Vision quirks it handles:

- Vision returns some Latin capitals as Cyrillic or Greek look-alikes ("AСMЕ"), even with Latin
  languages only. Lines whose only non-Latin letters are such look-alikes are folded to Latin.
- The simulator cannot run the current barcode detector (revision 4 fails, revision 3 finds
  nothing), so in the simulator the reader uses revision 2 on the CPU. Devices always use the
  current revision, which the simulator tests therefore do not exercise.

The tests read synthetic tag photos in
`Packages/Features/Tests/TagReadingFeatureTests/Fixtures`, with their expected text and barcodes
in `manifest.json`. `Tools/generate-tag-fixtures.swift` draws them (system fonts, GS1 bar tables,
Core Image's Code 128 and QR generators); nothing is downloaded. To change a fixture, edit the
generator and run `make ios-tag-fixtures` on a Mac, then commit the images and manifest. A test
fails if the whole-photo pass starts reading a size-tab fixture on its own, so the fixtures keep
exercising the size-tab pass.

## Share Extension

Sharing a marketplace listing (from Safari, or from the eBay, Depop, Poshmark, or Mercari app)
to **Listora** links it to an inventory item. The extension:

- reads only what the share carries: its URLs, text, and title (`SharedItems`). It never loads
  the page. `ListingURL` recognizes the marketplace and listing id, including share short links
  such as `posh.mk/...` (kept as given; only the marketplace knows their listing id). The server
  parses the URL again (`linkItemListing`) and has the last word; both parsers are tested
  against `packages/shared/fixtures/listing-urls.json`.
- lets the user search their items by title, brand, or SKU (the system's Scan Text button reads
  a SKU from a label), or create an import placeholder item with the next SKU
  (`importSharedListing`), then asks them to confirm.
- records the link as confirmed by the user and shows the server's status label as given
  ("Active (you confirmed)"), never "confirmed by <marketplace>". A failed link shows the
  server's message; a retryable one offers Try again with the same Idempotency-Key.
- is signed in when the app is: the session (`AccessGrant`) is a keychain item in the App
  Group's access group (`SESSION_KEYCHAIN_GROUP`, read as `AppConfiguration.sessionKeychainGroup`
  by `KeychainAccessGrantStorage.session(accessGroup:)`), which both the app and the extension
  use; personal device builds use a Keychain Sharing group instead
  ([Installing on your iPhone](#installing-on-your-iphone)). A session an earlier build kept in the app's default group moves
  into the App Group on the first launch, and signing out removes it from both. The App Group (`APP_GROUP_IDENTIFIER` in `Config/Base.xcconfig`,
  `group.com.listora.app.dev` in Dev) is in both targets' entitlements. It is a placeholder
  until the Apple Developer account registers it (gate G-Apple); simulator builds need no team.

`ShareExtensionUITests` drives the real flow: it opens a page in Safari that shares a Poshmark
link with the Web Share API (so no marketplace page is loaded), picks Listora in the share
sheet, and links the listing against `StubAPIServer`, an HTTP server inside the test runner. The
app hands the extension a session and the stub's URL through Dev-only launch variables
(`DebugLaunchOptions`): `LISTORA_DEV_ACCESS_TOKEN` signs the app in, and
`LISTORA_DEV_API_BASE_URL` is stored in the App Group (`DevOverrides`) for the extension to
read; a launch without it removes it. Both are read only by Debug builds and only in Dev.

## App icon

The icon is Looptag (docs/features/design.md, "Brand"): the `AppIcon` set in
`Brand/AppIcon.xcassets`, named by `ASSETCATALOG_COMPILER_APPICON_NAME` in `project.yml`. Both
the app and the Share Extension include the catalog and name the icon; the share sheet itself
shows the containing app's icon. The set holds three 1024 x 1024 PNGs, and Xcode derives every
smaller size from them:

| File                 | Appearance | Source                      | Requirements                                   |
| -------------------- | ---------- | --------------------------- | ---------------------------------------------- |
| `AppIcon.png`        | Default    | `Brand/app-icon-light.svg`  | Opaque (no alpha channel); App Store icon too  |
| `AppIcon-Dark.png`   | Dark       | `Brand/app-icon-dark.svg`   | Transparent background; iOS draws the backdrop |
| `AppIcon-Tinted.png` | Tinted     | `Brand/app-icon-tinted.svg` | Grayscale on transparent; iOS applies the tint |

The SVGs are the source and the PNGs are generated: never edit a PNG by hand. To change the
icon, edit the SVGs (the mark's geometry is `Brand/looptag-mark.svg`, which `BrandTests` keeps in
step with the app's `Looptag`) and run `make ios-app-icon`, which needs `rsvg-convert` (`brew
install librsvg`). It renders each SVG with `Tools/render-app-icon.swift` and drops the alpha
channel from the default icon; the same SVGs always render the same PNGs. Commit the PNGs with
the SVGs. `make ios-test` and `make ios-archive` check that the built app and Share Extension
name the `AppIcon` asset.

## Design

The visual language (palette, type scale, spacing, motion, haptics, components) and the UI audit
are in [docs/features/design.md](../../docs/features/design.md). `make ios-screenshots
IOS_SIMULATOR='<name>'` runs `ScreenshotTourUITests`, which visits every screen against
`StubAPIServer` and the fake camera (the review flow against the local stack, which the target
starts, like `ios-test`), once each in light and dark mode at the default and the
largest accessibility text size, and writes PNGs to `.build/ios/screenshots/<variant>/` (set
`IOS_SCREENSHOT_DIR` to write elsewhere). It switches the simulator's appearance and text size
and puts them back afterwards. `make ios-test` skips the tour, which runs only when the test
runner has `LISTORA_SCREENSHOT_DIR`. `AccessibilityAuditUITests` runs Xcode's accessibility
audit on the main screens as part of `make ios-test`.

## Add Item: capture, drafts, and uploads

`AddItemFeature` turns photos into a draft on the phone and uploads it in the background.
`AppDependencies` builds its `AddItemEnvironment`.

- **Capture.** On a device, "Take photos" opens a guided camera (AVFoundation): front, back,
  tag, then any number of flaws and details, each shot getting its step's role. The simulator
  has no camera, so it offers "Import photos" (PhotosPicker) only; imported photos get roles from
  their order (front, back, then detail). The camera is a `CameraSource`; in debug builds
  `LISTORA_FAKE_CAMERA=<folder>` swaps in `FixtureCamera`, which "takes" the folder's JPEGs, so
  the guided capture runs in the simulator (`CameraCaptureUITests`, the screenshot tour).
- **Preparation** (`PhotoPreparation`): every photo is decoded upright, resized to at most 2048
  px on the long edge, and re-encoded as JPEG without any metadata, so no GPS location leaves
  the phone. `BlurDetector` scores sharpness (variance of the Laplacian at 1024 px) and capture
  asks "Retake or keep?" for a blurry shot; the editor marks it.
- **Editing.** The draft editor reorders (drag, or "Make cover"), removes, crops, and sets each
  photo's role. Cropping replaces the photo with a new one.
- **Background cleanup.** "Clean background" on a photo (not a tag photo) lifts the item onto a
  plain, light backdrop (#F7F7F5) on the phone, with no AI service (`BackgroundCleanup`): Vision's
  foreground instance mask (the Photos app's subject lifting) finds the item, which keeps its
  place and size in the frame. Like a crop, the cleaned image replaces the photo and uploads as a
  new one, but the original stays on this iPhone (`draftPhoto.originalFileName`), so Undo puts it
  back byte for byte, and uploads it again. A crop, or removing the photo, removes the original.
  The simulator cannot run Vision's segmentation models ("Could not create inference context"),
  so there `EdgeColorSubjectMasker`, a stand-in with no model, lifts what does not match the
  colors along the photo's edge; devices always use Vision, which the simulator tests therefore
  do not exercise (`BackgroundCleanupTests` has a device-only test for it).
- **Drafts** live in a GRDB (SQLite) database with the photo files in Application Support
  (`DraftDatabase`; schema changes only through new migrations). A draft and its upload progress
  survive the app being closed.
- **Upload queue** (`PhotoUploader`, steps chosen by the pure `UploadPlanner`). For each draft it
  creates the server item (`createItem`, as the draft's owner's), and for each photo it reads tag photos on the device
  (`TagReader`), requests an upload session, sends the bytes from the file through a background
  `URLSession` (they keep going while the app is suspended), and attaches the file with its role
  and tag reads. Then it sends role and order changes and deletes what the user removed (a
  `serverDeletion` row records each). Every request has a stored `Idempotency-Key`, so after a
  relaunch the queue resumes where it stopped: a photo whose transfer was interrupted first asks
  `getUploadSession` what arrived. A failure the server answered retries by `RetryPolicy` (2 s
  doubling to 5 minutes, with jitter, 8 attempts), then stops with the server's reason and a
  Retry button. Nothing is sent while signed out; a `401` signs out and the queue waits for the
  next sign-in. With no connection nothing stops: a request that got no answer counts against
  no draft or photo, the whole queue waits, and it goes on by itself, in the same order, when
  the connection is back ([offline.md](../../docs/features/offline.md)). `createItem` also
  carries a creation key that lasts, so an item sent again days later is the same item.
- **Status.** Each photo shows Waiting to upload, Reading tag, Uploading, Retrying (n of 8), Sign
  in to upload, Waiting for internet, Upload failed, or Uploaded; "Uploaded" means the server
  attached the photo with its current role. The draft says "Saved to Listora" only when every
  photo is attached in order, and "Saved here. It uploads on its own once you're back online."
  while the queue waits for a connection.
- **Review item** opens the review once the draft is saved to Listora. Tapped earlier, it waits
  for the upload, then opens it. When the item is saved, the draft leaves this iPhone (its server
  item stays: `DraftStore.completeDraft`).

- **Listing for.** For a seller with clients, the bar above the actions says whose the items
  being added are: a client and the pickup their bag came in, or My own. The choice stays until
  the seller switches, every draft and batch keeps the one it was started under, and the queue
  sends it with the item's creation, where a client's item takes the client's next code; until
  the server has answered, the draft says "Code on the way". The choice also starts a client's
  pickup on today's date, the camera and the batch's screens say whose bag it is the whole time,
  and the review moves an item to another client or to My own through the clients' item sheet.
  How it works, with no internet too, is in
  [docs/features/batch.md](../../docs/features/batch.md#listing-for).

- **Batch mode.** The One item / Batch switch above the actions shoots or imports a whole haul,
  splits it into items on the device, and makes each confirmed item a draft of its batch, which
  the queue creates in the server batch and submits once uploaded. How it works is in
  [docs/features/batch.md](../../docs/features/batch.md).

- **Tag reading results.** A tag photo's screen shows what on-device reading found, as read:
  the text lines and barcodes, or that nothing was found or reading failed. The device never
  interprets them; the server does.

The queue's tests (`AddItemFeatureTests`) run the real generated client and URLSession transport
against `FakeListoraServer` through a `URLProtocol` stub, including resume after a relaunch,
retries, and failures that stop. The UI tests import the photos in `ListoraUITests/Fixtures`
through debug-only launch variables: `LISTORA_FIXTURE_PHOTOS=<folder>` makes "Import photos"
add that folder's JPEGs, `LISTORA_FAKE_CAMERA=<folder>` makes the camera take them, and
`LISTORA_RESET_LOCAL_DATA=1` starts with no drafts, signed out (on the welcome screen). A test of
the tabs that needs no server calls `signInWithoutServer()` (`SignedInLaunch.swift`): a dev
session against an address nobody answers at.

### Testing against the API

`make ios-test` (its `ios-ui-test` half) runs the UI tests inside the local stack (`packages/e2e`): the API and the worker
from this checkout with the fake drivers (dev sign-in, local photo storage, the fake AI
provider answering from `ListoraUITests/FakeAI/default.json`), on a scratch database of this
checkout's `scripts/dev-db.sh` cluster and a port of its own, with a signed-in test user. It
hands the API's URL and the session to the UI tests through xcodebuild's `TEST_RUNNER_`
variables, and the tests pass them to the app with the Dev-only launch variables above:
`LISTORA_DEV_API_BASE_URL=<url>` and `LISTORA_DEV_ACCESS_TOKEN=<token>` (with
`LISTORA_DEV_ACCESS_EMAIL`).
`ReviewFlowUITests` takes a fixture item from a draft through review and price to a saved item
with a SKU, then reads it back from the API. The stack's logs are in `.build/ios/e2e-logs`.

Rules for UI tests that hold up on CI's slower, freshly erased simulator, and on an iPad:

- An `async` test checks its steps with `try require(...)` (`ListoraUITests/Require.swift`), not
  `XCTAssert`: `continueAfterFailure = false` does not stop an `async` test, so one failed step
  otherwise runs every later wait out to its timeout, up to the 5-minute allowance.
- A system permission alert is tapped until it has closed. A tap while it is still animating in
  is dropped on CI. A test that meets one resets that permission first (for example
  `app.resetAuthorizationStatus(for: .photos)`), so a local run takes the same path as CI's
  erased simulator.
- A row far down a list does not exist until it scrolls in, and an iPad's sheet is shorter than
  an iPhone's screen: scroll with `app.scroll(to:)` (`Scrolling.swift`), which swipes whether or
  not the element exists yet, and pass the sidebar as its `in:` for a sidebar row.
- A row can scroll under a bottom action bar, where XCUITest still calls it hittable and taps
  the bar: bring it clear first with `scrollClear(of:in:)`.
- A field is typed into with `typeChecked` or after `tapForFocus()` (`Require.swift`): a tap
  while its sheet is still coming up is dropped, and typing without the focus fails the test.
- A test that waits for Today waits with `app.waitForToday()`: a fresh stack's Today is "You're
  all caught up", with no count of cards.
- The stack's one account is shared by every test of a run, so what a test finds in it depends on
  the tests before it: clients, sales, a pickup shot today. A test that adds the seller's own
  items first says so with `app.listAsMyOwn(in:)` (`ListingFor.swift`), since Add Item waits for
  that choice once the account has a client. A test whose words depend on the account's history
  (a scan's call is scaled to its sales) signs in to an account of its own,
  `stack.freshAccount()`; the stack's seeds still go to the shared one. A test that looks for
  what it just made looks for it by what only it has ("No items yet"), not for the first of its
  kind.
- An identifier on a row replaces the identifiers of the buttons inside it. Put it on the row's
  words, or make the row a container first (`.accessibilityElement(children: .contain)`).
- A text field's hint or error line is read with the field (its accessibility hint), so it is
  not an element a test can find: check what the error does (the button it keeps off).
- A screenshot is saved with `uprightPNG` (`Screenshots.swift`), which turns it upright when the
  iPad is on its side.
- Nothing animates forever with `repeatForever`. XCUITest waits up to a minute for the app to
  be idle before each tap. A looping effect is drawn from a `TimelineView` (the skeleton
  shimmer).

To run those UI tests from Xcode, start the stack with
`npm run e2e:stack -- --fake-ai-fixtures apps/ios/ListoraUITests/FakeAI`, which prints the
`LISTORA_E2E_*` values, and set them in the test action's environment. Without them the tests
skip.

## Review and price

`ReviewFeature` takes a draft's server item from analysis through review, cost, and price to a
saved inventory item, and `InteractionMeter` (in `Core`) measures each item's active time and
taps. How they work is in [docs/features/review.md](../../docs/features/review.md).

### Signing in

The app shows its tabs only while someone is signed in. Signed out, its root is the welcome
screen (`SignInFlowView`, SignInFeature): the Listora name, a one-line value statement, and the
email; Continue requests a code, and the code screen takes it typed, pasted (`PasteButton`), or
autofilled (`.oneTimeCode`), signs in by itself when a whole code arrives at once, and offers a new
code after a 30-second cooldown. A wrong or expired code, no connection, and an email that cannot
sign in each have their own message ([docs/features/auth.md](../../docs/features/auth.md) has
the drivers). `SignInModel` runs the steps and follows the session (`AccessTokenStore.changes()`,
and an expiry check on returning to the app), so signing out in Settings, a `401` from the API, a
refresh the user pool refuses, or a dev session that expires brings the welcome screen back,
saying the session ended when the person did not sign out. Deleting the account (Settings) ends
the session at once but keeps its result, with the marketplaces to revoke by hand, on screen until
Settings closes (`signOutKeepingScreen()`). A screen that still finds itself
signed out shows a Sign in button that does the same. `SignInUITests` drives it against
`StubAPIServer`'s dev sign-in. The build picks how the code arrives:

- **Dev builds** have the developer sign-in: enter an email, tap Continue, and enter the
  code the API prints to its log (`AUTH_DRIVER=dev`). These `/dev/auth` endpoints are outside
  the OpenAPI contract, so `DevSignInClient` calls the API without the generated client.
- **Staging and Prod builds** sign in with the environment's Cognito user pool:
  `CognitoSignInClient` (APIClient) calls Cognito's `InitiateAuth` (`USER_AUTH`, preferring
  `EMAIL_OTP`), the pool emails the code, and `RespondToAuthChallenge` exchanges it for the
  pool's tokens. The app client is public, so these calls need no AWS credentials. The session's
  bearer token is the ID token, and `AccessTokenStore` renews it with the refresh token (one
  refresh at a time, 5 minutes before it expires) for 30 days; the Share Extension renews it
  the same way. Signing out revokes the refresh token. A build without `COGNITO_CLIENT_ID` says
  on the welcome screen that it cannot sign in.

The session is kept in the Keychain, in the App Group's access group (Share Extension).

## Environments

Each build configuration reads one xcconfig file in `Config/`, and `AppConfiguration` reads the
values from Info.plist at launch. A missing or invalid value stops the app at launch with an
error that names the key.

| Configuration     | xcconfig                  | Server                                              | Sign-in                            | Bundle id suffix |
| ----------------- | ------------------------- | --------------------------------------------------- | ---------------------------------- | ---------------- |
| `Dev-Debug`       | `Config/Dev.xcconfig`     | `API_BASE_URL`: `http://127.0.0.1:3000` (local API) | the local API's dev driver         | `.dev`           |
| `Staging-Release` | `Config/Staging.xcconfig` | `API_BASE_URL`: a placeholder `.invalid` host       | none until staging has a user pool | `.staging`       |
| `Prod-Release`    | `Config/Prod.xcconfig`    | none baked in: found from a signed settings file    | the pool the settings file names   | none             |

- Run and test use `Dev-Debug`; archive uses `Prod-Release`. The build type is part of each
  name because Xcode gives Swift packages debug settings only for configurations whose name
  contains "Debug".
- **`Prod-Release` is the build to install on a seller's iPad or iPhone.** It finds its server
  ([docs/features/server-discovery.md](../../docs/features/server-discovery.md)): it carries no
  API address, sign-in pool, or photo host. It fetches a small signed settings file from
  `SERVER_DISCOVERY_URLS` (a file on this repository's `app-config` branch), accepts it only when
  a key in `SERVER_DISCOVERY_PUBLIC_KEYS` signed it, keeps the last good one on the device, and
  shows "Listora is being set up" until one exists. Moving the backend means publishing a new
  file with `scripts/app-config`, not a new build: after a deploy, run
  `node scripts/app-config/app-config.ts sign` with the values the deploy printed, publish, and
  check with `verify --published`. `Config/Prod.xcconfig` must name no `API_BASE_URL` or
  `COGNITO_CLIENT_ID`; `AppConfiguration` refuses a build that names both a discovery address and
  a server of its own.
- Dev uses plain HTTP so the simulator can reach `npm run dev:api` on this Mac. Staging must use
  HTTPS, and so must every address in a settings file; `AppConfiguration` and the settings check
  reject anything else.
- Only the Dev Info.plists (the app's and the Share Extension's) carry the ATS local-networking
  exception (`NSAllowsLocalNetworking`). XcodeGen derives them from the shared plists, and
  `make ios-check-ats` (part of `make ios-test`) fails if Staging or Prod would ship it.
- The Staging host ends in `.invalid` and never resolves until it is set. Staging's domain
  arrives with the staging AWS account (gate G-AWS, T-30). Staging signs in once
  `COGNITO_REGION` and `COGNITO_CLIENT_ID`, the user pool's region and its iPhone app client, are
  set in `Config/Staging.xcconfig` (`Base.xcconfig` leaves both empty); an empty client id is a
  build that cannot sign in, not an error.
- To point Dev at a different port or host (for example a LAN address for a physical device),
  copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig` (gitignored) and set
  `API_BASE_URL` there.
- No configuration value is a secret. Never put credentials in an xcconfig file. The key that
  signs the settings file is not in the repository: only its public half is, in
  `Config/Prod.xcconfig`.

## Installing on your iPhone

`make ios-install-device` builds the app for the iPhone connected to this Mac, signs it with the
Apple ID signed in to Xcode, installs it, and launches it (`scripts/ios-install-device.sh`). A
free Apple ID works: Xcode gives it a Personal Team, which needs no Apple Developer Program
account. It builds `Prod-Release` by default, the build for a seller's device: the app finds its
server from the published settings file and signs in with the pool that file names
([Environments](#environments)); `IOS_DEVICE_CONFIGURATION=Dev-Debug` builds Dev instead (Dev
also needs a LAN `API_BASE_URL` in `Config/Local.xcconfig`).

The signing values live in `Config/Device.xcconfig` (gitignored). The command passes
`Config/PersonalTeam.xcconfig`, which includes it, to `xcodebuild -xcconfig`, so its values
override the configuration's without changing the committed Dev, Staging, or Prod settings that
the paid account will use:

- `DEVELOPMENT_TEAM`: the Personal Team's 10-character id.
- `BASE_BUNDLE_IDENTIFIER`: a bundle id prefix of your own, such as `com.yourname.listora`. A
  free team cannot register an id another team owns, and `com.listora.app` is kept for the paid
  account. The Share Extension's id (the app's plus `.share`) follows it.

A Personal Team cannot register App Groups (Xcode makes its provisioning profiles with an empty
App Group list), so `PersonalTeam.xcconfig` also swaps the App Group entitlement for a Keychain
Sharing group of the team, `<team id>.<prefix>.session` (`Config/PersonalTeam.entitlements`),
and keeps the session there (`SESSION_KEYCHAIN_GROUP`). The app and the Share Extension still
share the signed-in session. Each target's own group (`<team id>.<its bundle id>`) is listed
first, so an item that names no group stays with the target that kept it, and the app keeps the
marketplace sessions in its own (`PHONE_KEYCHAIN_GROUP`), never the shared one. Nothing in Staging or Prod needs the App Group itself; only Dev's
launch overrides (`DevOverrides`) do, so a personal Dev build ignores `LISTORA_DEV_API_BASE_URL`.

One-time setup:

1. In Xcode > Settings > Accounts, click +, choose Apple ID, and sign in.
2. Copy `Config/Device.xcconfig.example` to `Config/Device.xcconfig` and set both values. With
   `DEVELOPMENT_TEAM` empty, the command prints the team id of each signing certificate on this
   Mac. Xcode does not show the id, and signing in makes no certificate, so make one first: in
   Xcode > Settings > Accounts, select the Personal Team, click Manage Certificates, click +,
   and choose Apple Development.
3. Connect the iPhone with a cable, unlock it, and tap Trust.
4. On the iPhone, turn on Settings > Privacy & Security > Developer Mode, restart it, and tap
   Turn On.
5. Run `make ios-install-device`. The first build registers the bundle ids and the iPhone with
   the team (`-allowProvisioningUpdates`). If the iPhone then says "Untrusted
   Developer", open Settings > General > VPN & Device Management, tap your Apple ID under
   Developer App, tap Trust, and run the command again.

With several iPhones connected, pass one: `make ios-install-device IOS_DEVICE='<name or UDID>'`
(`xcrun devicectl list devices` lists them).

Limits of a free Apple ID:

- **The build expires after 7 days.** The app then stops opening. Connect the iPhone and run
  `make ios-install-device` again; it reinstalls over the old build, keeping the app's data and
  its signed-in session.
- At most 3 apps installed from Xcode on a device at a time, and 10 new bundle ids a week.
  Changing `BASE_BUNDLE_IDENTIFIER` uses 2 (the app and the Share Extension).
- No App Groups (see above), and none of Push Notifications, In-App Purchase, or Sign in with
  Apple; those need the paid account.

## Releases

Release builds are plain `xcodebuild`, run by `scripts/ios-release.sh` (no fastlane). Signing
uses an App Store Connect team API key, never a personal Apple ID.

| Command               | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| `make ios-archive`    | Archive `Prod-Release` without signing, then check the archive           |
| `make ios-testflight` | Archive with automatic signing, then sign for distribution and upload it |

Both take `IOS_RELEASE_CONFIGURATION` (`Prod-Release`, the default, or `Staging-Release`) and
`IOS_BUILD_NUMBER` (the CFBundleVersion, a whole number; required for TestFlight). For example
`make ios-archive IOS_RELEASE_CONFIGURATION=Staging-Release IOS_BUILD_NUMBER=7` writes
`.build/ios/archives/Listora-Staging-Release-unsigned.xcarchive`. After archiving, the script
checks that the app and the Share Extension have the same version and build number, that the
extension's bundle id is the app's plus `.share`, that the app is the requested environment, that
it and the Share Extension name the `AppIcon` icon, and that the app has no ATS exception. The unsigned archive cannot be installed or uploaded; it proves
that the release configuration compiles and archives without credentials.

`make ios-testflight` reads `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`,
`APP_STORE_CONNECT_PRIVATE_KEY` (the contents of the `.p8` file), and `APPLE_TEAM_ID` from the
environment (see `.env.example`), and stops before building when one is missing. It writes the
key to a private temporary file that it deletes when it ends.

### Uploading a TestFlight build

1. Merge the change to `main`. To start a new version, raise `MARKETING_VERSION` in
   `Config/Base.xcconfig` in that change.
2. In GitHub, open Actions > **TestFlight** > Run workflow, keep the `main` branch, and choose
   `staging` (the Listora Staging app) or `prod` (the Listora app). The run waits for the
   approval rules of the `ios-staging` or `ios-prod` environment.
3. The workflow (`.github/workflows/testflight.yml`, macOS runner) first checks that the four
   secrets exist and stops with an error naming any that are missing. Then it runs
   `make ios-testflight` with the build number set to the workflow's run number.
4. When the run succeeds, App Store Connect processes the build (usually a few minutes) and it
   appears in TestFlight for internal testers. External testing needs Beta App Review.

The run number goes up by one for each run of the workflow, for both apps, so build numbers
always increase. Re-running a run reuses its number; if that run already uploaded, App Store
Connect rejects the duplicate, so a build is never replaced. Renaming or recreating
`testflight.yml` restarts the run number; if that ever happens, raise `MARKETING_VERSION` before
the next upload, because App Store Connect needs a build number it has not seen for the version.

The workflow never runs on pushes or pull requests (macOS minutes cost 10 times Linux minutes).

### One-time setup (gate G-Apple)

What the owner creates once the Apple Developer Program account exists. The ids below use the
placeholder `BASE_BUNDLE_IDENTIFIER` (`com.listora.app`, in `Config/Base.xcconfig`). If that id
is taken, choose another, change `BASE_BUNDLE_IDENTIFIER` (the only place it is set), and use
the new one everywhere below.

1. **Team id.** Enroll as an organization (needs a D-U-N-S number). Note the 10-character team
   id from developer.apple.com > Account > Membership details.
2. **Bundle ids.** In Certificates, Identifiers & Profiles > Identifiers, register explicit App
   IDs:

   | App             | App id                    | Share Extension id              |
   | --------------- | ------------------------- | ------------------------------- |
   | Listora (Prod)  | `com.listora.app`         | `com.listora.app.share`         |
   | Listora Staging | `com.listora.app.staging` | `com.listora.app.staging.share` |

   Dev (`com.listora.app.dev`) is only for running on a device from Xcode; automatic signing
   registers it when needed.

3. **App Groups.** Register `group.com.listora.app` and `group.com.listora.app.staging`, and
   enable the App Groups capability with its environment's group on both the app id and the
   Share Extension id. The app and the Share Extension share the signed-in session through it
   (see [Share Extension](#share-extension)). Later tasks enable more capabilities on the app
   ids the same way (Sign in with Apple with the app's Cognito sign-in, In-App Purchase in T-28,
   Push Notifications).
4. **App records.** In App Store Connect > Apps > New App, create two iOS apps: **Listora** with
   bundle id `com.listora.app`, and **Listora Staging** with `com.listora.app.staging`. Staging
   is only ever distributed through TestFlight.
5. **API key.** In App Store Connect > Users and Access > Integrations > App Store Connect API >
   Team Keys, generate a key (for example "GitHub TestFlight") with the **Admin** role. Automatic
   signing creates provisioning profiles and signs with a cloud-managed distribution
   certificate, which lower roles cannot do; individual keys cannot use the provisioning
   endpoints at all. Download the `.p8` file (Apple offers it only once), and note the key id
   and the issuer id shown on that page.
6. **GitHub environments.** In the repository's Settings > Environments, create `ios-staging`
   and `ios-prod`, limit both to the `main` branch, and add required reviewers to `ios-prod`.
   Add these secrets to each (the same key can serve both):

   | Secret                          | Value                                              |
   | ------------------------------- | -------------------------------------------------- |
   | `APP_STORE_CONNECT_KEY_ID`      | The key id                                         |
   | `APP_STORE_CONNECT_ISSUER_ID`   | The issuer id                                      |
   | `APP_STORE_CONNECT_PRIVATE_KEY` | The whole `.p8` file, BEGIN and END lines included |
   | `APPLE_TEAM_ID`                 | The team id                                        |

   These environments are separate from the AWS `staging` and `prod` deploy environments, so the
   Apple key and the AWS deploy role never share one.

7. **App icon.** App Store Connect rejects an upload without an app icon. The app ships the
   Looptag icon (see App icon).

Notes:

- `ITSAppUsesNonExemptEncryption` is `false` in Info.plist, so TestFlight does not ask the export
  compliance question for each build.
- Each fresh runner has no development certificate, so the signed archive step may create one
  ("Created via API" in Certificates). If they pile up toward Apple's limit, revoke the old ones;
  distribution signing is cloud-managed and is not affected.
- If the key leaks, revoke it in App Store Connect, generate a new one, and replace the secrets.
