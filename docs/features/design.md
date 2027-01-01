# Listora design

How the app looks and behaves on iPhone and iPad: the design system in the `DesignSystem` package (Hang Tag,
below), the rules every screen follows, and the UI audits behind it. The code conventions are in
[apps/ios/README.md](../../apps/ios/README.md); this file is about what the user sees.

## Principles

1. **Honest status first.** A status is shown in the server's words, in full, with one of six tones. Only
   `success` looks done (green, a check), and it is used only for what a marketplace read-back
   or the user confirmed. Work in progress is blue, a step that only the user can move on is
   amber, a failure is red and always comes with Retry or a way forward.
2. **One-handed.** The main actions of a screen sit in a bar at the bottom (`bottomActionBar`),
   within thumb reach: Take photos, Import, Add photos, Crop. The camera's shutter is at the
   bottom center.
3. **Camera first.** Adding an item starts with the guided shots (front, back, tag, flaws and
   details); the photo library is the second choice.
4. **No dead ends.** Every empty, failed, or signed-out screen says what happened and offers the
   next step as one clear button.
5. **Readable for everyone.** Every color pair passes WCAG AA (4.5:1) in light and dark mode,
   every style follows Dynamic Type, every control is at least 44 points, and every control has
   a VoiceOver label.

## Design system v2

All of it is in `apps/ios/Packages/DesignSystem`. Views use these names, never raw colors, fonts,
or numbers.

### Color (`Palette`)

Forest and clay: a terracotta-clay brand, forest-green text on warm off-white surfaces, and deep
forest surfaces in dark mode. It replaced Blush and plum, which read as too feminine, and was
chosen from three gender-neutral directions (with Sage and sand, and Ink and teal) for an
audience of women and men: warm and earthy rather than pastel, and no generic tech blue.

| Token                                   | Light                         | Dark                              | Use                                       |
| --------------------------------------- | ----------------------------- | --------------------------------- | ----------------------------------------- |
| `background`                            | `#F7F4EE`                     | `#0F1913`                         | Behind everything                         |
| `surface`                               | `#FFFDF9`                     | `#16231B`                         | Cards, rows, sheets                       |
| `surfaceSecondary`                      | `#EEE9DF`                     | `#1F2E25`                         | Wells inside a card: fields, placeholders |
| `separator`                             | `#E0D9CC`                     | `#2C3D32`                         | Hairlines and card borders                |
| `textPrimary` / `textSecondary`         | `#17281E` / `#4C5D52`         | `#EEF2EC` / `#ADBDB2`             | Text                                      |
| `brand` / `brandSoft` / `onBrand`       | `#9C472A` / `#F5E2D8` / white | `#EFA484` / `#43271B` / `#34150A` | Primary actions, selection                |
| `success` / `successSoft`               | `#1F6A3E` / `#E1F0E5`         | `#8CD6A6` / `#16311F`             | Confirmed                                 |
| `info` / `infoSoft`                     | `#37587A` / `#E4EBF2`         | `#A7C2DE` / `#1B2A36`             | Running, checking                         |
| `warning` / `warningSoft`               | `#7F5000` / `#F6ECD5`         | `#EDC476` / `#382C12`             | Needs the user                            |
| `danger` / `dangerSoft` / `onDanger`    | `#A8203F` / `#F9E2E7` / white | `#FF9DB0` / `#461723` / `#3A0A16` | Failed, destructive                       |
| `mediaBackground` / `onMedia` / `scrim` | black / white / black         | same                              | Camera and crop, always dark              |
| `thread` / `rail`                       | `#3C5446` / `#7A5C3E`         | `#8FA597` / `#A88A68`             | The string and the rail (Hang Tag)        |
| `stitch` / `eyelet`                     | `#CDC2AE` / `#D3C29F`         | `#3D5244` / `#6E5E44`             | Stitched edges, the eyelet's ring         |

The palette sheets that compared the three directions (Today, inventory, item, Add Item,
review, price, and Settings, in light and dark mode) are in [design/palette/](design/palette/).

`PaletteTests` checks every text color on every background, every strong color and
`textPrimary` on its soft background, the labels on `brand` and `danger`, and that the brand and
status colors differ from each other, in both modes. The string and the rail carry meaning, so
they reach the 3:1 of meaningful graphics on every background; the stitching stays quieter than
the string, so decoration never reads as a connection.

### Client colors (`ClientColor`)

A seller who sells for clients gives each client a color, which marks that client's items
everywhere: the code tag on a photo card, the stripe under its photo, the mark beside "Client 1"
in the sidebar. The colors are ten bold shades, named and fixed rather than picked freely, so
every one is known to read in both modes. A client's record keeps the name, never a color value,
so the web app later shows the same client in its own rendering of the same name. A name a build
does not know falls back to the color suggested for the client's number
(`ClientColor.named(_:clientNumber:)`); new clients are offered the colors in an order that keeps
the first few far apart (`suggestionOrder`).

Each color has four tokens (`ClientColorTokens`, values in `Palette.swift`): `fill`, the bold
shade; `onFill`, the label on it; and, for text on the app's own surfaces, `ink` with its `soft`
background.

| Name        | Fill (light / dark)   | Ink (light / dark)    | Soft (light / dark)   |
| ----------- | --------------------- | --------------------- | --------------------- |
| `coral`     | `#D9352B` / `#FF8A7A` | `#B3261E` / `#FF9C8F` | `#FBE3DF` / `#4A1A14` |
| `tangerine` | `#C2500A` / `#FF9F4A` | `#A34207` / `#FFAC63` | `#FBE6D4` / `#47250B` |
| `sunflower` | `#8A7000` / `#F2D43D` | `#705A00` / `#F5DA5C` | `#F6EDC4` / `#3A3008` |
| `lime`      | `#4F7D0C` / `#B5E04A` | `#3F6608` / `#C0E663` | `#E6F2CF` / `#293A0C` |
| `emerald`   | `#108542` / `#4FDBA0` | `#0B6B35` / `#5FE0A9` | `#D7F2DF` / `#0D3B29` |
| `teal`      | `#0B7C80` / `#45D6D9` | `#076468` / `#55DBDE` | `#D3F0F0` / `#0B3A3C` |
| `sky`       | `#0A74B8` / `#6CC4FF` | `#075E96` / `#7BCAFF` | `#D9ECF9` / `#0E344D` |
| `cobalt`    | `#3457E0` / `#9DB2FF` | `#2A47BD` / `#A9BBFF` | `#E0E6FB` / `#1C2A5E` |
| `violet`    | `#7B3FE4` / `#D09CFF` | `#6A2FD0` / `#D6ABFF` | `#EAE0FB` / `#33206B` |
| `magenta`   | `#C71F8E` / `#FF8AD4` | `#A81877` / `#FF99D9` | `#FADDF0` / `#4D1639` |

The label on a fill is white in light mode and a deep shade of the color in dark mode.
`ClientColorTests` holds every color, in both modes, to: the label on its fill at 4.5:1; its ink
on every background and on its soft color at 4.5:1; its fill against every background at 3:1 (a
graphic that carries meaning); and fills that differ from each other. The color is never the only
mark: a client's rows and tags always carry their number or code in words.

The rest of the app keeps Forest and clay; the client colors, the photo wall, and the bright tags
are the bold part, on the screens a consignment seller lives in.

### Brand: Looptag

The logo is **Looptag**: the string of a price tag writes a cursive l, the first letter of the
name, so one loop ties each item to every marketplace. It was chosen from the second round of
logo concepts; the concept renders and the generator that made them are outside the repository
(the firstmate `lstlogo2` report). Forest and clay are unchanged.

| Piece          | Where                                                                                          | What it is                                                                                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The mark       | `apps/ios/Brand/looptag-mark.svg`, `Looptag` in DesignSystem                                   | The source geometry, in a 100-point box. `BrandTests` checks that the app's `Looptag` and every brand SVG draw the same string and tag.                                                                                                                                                                                                            |
| App icon       | `apps/ios/Brand/app-icon-{light,dark,tinted}.svg`, rendered to `Brand/AppIcon.xcassets`        | Cream string and bright clay tag on a forest tile; mist and light clay on transparent (dark); white and gray on transparent (tinted). The app and the Share Extension both name it (apps/ios/README.md "App icon").                                                                                                                                |
| `Wordmark`     | Welcome, the code screen, the first-run welcome                                                | "listora" in Fraunces (below) whose l is the mark: the string at the font's stem weight, the clay tag below the baseline like a descender. VoiceOver reads "Listora".                                                                                                                                                                              |
| `BrandSpinner` | Wherever a spinner shows: loading buttons, the analysis steps, searches, a marketplace at work | The l draws itself, the tag lands, the string lifts off, every 1.6 s. With Reduce Motion the whole mark stays still and pulses like the skeletons. Brand colors, or one color (`color:`) on a filled button or a status tone. Sized by `controlSize`. It runs on Core Animation, as the system spinner does, so UI tests still see the app settle. |

**The display font** is Fraunces (SIL Open Font License 1.1, no reserved font name), bundled
in DesignSystem with its license (`Resources/Fonts/OFL.txt`) and registered for the app's
process only on first use (`BrandFont`). It is a static instance of the variable font from
`github.com/google/fonts` (`ofl/fraunces`), made with fontTools:
`fonttools varLib.instancer 'Fraunces[SOFT,WONK,opsz,wght].ttf' opsz=72 wght=700 SOFT=100 WONK=0 --update-name-table`.
The wordmark uses it (Apple's fonts are not licensed for a logo), and so do the display styles of
the type scale below, the print on a price tag. A wordmark is drawn from the font's glyph
outlines (Core Text), so it matches the concept's lockup at any size.

Loading a screen still uses skeletons, not a spinner (below); the spinner is for an action in
progress inside a screen.

### Type (`Typography`)

One scale on Dynamic Type text styles. The display styles are Fraunces, scaled with Dynamic Type
through `Font.custom(_:size:relativeTo:)`: `largeTitle` and `title` (a screen's own heading, an
empty state, a welcome step) and the prices, `price` and `priceLarge`. The navigation bar's large
titles (Today, Inventory, Sales) are Fraunces too (`BrandAppearance`, installed by the root
view); inline titles stay SF Pro. Everything you read inside cards and rows is SF Pro: `title3`
(card headings), `headline`, `number` (amounts in rows), `body`, `callout`, `code` (text read off
a tag), `subheadline`, `emphasis` (values and inline actions), `footnote`, `metadata` (SKUs,
counts, dates), `smallEmphasis`, `caption`, `label` (badges and chips), `stamp` (a stamp's word),
`eyebrow` (section headers, in capitals). Fraunces has no tabular figures, so an amount or a code
being typed (`amountEntry`) and a keypad's keys (`keypad`) are SF Pro, with digits that hold
still. Views never add a weight or a digit style of their own, so the same kind of text looks the
same on every screen. The table with each style's use is in `Typography.swift`.

### Space, shape, depth, motion

- `Spacing`: an 8-point grid (8, 16, 24, 32, 48, 64) with the 4- and 12-point half steps for
  the inside of small components. Screens use a 16-point margin.
- `Radius`: `tight` 3 (woven labels, stamps, chips), `small` 8 (thumbnails), `medium` 12
  (buttons, fields, photo tiles, tags), `large` 20 (cards, banners), `extraLarge` 28 (hero
  tiles).
- `Layout`: `minimumTapTarget` 44, `buttonHeight` 52, `compactButtonHeight` 44, `shutterSize`
  84, `readableWidth` 560.
- `Elevation`: `low` for cards, `medium` for floating bars, `high` for toasts. Cards have no
  border in light mode: their lighter surface and a soft shadow separate them. In dark mode the
  lighter surfaces and a faint hairline carry the separation.
- `Motion`: `standard`, `snappy`, and `gentle` springs that settle without bouncing, and `clear`,
  a 0.12 s fade for what must get out of the way at once (`riseThenClear`: the scan card the
  seller answered, so the camera is clear for the next shot). The
  `motion(_:value:)` modifier and `Motion.perform` turn them into a short fade when Reduce Motion
  is on. A screen's loading, empty, and loaded states cross-fade; a tapped draft photo zooms into
  its detail sheet (`matchedTransitionSource`); the photo grid animates reordering; banners rise
  in; the empty-state art settles in. An inventory item opens with a standard push, not a zoom:
  a zoom closes the screen on the same pull-down that refreshes it.
- `Haptics`: tap (shutter, a listing sent, a price change sent), selection (chips, the
  inventory layout, the welcome pages), success (draft saved, item saved, account connected, a
  background cleaned up, an item sold), warning (blurry shot), failure (a change the server
  refused), and the thrift scan's calls, felt without looking: a double tap for Buy, a long
  buzz for Skip (Core Haptics; a heavy tap where it is missing), nothing for Your call. Sent is not done: sending a listing or a price change is a light tap, never the
  success feedback, which is kept for what is confirmed. Views use SwiftUI's `sensoryFeedback`
  where they can.
- **Celebration** (`celebration(trigger:)`): when an item sells, a short burst of confetti in
  the palette's colors and a success haptic, over the screen without blocking it: on the sale
  screen after "Mark as sold", and on Sales when a new sale arrives while the app is open. With
  Reduce Motion on, nothing moves; a soft glow fades in and out instead.

### Components

| Component                                   | What it is                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ListoraButtonStyle`                        | `primary`, `secondary`, `destructive`, `tertiary`, `destructiveText`; large or compact; pressed scale; `.loading(_:)` spinner that keeps the size; the filled kinds have a stitched edge  |
| `Wordmark`, `BrandSpinner`                  | The Looptag wordmark and the brand loading indicator (Brand, above)                                                                                                                       |
| `cardStyle(_:)`                             | `elevated`, `flat`, or `tinted(tone)` surface, no border in light mode; or `ruled`, no box and a hairline under it, for dense places                                                      |
| `tagStyle()`, `TagShape`, `stitchedEdge`    | A tag on its side (the day's cards): card stock, the pointed end with its eyelet punched through, a stitched edge (Hang Tag, below)                                                       |
| `ThreadRow`, `ThreadBead`, `ThreadSegment`  | The Looptag string through a column of rows, a bead per marketplace or step (filled, ringed, or dashed, with a symbol), a piece that can be cut                                           |
| `StampMark`, `HangingTag`, `ThreadProgress` | A symbol stamped in a ruled square (a card with no photo); a tag hanging from a rail by its string (Inventory's photos, the item's photos); how far work has come as a string pulled taut |
| `SoldStamp`                                 | The sold stamp on an item's tag: "Sold", the price, and the marketplace in a double-ruled box; it lands when the item sells while open                                                    |
| `Stamp`                                     | A rubber-stamp word in inked capitals ("Urgent", "Soon", "Sold"), for a mark that is not a status                                                                                         |
| `TabRail`, `tabRail(_:selection:)`          | The tab bar: a rail with the tabs under it and Add as a clay tag hanging from it; `tabRailHidden(_:)` steps it aside for a flow                                                           |
| `ListRow`                                   | Icon tile, title, subtitle, trailing accessory; stacks at accessibility sizes                                                                                                             |
| `IconTile`                                  | An SF Symbol or monogram: on a soft square at row size (Settings rows); stamped in ink (`StampMark`) at card and hero sizes                                                               |
| `Avatar`                                    | The seller's photo, or initials on brand clay, in a circle: the header button, rows, the profile ([profile.md](profile.md))                                                               |
| `StatusTone`, `StatusBadge`, `StatusLabel`  | The honest status vocabulary as a woven label (nearly square, stitched just inside) or as inline text                                                                                     |
| `Chip`, `ChoiceChip`, `FlowLayout`          | Square-cornered labels over photos (or `muted`, on a card); single-choice chips (capsules) that wrap                                                                                      |
| `ListoraTextField`                          | Labeled field with focus outline, hint, and error                                                                                                                                         |
| `PriceField`, `PriceInput`                  | Price entry in minor units on the decimal keypad; input kept valid as typed                                                                                                               |
| `SectionHeader`                             | Small-capitals heading with optional explanation and action                                                                                                                               |
| `EmptyStateView`                            | The art hanging from a rail off to one side, then, left-aligned: title, message, optional numbered steps, one action                                                                      |
| `SpotIllustration`                          | The empty-state art: an empty tag hanging by its string with an SF Symbol printed on it; fixed size, so the action stays on screen                                                        |
| `SkeletonBlock`, `SkeletonRow`              | Loading placeholders with a shimmer (a pulse with Reduce Motion)                                                                                                                          |
| `SkeletonPhotoTile`, `SkeletonList`         | A photo grid cell that is loading; a screen of placeholders shaped like its rows, read once by VoiceOver. Screens load with these, not spinners                                           |
| `celebration(trigger:)`                     | The sold celebration (above)                                                                                                                                                              |
| `Banner`, `toast(_:)`                       | Inline status message with Retry or dismiss; a passing confirmation                                                                                                                       |
| `RemovalConfirmation`                       | The one question before a removal: what will happen, and the word "remove" typed before it goes ahead ([removals.md](removals.md))                                                        |
| `BottomActionBar`, `bottomActionBar(_:)`    | The pinned bar for a screen's main actions                                                                                                                                                |
| `solidBarEdges()`                           | A hard edge under the navigation bar (iOS 26), so content never shows through; set once at the root                                                                                       |
| `ClientMark`, `ClientColorSwatch`           | A client's color as a dot or a round monogram of their code letters (neutral for Everyone and My own); one shade in the color picker, ringed and checked when chosen                      |
| `BrightTag`                                 | One short fact on a photo card, in bold on a solid pill: the code in the client's color, the price in ink, days left, "Sold"; solid where a `StatusBadge` is soft, and never cut short    |
| `PhotoCard`, `PhotoCardWall`, `PhotoWall`   | A large photo card (the photo edge to edge, a stripe of the client's color, the title, its bright tags) and the wall of them, like a pinboard (Photo wall, below)                         |
| `RemoteImage`, `RemoteImageLoader`          | A server photo filling its frame: disk and memory caches, decoded at display size ([performance.md](performance.md#ios)); never `AsyncImage`                                              |

The review flow enters amounts on its own keypad (`KeypadView` in `ReviewFeature`) rather than
`PriceField`, so the system keyboard never covers the bottom bar; `PriceField` is for amount
fields inside forms.

## Hang Tag

The visual identity, from the `lstdesign` study (three directions, Hang Tag chosen and built
with the restraint of the second, The Edit): every item is a price tag on the Looptag string,
and one string ties together what belongs together, so "one loop ties each item to every
marketplace" is something you see. The study, its mockups, and the recommendation are outside
the repository (the firstmate `lstdesign` report). It is built in three steps: the design
system (this section), the screens (Today's string, the Inventory rail, the item's marketplaces,
List everywhere), and the moments (the sold stamp, strings cut on auto-delist, knots tied as each
marketplace confirms). Before and after sheets of the design system step are in
[design/hangtag/](design/hangtag/): main before it, and this step, on the iPhone 17 in light and
dark mode and at the largest text size in dark mode. The screens step's sheets, against the design system step,
are in [design/hangtag-screens/](design/hangtag-screens/).

- **Tags and strings only where they carry meaning**: the day's cards, the item and its
  marketplaces, the rail of items, an empty state, the tab bar. Everywhere else, bigger type,
  fewer boxes, and rules over cards (`cardStyle(.ruled)`), so an 86-item inventory stays clean;
  no stitching on secondary surfaces (Settings, forms).
- **The tag is only a frame.** A card keeps one title, the honest status in words, and one
  action; a bead has its letter and a symbol as well as its color, and the status beside it in
  full, so nothing relies on decoration or color alone. The string, beads, stitching, and
  eyelets are hidden from VoiceOver.
- **Type**: Fraunces for headings and prices, SF Pro for everything you read, SF Mono for text
  read off a tag and for SKUs (`Typography.sku`).
- **The screens** (step 2):
  - **Today**: each card is a tag lying on its side, threaded on one string down the left
    through every eyelet, most urgent first. Urgency is a stamp ("Urgent", "Soon"), and a card
    with no item photo has its mark stamped on the tag instead of an icon tile. This week's money
    is ruled, not boxed. The sold orders above them are plain rows in one card per section, so
    thirty stay short: `StepButtons` holds each order's buttons, stacked at the row's end on an
    iPad and under the words on an iPhone ([today.md](today.md#sold-items)).
  - **Inventory**: in the grid, each item's photo hangs on a tag from the row's rail; the title,
    the price in Fraunces, and the SKU in SF Mono stay on the page under it. The list is ruled.
  - **The item**: its photos hang on a tag, and its marketplaces are beads on one string, the
    string to a marketplace it is not on yet loose (dashed). A failed marketplace keeps its tint.
  - **List everywhere**: the step the iPhone runs shows how far it has come as a string pulled
    taut with a bead where it stops.
  - Pack check's to-ship list is ruled, with SKUs in SF Mono; the import questions print their
    price in Fraunces.
  - **The scan card** ([thrift-scan.md](thrift-scan.md)): a tag lying on its side over the
    live camera, the call stamped on it in its tone (Buy green, Your call amber, Skip red), the
    price range in Fraunces, and the run's tray of shots along the bottom, each with its call.
    "What sells for you" puts the "Look for" list on a tag stamped "Look for", the pairs in
    Fraunces, and the best and slowest sellers ruled under it.
  - **Sales**: all the seller's sales on a price tag lying on its side, the total in Fraunces,
    and each marketplace on the tag's string, a bead each with its own sales (filled where it
    sold, a dashed bead on a loose string where it hasn't yet), never ranked
    ([sales.md](sales.md#in-total-and-per-marketplace)).
- **The moments** (step 3), driven by the listings' confirmed states only, so nothing looks done
  before a marketplace confirms it:
  - **Sold**: once the item sells, a "Sold" stamp with the price and the marketplace is pressed
    onto its tag (`SoldStamp`); when it sells while the item is open, the stamp lands.
  - **Strings cut on auto-delist**: the string to a marketplace is cut, with the scissors' mark
    in the gap, once that marketplace confirms the listing ended (`ThreadStyle.cut`).
  - **Knots tied**: as List everywhere runs, the string to each marketplace is tied (solid, drawn
    down over the dashed one) and its bead pulls tight once the marketplace confirms the listing
    is live.
  - With Reduce Motion, each of these is one cross-fade, and the bead does not move.
    Sheets of the moments are in [design/hangtag-moments/](design/hangtag-moments/).
- **The tab bar** (`TabRail`): a rail across the bottom with the five tabs under it, Inventory a
  hanger, and Add a clay tag hanging from the rail. It sits under the `TabView`, not in its safe
  area (an inset outside a tab's navigation stack does not reach the screens in it), so every
  screen, its bottom bar included, ends above the rail and the tag's strip: nothing scrolls under
  it or hides behind the tag. The system tab bar is hidden; `TabView` still owns the tabs and
  their state. Each tab is a button, the current one selected, and a badge is read as the tab's
  value ("2 need you", "1 open task"). It does not carry SwiftUI's tab bar trait, which makes UI
  tests see every icon and title inside a tab as another button of the same name. Its labels stop
  growing at the largest text sizes, with the large content viewer on a long press, like the
  system's. It steps aside for the keyboard, for the review flow (`tabRailHidden()`), and for
  Inventory's select mode. UI tests find it as `app.tabRail` (`ListoraUITests/TabRail.swift`):
  `app.tabBars` finds only UIKit's. Tapping the current tab again does not pop to its first
  screen, as the system bar did.

## Photo wall

A client's page shows their items as a wall of large photo cards (`PhotoCardWall`), the look the
seller asked for: bold and bright, but organized. Each card (`PhotoCard`) is the item's photo edge
to edge, a stripe of its client's color, the title, and its bright tags (`BrightTag`), which wrap.
A card is as tall as its photo makes it (the photo keeps its shape, held between 1:2 and 2:1), so
the wall reads like a pinboard rather than a grid.

- **Columns** follow the wall's own width, not the device (`PhotoWall.columnCount`): as many
  232-point columns as fit, and two narrower ones where fewer than two do. That is two columns on
  every iPhone, two beside the sidebar on an 11-inch iPad upright and three on its side, four on
  a 13-inch iPad on its side. At accessibility text sizes the columns are twice as wide, so an
  iPhone's wall is one column.
- **Dealing** (`PhotoWall.distribute`): each card, in order, goes to the shortest column so far,
  so the columns end about level and the first cards stay at the top. Each column is lazy, so a
  long wall builds only the cards on screen.
- **Tags** say one fact each in words; the color only groups them. The code is in the client's
  color, the price in ink, days left quiet until they run short (amber), and "Sold" green only
  once the sale is confirmed, as everywhere (Principles, 1).

## The sidebar (iPad)

In a wide window the tab rail gives way to a sidebar (`Sidebar` in AppFeature; apps/ios/README.md
"iPad"): the Listora wordmark, the five areas (Add's camera on a small clay tag, as on the rail),
the clients under a "Clients" heading (each with their color and code letters), and the seller's
profile at the foot. The current row sits on the brand's soft clay; a tab's badge is a count at
the row's end, read by VoiceOver as on the rail ("2 need you"). Its text stops growing at the
first accessibility size, so the column keeps its 280 points, with the large content viewer on a
long press. A client's row opens their page over the tabs' screens, beside the sidebar; the tab
under it keeps its place for when the page closes or the window narrows.

## iPad pass

Every screen was walked on an iPad simulator (iPad (A16), iOS 27.0), upright and on its side, in
light and dark mode and at the largest text size, and the whole UI suite run there, where it had
only ever run on an iPhone. What looked off, and what changed:

| Screen                           | What looked off                                                                                                                                          | What changed                                                                                                                                                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today, Add Item, Tasks, Sales    | The large title sat flush against the sidebar while the cards under it were set in; Inventory's search field sat left of its chips.                      | Every navigation bar keeps the screen margin as its least side margin (`BrandAppearance`): UIKit measures a bar's margin from the window's edge, and beside the sidebar the bar starts 280 points in. |
| Sales, on an iPhone with clients | A back button above the Sales header. The clients' page was a sixth tab, and a narrow window moves the tabs past the fourth into the system's More list. | A client's page lies over the five tabs (`ShellView`).                                                                                                                                                |
| A sale of a client's item        | No split with the client at all, on any device: the section's read hung on an empty `Group` and never started.                                           | The section loads from a stack that is always there, holds its place while it loads, and says a failed read ([consignment.md](consignment.md)).                                                       |
| Settings                         | A small form in the middle of the iPad with a long list inside, and Money in it never had the width for its two columns.                                 | Settings opens as a page in a wide window.                                                                                                                                                            |
| An item                          | Its photo was a strip across the garment, as wide as the window and 240 points tall.                                                                     | The photo keeps a three by two frame and its tag stops at the readable width.                                                                                                                         |
| Inventory's grid                 | A client's code broke in two inside its tag ("QLX00" over "1") beside a long price.                                                                      | The tag moves under the price whole.                                                                                                                                                                  |
| The sidebar, Money               | Four code letters were cut short in a client's round mark ("WN...").                                                                                     | They are drawn smaller to fit.                                                                                                                                                                        |
| Edit client                      | Nine of the ten colors on one row and one alone on the next.                                                                                             | Two even rows of five where they fit.                                                                                                                                                                 |
| Tasks                            | Its list was set in further than every other screen's cards.                                                                                             | The list takes the screen margin.                                                                                                                                                                     |
| Add Item and 40 other messages   | "Saved on this iPhone" on an iPad.                                                                                                                       | The device is named as it is (`ThisDevice` in Core).                                                                                                                                                  |
| Every text field                 | Only the line of text in the middle of a field's well took a tap; a finger near the well's edge did nothing (Add supplies' "What you bought").           | The whole well focuses the field, as the price field's does (`ListoraTextField`).                                                                                                                     |
| New pickup, Change the day       | The system's grey form in an app of warm paper.                                                                                                          | The app's background, cards, and type.                                                                                                                                                                |
| The supplies log                 | Ran edge to edge on an iPad, with a stray rule under its empty line.                                                                                     | The readable width, and no rule.                                                                                                                                                                      |
| Today                            | The round markers overlap the dashed edge of each card.                                                                                                  | Nothing: it is the tag's eyelet on its stitched edge, as on the iPhone (Hang Tag, above).                                                                                                             |

## Screenshots

`make ios-screenshots` (with `IOS_SIMULATOR=<your simulator>`) runs `ScreenshotTourUITests`,
which visits every screen, in light and dark mode at the default and the largest accessibility
text size. The PNGs land in `.build/ios/screenshots/<variant>/`. It runs on an iPhone and on an
iPad alike: the tour reaches the five areas through the rail or the sidebar, whichever the
window has, and `IOS_SCREENSHOT_ORIENTATIONS='portrait landscape'` takes every variant with the
iPad upright and on its side (the second into `<variant>-landscape/`, each picture turned
upright). `IOS_SCREENSHOT_VARIANTS` narrows the variants, for example to `dark:large`.
`testConsignmentTour` (screens 70 to 104) visits the consignment screens against the local
stack, with invented clients seeded through its control endpoint: Today's pickup cards, Everyone,
a client's page from top to bottom with its sheets, My own, To sort, Pickups, a client sale's
split, Money with a statement and the supplies log, Backup, Client updates, Add Item's Listing
for, and Settings > Business. Each part starts from a fresh launch, so one that cannot go on is
reported with a picture of where it stopped and the rest are still taken. Most of the tour uses the stub
API and the debug fake camera (`LISTORA_FAKE_CAMERA`); the review flow (`testReviewTour`,
screens 15 to 26) and the inventory and item screens (`testInventoryTour`, 27 to 34) go through
the local stack with the fake AI and fake eBay, as `ReviewFlowUITests` and `ListingFlowUITests`
do, so the target starts it like `ios-test`; the inventory tour also shows Sales and Tasks empty
(38, 39), the list layout (45), "Mark as sold" with the celebration (46, 47), Needs you
(65), and select mode with the List all, Price, and End all sheets (61 to 64). The signed-out
and stub passes show Sales with no server answering (35) and the lists that fail to load (36, 37), and
`testDesignPassTour` the welcome steps (40 to 42) and a photo before and after its background
cleanup (43, 44). `IOS_SCREENSHOT_TESTS` narrows the tour to one test.
The before and after sheets of design system v2 are in [design/](design/), one per screen
(light, dark, and both at the largest text size). Some "before" cells at the largest text size
are empty: on the old screens at that size the tour could not reach every screen. The camera
had no "before": the simulator could not show it. Sheets 15 to 34 are the second pass, over the
review flow and the inventory (below). The analysis progress (15) shows only when the analysis is slow enough to catch, so
some of its cells are empty too, and the "before" custom price (24, 25) was $269 rather than a
price under the floors.

The tour starts on the signed-out welcome screen (`00a`, then the code screen and a wrong code,
`00b` and `00c`), since the app shows its tabs only once someone is signed in
([auth.md](auth.md), apps/ios/README.md "Signing in"); the rest of the first pass is signed in
with no server answering, so screens 00 to 11 show what loads from the phone and the failures
of what does not. Sheets `00a` and `00b` show the welcome screen against the old signed-out
Today ("before" only in light and dark), and the code screen.

## Design pass: layout and feel

Built on Forest and clay, without changing what any screen does. Before and after sheets of each
screen are in [design/pass3/](design/pass3/): before on the iPhone 17 in light and dark mode,
after on the iPhone 17e (the smallest current iPhone) in light mode and at the largest text size
in dark mode, and on the iPhone 17 Pro Max in dark mode.

- **Photo first.** Inventory opens as a grid of large, square cover photos (two columns on every
  iPhone, one at accessibility sizes) with the item's status on the photo, the title, price, SKU,
  and each marketplace's status as a line in the server's words, in full. The toolbar switches to
  the list, and the choice is kept ([inventory.md](inventory.md)). Grid cells load the photo's
  `listing` size, since the 400-pixel thumbnail is soft at a cell's size.
- **Background cleanup** on a draft's photo: one tap lifts the item onto a plain, light backdrop,
  on the phone with no AI service, and Undo puts the original back byte for byte (apps/ios/README,
  Add Item).
- **Loading and empty states.** Every screen loads with skeletons shaped like its content (the
  photo grid, cards, rows), not a spinner. Every empty screen has the illustration and one clear
  button: add an item when Today is caught up, go to Inventory when there are no sales, check
  again when no task is open, close in the Share Extension.
- **First-run welcome** (`GettingStartedView`, AppFeature): right after the first sign-in on the
  iPhone, three short steps, one per page (link your marketplaces, add your first item, see it
  listed), with Skip always at hand. Its last button opens Add; "Link accounts now" opens
  Settings > Link accounts. Skipped or finished, it never comes back (`GettingStartedModel`, a
  `UserDefaults` flag). A session that already exists at launch does not show it, so an update
  never shows it to someone already selling; `LISTORA_SHOW_GETTING_STARTED=1` shows it at launch
  in debug builds for the screenshot tour.
- **Type and spacing.** One scale (above); more room between cards (24 points between Today's
  cards, 16 between grid rows), fewer borders and boxes (borderless cards in light mode, the
  empty states' steps without a box).

| Screen                  | What looked off                                                                                         | What changed                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Inventory               | Small 72-point thumbnails in boxed rows; an item was hard to find by its photo.                         | A grid of large photos with the status on the photo and every marketplace's status in full; the list a tap away.       |
| Empty and failed states | A lone icon tile; several (Today and Tasks caught up, no sales) had no button at all.                   | The illustration and one clear action on every one.                                                                    |
| Loading                 | Tasks, a task, the morning summary, Link accounts, the sale email address, and a batch showed spinners. | Skeletons shaped like the content.                                                                                     |
| Cards                   | Every card had a hairline border as well as a shadow, so stacked cards read as a grid of boxes.         | Light mode drops the border; the surface and a softer shadow carry the card.                                           |
| Type                    | Card headings ("eBay", "Take photos once") were serif next to SF row titles; views tweaked weights.     | Serif only for screen-level display text; named styles for values, metadata, and tag text instead of per-view weights. |
| Photo detail            | No way to make a photo's background consistent.                                                         | Clean background, with Undo.                                                                                           |
| Selling                 | A sale landed silently.                                                                                 | A short celebration and a success haptic.                                                                              |

## UI pass: clear words and fewer taps

Walked as a reseller would use the app every day, on the iPhone 17 simulator, through the
screenshot tour. Before and after sheets are in [design/uipass/](design/uipass/). The bulk
actions, quick filters, and Needs you are in [inventory.md](inventory.md).

| Screen    | What was confusing, hidden, or slow                                                                                | What changed                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Inventory | No way to act on many items: each item was opened one by one to list, end, relist, reprice, or delete it.          | Select (or a long press), then List all, Price, End all, Relist all, or Delete for every chosen item, with each item's outcome on each marketplace in words. |
| Inventory | The status filter was three taps deep in a menu, and nothing found the items that need the seller.                 | Quick filters above the list (All, Needs you with its count, Drafts, Ready to list, Listed, Sold, Archived); the menu keeps marketplace and brand.           |
| Inventory | A failed listing looked like the others from a distance: one line of small red text under the price.               | A "Needs you" badge on its photo (red for a failure, amber for a step waiting for the seller), and the Inventory tab's badge counts them.                    |
| Inventory | An item on no marketplace said nothing about marketplaces, and its "Ready" chip read as ready in general.          | "Ready to list", and "Not listed anywhere yet" under it.                                                                                                     |
| Item      | Three identical full-width List buttons (Depop, Poshmark, Mercari), and listing everywhere meant three List flows. | List everywhere at the top of Marketplaces, once two or more can take the item; each card's List is a smaller button.                                        |
| Item      | No link to the listing, no way to share it, and the last change and its time hidden in the collapsed history.      | View on the marketplace and Share on each listed card, and "Last change: ... , when" under the status.                                                       |
| Item      | "Through eBay's API" and "Automated in your session" are developer words.                                          | "Listora does it for you through eBay", "... in your linked Poshmark account", "You finish each step in the Mercari app".                                    |
| Saved     | Only Done: listing the new item meant Inventory, finding it, opening it, and List.                                 | List it now opens the item with List everywhere.                                                                                                             |
| Activity  | "Your iPhone ran “price” on Mercari" showed the script's name.                                                     | "Your iPhone changed the price on Mercari".                                                                                                                  |

The listing statuses stay the server's honest vocabulary ("For sale (confirmed by eBay)",
"Couldn't end the listing. Tap Retry."): each already says what is happening and what to do, and every screen
and the morning summary share it ([operations.md](operations.md)).

## UI audit (before design system v2)

Taken on the iPhone 17 simulator from `main` at `c30276e`, in the four variants above.

| Screen            | What looked off                                                                                                                                                                                                                | What changed                                                                                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tab shell         | Add Item's `plus.circle` said nothing about the camera-first flow.                                                                                                                                                             | Add Item uses the camera symbol.                                                                                                                                                                                                                                   |
| Inventory (empty) | A lone icon and line in the middle of an empty screen; nothing about how items get there.                                                                                                                                      | A brand icon tile, a friendlier message, three numbered steps, and Add item with the camera icon.                                                                                                                                                                  |
| Add Item          | The one action (Import photos) sat at the top of the screen, out of thumb reach; at the largest text size it scrolled off screen entirely. No explanation of the guided shots.                                                 | Actions in a bottom bar (Take photos, then Import from library); the guide lists the four shots with icons; a privacy note.                                                                                                                                        |
| Camera            | Could not be seen or tested in the simulator. Small controls, the prompt at the bottom competing with the shutter, no step progress, no flash or haptic feedback on capture.                                                   | A fake camera for the simulator; a "Step 1 of 4" prompt card at the top, step chips with checks, an 84-point shutter, a brand Done pill with the count, a capture flash and haptics, a clearer discard dialog.                                                     |
| Drafts list       | The status was small colored caption text; failure reasons ran on in the row.                                                                                                                                                  | A status badge in the honest vocabulary ("Upload failed", "Sign in to upload"); larger thumbnails; a section header with how drafts behave.                                                                                                                        |
| Draft editor      | The status line looked like a plain card in every state; every tile repeated the same cryptic orange icon; at the largest text size the tile labels truncated ("Co...", "Fr...") and covered the photo; Add photos at the top. | A tinted banner per state with Retry; tile badges only for states that are not explained by the banner; capped label size and two columns at accessibility sizes; a brand border and star on the cover; reorder animates; Camera and Add photos in the bottom bar. |
| Photo detail      | A segmented control for five roles, whose text did not scale with Dynamic Type; nothing showed what tag reading found; the photo pushed every control below the fold.                                                          | Role chips that wrap and scale; a "What Listora read" card (reading, lines and barcodes, nothing found, failed); a capped photo height; Crop and Make cover in the bottom bar; Remove in the toolbar.                                                              |
| Crop              | White handles and frame on a light background over a cream photo: the frame was almost invisible; a toggle for Square.                                                                                                         | The editor is always dark, like the system photo editor; L-shaped corner handles; a rule-of-thirds grid while dragging; Original and Square chips; a hint.                                                                                                         |
| Tasks (empty)     | Neutral and flat.                                                                                                                                                                                                              | A success-toned check tile.                                                                                                                                                                                                                                        |
| Settings          | A disabled Send code looked like placeholder text; plain system rows.                                                                                                                                                          | Labeled fields with hints, a real primary button with a loading state, icon rows, section headers.                                                                                                                                                                 |
| Marketplaces      | Four identical gray blocks; every status in the same gray; the explanation was a footer hidden under the tab bar; a plain spinner while loading.                                                                               | A "How it works" card at the top; one card per marketplace with a monogram tile and a status badge; Connect with a loading state; skeleton cards while loading; a dismissible banner for the last attempt with a haptic.                                           |
| Share Extension   | Plain text cards; a manual spinner in the button.                                                                                                                                                                              | Monogram tile on the shared listing, loading button, status badge, icon tiles on the result screens.                                                                                                                                                               |

Contrast held up before (the palette test already enforced AA), but the old palette had no soft
backgrounds or info color, so every non-success status fell back to gray or orange text.

## UI audit of the review flow and the inventory

Taken on the iPhone 17 simulator, in the same four variants: the review flow from `main` at
`e5c60f9` (T-18 had only picked up the v2 tokens), through `testReviewTour`, and the inventory and
item screens from `main` at `750df99` (T-19, built on v2), through `testInventoryTour`.

| Screen    | What looked off                                                                                                                                                                                                                                                                                                               | What changed                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flow      | In the review flow, the tab bar stayed up under each screen's own bottom bar, so the main action sat high and the content had less room; each screen drew its own bar and button spinner.                                                                                                                                     | The tab bar hides for the flow and comes back when it ends; every action bar is `bottomActionBar`, and buttons show `.loading`.                                                                                                                                                                                                                                                                            |
| Analysis  | A gray circle icon, and a second spinner under the steps card that repeated the running step.                                                                                                                                                                                                                                 | A brand hero tile and the steps card alone, the running step in bold with an info-tinted spinner. Failures use a danger tile, with Try again and Edit photos in the bottom bar.                                                                                                                                                                                                                            |
| Review    | The attention rows' warning stripe ran past the card's rounded corners; empty details ("Add size") looked like values; "Identify harder" was a second primary button next to Continue; the title truncated at the largest text size.                                                                                          | A warning-bordered card without the stripe; empty details read as a brand "+ Add size" action, acronyms kept ("Add UPC"); Identify harder is secondary in a card with an icon tile; section headers; monogram tiles on each marketplace's copy; the whole title wraps; the voice controls stay on one row and stop growing at the first accessibility size, so Continue stays on screen.                   |
| Cost      | At the largest text size the keypad grew so tall that the date and place sat far below it; recent places were hand-drawn capsules; the place field had no label well.                                                                                                                                                         | The keypad stops growing at the first accessibility size; recent places are choice chips; the place is a labeled text field; "Continue to price".                                                                                                                                                                                                                                                          |
| Price     | Floors sat below the options with nothing linking them, so a price under a floor showed only in the bottom bar; "Set my own price" was a bare link; at the largest text size prices broke across lines ("$18." / "00"); the custom price had its Use button at the top and a half-empty sheet; a plain spinner while loading. | Each option says when it is below a marketplace's floor, and each floor says when the chosen price is under it, prices in one tabular column; the selected option is brand filled; "Set my own price" is a secondary button; at accessibility sizes the price goes under the label; the custom price keeps the keypad and "Use $9.00" at the bottom with the highest floor above; skeletons while loading. |
| Saved     | The SKU, title, and price floated in the middle of the screen.                                                                                                                                                                                                                                                                | A success hero tile, the SKU and price on a card (the SKU to write on the tag), the time and taps as a pill, Done in the bottom bar, and a success haptic.                                                                                                                                                                                                                                                 |
| Inventory | The price column took a third of the card, squeezing the title; a marketplace status chip wider than the row (Poshmark's) was cut off; at the largest text size the title and price broke mid-word ("Levi' s Tr...", "$4 5.0 0").                                                                                             | The title gets the full width and the price ends the SKU line; `FlowLayout` wraps a chip wider than its row instead of cutting it; at accessibility sizes the photo goes above and the price under the SKU.                                                                                                                                                                                                |
| Bars      | Content scrolling under the navigation bar showed through it (iOS 26's soft edge).                                                                                                                                                                                                                                            | `solidBarEdges()` at the root: a hard scroll edge under every bar. An opaque `UINavigationBarAppearance` was tried first; on iOS 26 it hides large titles.                                                                                                                                                                                                                                                 |
| Item      | At the largest text size the header and each marketplace card put the price beside the name ("$45.0 0", "eBa y"), and a status pill cut the server's label short ("Active (confirmed b..."); the labeled rows squeezed their values.                                                                                          | The price goes under the name at accessibility sizes; `StatusBadge` never truncates, so the honest status always reads in full; labeled rows stack their value under the label.                                                                                                                                                                                                                            |
| Listing   | At the largest text size each marketplace's text was squeezed between its tile and the switch.                                                                                                                                                                                                                                | The tile goes above the text at accessibility sizes.                                                                                                                                                                                                                                                                                                                                                       |
