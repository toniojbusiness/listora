# Inventory, item screen, and the listing flow

The iPhone's Inventory tab, the item screen, and listing an item on eBay with honest status
(plan task T-19). The app code is the `InventoryFeature` package
(`apps/ios/Packages/Features/Sources/InventoryFeature`); the listing and operation endpoints it
calls are in `apps/api/src/listings` and `apps/api/src/operations`, on the operation engine
([operations.md](operations.md)).

## The screens

- **Inventory** lists the account's items, newest first or in the order the Sort pill at the
  start of the quick filters picks, sorted by the server and remembered ([sorting.md](sorting.md))
  (`listItems`): cover photo, title, client code (when the item has one,
  [clients.md](clients.md#where-the-seller-sees-a-code)),
  price, item status, and each listing's status on its marketplace, exactly as the server words
  it. It opens as a grid of large photos; the toolbar button switches to a list of rows and back,
  and the choice is kept on the iPhone (`InventoryLayout`). Search goes over the client code, the
  system code, title, brand, and keywords. The quick filters above the list (`InventoryFilter`, kept under the search field
  on the screen's background, so items scroll out of sight beneath them) are one tap each: All, Needs
  you, Drafts, Ready to list, Listed, Sold (sold, ending its other listings, or shipped), and Hidden (the server's `archived`; an item
  given back to its client is under none of Drafts, Ready to list, and Listed, and reads
  "Returned Mar 1" in place of its status: it is not stock,
  [pickups.md](pickups.md#a-returned-item-is-not-stock)); the filter
  menu narrows by marketplace (items with a listing there that is not ended or sold), brand
  (exact, ignoring case), and whose the items are (`InventoryOwner`: one client by number, every
  client's, the seller's own, or the ones not sorted yet; `listItems`' `ownership` and
  `clientId`, so the server filters). A client's code shows as a tag in the client's color
  (`BrightTag`). More items load by themselves as she scrolls, the list says how many are
  loaded and how many there are ("120 of 456 items"), and what is loaded stays loaded: every
  time the list appears, on pull to refresh, when the app comes back to the front, and when a
  check of her shops or an import ends, it reads the top of the list and the rows on screen
  again and puts them back in place, so an item saved in the review flow is there when the
  seller opens the tab and her place in a long list is kept ([a long list](#a-long-list)). With no connection
  it shows the copy saved on the device and says when it was saved, Select and "Post all" are
  not offered, and an item's screen starts no change to a listing
  ([offline.md](offline.md)). With no items the
  empty state points to Add Item; with filters that match nothing it offers to clear them, and an
  empty Needs you says nothing needs the seller.
- **Needs you**: an item whose listing's newest change (not counting canceled ones) failed or
  waits for the seller (`listItems` with `attention=true`). Its photo carries a "Needs you" badge
  (red for a failure, amber for a step that waits for the seller), the quick filter shows how many,
  and the Inventory tab's badge counts them (`InventoryAttention`, read when the app comes to the
  front and each time the list loads; it counts one page, so "50+" at most). An item on no
  marketplace says "Not listed anywhere yet", and a draft "Review it, then list it".
- **Bulk actions** (`BulkActionModel`, `BulkActionSheet`): Select in the toolbar, or a long press
  on an item, chooses items; the selection bar replaces the tab bar with List all, Price, End all,
  Relist all, and Delete. Each opens a sheet that asks what the change is, then runs it over every
  item, a few items at a time, reading each item fresh (its listings and the actions they allow
  now) and going through the same calls as the item screen, each with its own Idempotency-Key,
  sent again with that key when the answer was lost. The sheet then shows each item's outcome on
  each marketplace, in words: started (Listora took the change; the item shows its progress until
  the marketplace confirms, never "done"), done (only what the server itself completed: a delete,
  a list price saved), skipped with what to do, or failed with the server's or marketplace's
  message, and Try again reruns the failed items only.
  - **List all** chooses the marketplaces where Listora lists itself (an API or linked
    connection) and offers the assisted ones, which make a task. Each listing starts from the same
    copy as the List flow (`SuggestedCopy`). What the List flow's review would stop is skipped,
    never guessed: already on that marketplace, no title or price, a title over eBay's 80
    characters, or no category Listora can map (each says to list it from the item). A draft
    whose earlier listing failed is sent again by that try's Retry, since it may have reached the
    marketplace and the server takes no new draft for it; one still working is left alone.
    A marketplace whose account the seller made read only ([read-only.md](read-only.md)) is not
    offered, with the reason and where to turn it off, and an item is never sent to one (a failed
    listing's Retry included); an item given back to its client ([pickups.md](pickups.md)) is
    skipped with that reason, by Relist too. The server refuses both as well.
  - **Change price** lowers or raises by a percentage (5 to 30%) or an amount, with an example from
    the first item. Every live listing changes, and the item's own list price too (`replaceItem`,
    applied once more on the newest version after a `409`); a listing price below the item's floor
    on that marketplace is skipped with the floor, since the item screen is where the seller
    chooses to go below it.
  - **End all** asks why (sold elsewhere, no longer available) once, then asks whether to go
    ahead, with the word typed ([removals.md](removals.md)); **Relist
    all** relists every ended listing.
  - **Delete** asks first, with the word typed. When a chosen item may still be live on a marketplace (a listing
    neither draft, ended, nor sold), the confirmation asks what to do with those listings: **End
    listings, then delete** ends each one (reason: no longer available), waits up to two minutes
    for its marketplace to confirm, and deletes the item once none is live; an item still listed
    then is kept, saying which listing is still ending (delete it again once it has) or which
    did not end and why. **Delete from Listora only** deletes the item and leaves its listings up,
    no longer tracked. Either way the history of what was done on the marketplaces is kept for
    the owner, never shown in the app. An item with a sale is kept with the server's reason; see
    [items.md](items.md#deleting-an-item).
  - A listing whose last change is still running takes no other (one change at a time), and is
    reported as such, with when to try again.
- **Post all of a client's ready items** (`ClientPostingModel`, `ClientPostingSheet`): "Post all
  of Client 1's ready items to..." on a client's page, and on Inventory while it is filtered to
  one client. A shortcut into List all for one client and one marketplace, with no marketplace
  call of its own. It reads every item of that client that is for sale and reviewed (`ready` or
  `listed`, every page, never a draft, a sold, an archived, or a given-back item, and never
  another client's), and shows each marketplace with how many of them are not there yet ("5 to
  post, 7 already there"). "Ready" is per marketplace, since she posts on one site, then the
  next: an item is there already once it has a listing that is not a draft. The seller picks one
  marketplace (one at a time; a read-only or unconnected one, or one with nothing to post, cannot
  be picked), and exactly those items go to `BulkActionModel` as `list` on that marketplace:
  the same calls, pace, skips, and per-item outcomes as List all, and its sheet takes over.
- **A client's page: the inventory section** (`ClientInventorySection`, wired in
  `AppDependencies+ClientInventory.swift` as the page's `inventory` section,
  [clients.md](clients.md); the Clients page shows it for a client and for My own, and lines
  Everyone and To sort up itself): the scope's items as a wall of large photo cards (`PhotoCardWall`,
  each photo in its own shape), or, with the toggle, a plain list for cross-checking (kept on the
  device, `ClientInventoryLayout`). Each card carries bright tags (`ItemCardTags`): the client
  code on the client's color (or, without a code, the client where clients are mixed), the
  price, and Sold, "Returned Mar 1" (the day it went back to its client), or the item's status;
  another feature adds its own facts through
  `InventoryEnvironment.cardTags` (the pickup clock's days left). The server sorts: Everyone's
  by client then code, a client's by code, the rest newest first ([sorting.md](sorting.md)),
  each with what is still for sale first, what sold under it with the newest sale first, and
  what was given back last ([clients.md](clients.md#the-order-of-a-page)), a
  page at a time as the wall scrolls. A card opens the Clients feature's item sheet
  (`InventoryEnvironment.clientItemSheet`: the code, moving the item, and the way on to the item
  screen; [clients.md](clients.md#the-screens)), or the item screen where no sheet was handed
  over. The items are read again when they changed or the page was pulled down
  (`InventoryEnvironment.clientItemsRevision`) and when the sheet closes. The section sits in the
  page's scroll view and uses the page's navigation stack.
- **List everywhere**: on the item screen, once two or more marketplaces can take the item, the
  same List sheet for that item alone; for an item already live on a marketplace (an imported
  listing, [imports.md](imports.md)) it is **List on the others**, from one marketplace it is not
  on yet (each card's own List stays, as a smaller button, for
  reviewing one marketplace's version first). "List it now" on the review flow's Saved screen
  opens the new item in Inventory with it open (`ItemReviewOutcome.saved(listNow:)`,
  `AddItemEnvironment.onListItem`).
- **Edit** (the item screen's bar, for an item that is not a draft): the item's title and
  description, its details, condition, and flaws, its measurements, its list price, the price
  price drops stop at ("Don't sell below"), its cost, and where and the day it was bought, each
  changed in place as on the review, with Save and Cancel
  (`ItemEditing`, and the review feature's `ItemEditModel` and `ItemEditView` through
  `InventoryEnvironment.editScreen`). Save sends only what she changed, on the version she read
  (`replaceItem`); a change made elsewhere meanwhile is read and hers applied on top of it once.
  A change here is Listora's only: while the item is for sale on a shop the form says that its
  listings keep the title, text, and price they have there, and that a shop's price is changed
  on that shop's card. The cost and the day of an item in a haul are the haul's and have no
  field: the form has **Edit haul** instead (below). A price to stop at that is above the list
  price (set too high, or left behind by a lowered list price) is said under its field and Save
  stays off, since the server refuses it. A draft has no Edit: it is reviewed.

  **Its haul** (`HaulEditView`, `HaulEditModel`): for an item that is part of a haul, "Edit
  haul" opens the haul's total, how many items it had, and the day and the place it was bought,
  filled in as they are, with "$1.67 each" under the count as she types. It is the haul's own
  step on the server (`replaceHaul`), so it has its own Save and Cancel, and under the fields it
  says what Save does: every item of the haul that is in Listora gets its new share as its
  cost and takes the day and the place, and nothing changes on a shop. A count under the items
  already in Listora, an empty count, and an empty total are said before Save. Once it is
  saved, Edit reads the item again for its new share and version: what she has not touched on
  the item follows the haul, what she changed there and has not saved stays, and the way out
  reads "Done" ([hauls.md](hauls.md)).

  **Its photos** lead the form (`ItemPhotosSection`, `ItemPhotosModel`, `ItemPhotoEditing`): a
  tap on one opens its choices, "Make cover", "Move earlier", "Move later", and "Remove photo".
  Unlike the details, each is its own step on the server (`reorderItemPhotos`,
  `deleteItemPhoto`), so it is made at once and the section says so; after one, the way out
  reads "Done" instead of "Cancel", and the item's screen reads the item again. Removing asks
  first with the typed word ([removals.md](removals.md)) and says that a listing already on a
  shop keeps the photos it has there, which is so: a listing takes the item's photos only when
  it is posted, changed, or put back for sale. The item's only photo has no choices: an item
  keeps at least one.

  **Add photos**, under them, opens the Add screen's own sheet for a saved item
  (`AddItemEnvironment.savedItemPhotos`, handed to the review feature as `PhotoAdding`, since a
  feature never imports another): the camera or the library, each photo prepared as the Add
  screen prepares one (2048 px, JPEG, no location), then added to the item after the photos it
  has (`createUploadSession`, the bytes to its target, `addItemPhoto`), one after another, with
  its progress in the sheet (`SavedItemPhotosModel`, `SavedItemPhotoUploader`). A photo that did
  not go through says why, and "Try again" sends it under the keys it had, so it is never added
  twice. The sheet takes no more than the item has room for (24 photos in all) and closes by
  Done; Edit then reads the item's photos again, and for a short while more until the new ones
  are ready to show. It adds to the item in Listora only: a listing already on a shop keeps the
  photos it has there, and the sheet says so.

  **On the website**, an item's page has "Edit photos" under its photos
  (`apps/web/src/features/items/ItemPhotosDialog.tsx`, `photo-edits.ts`): one row to a photo,
  the cover first and marked "Cover", with the same choices as buttons, "Make cover", "Move
  earlier", "Move later", and "Remove photo", each offered only where it can be done. They are
  the same steps on the server, made at once, and the dialog says so; its only way out is
  "Done". Removing asks first with the typed word and the app's own sentence, and the item's
  only photo has no choices. Adding a photo from the website is not there yet.

- **Item screen**: photos, title, SKU, status, list price; one row per marketplace (eBay, Depop,
  Poshmark, Mercari) with the listing's `statusDisplay`, how Listora works with that marketplace
  ("Listora does it for you through eBay", "... in your linked Poshmark account", or "You finish
  each step in the Mercari app"), the listing's own price, its last settled change and when ("Last
  change: Price changed (confirmed by eBay), Oct 24, 3:05 PM"), View on the marketplace and Share
  (the listing's `externalUrl`), the actions the server allows
  (`availableActions`) plus Retry when the newest operation failed and can be retried, and the
  listing's history
  (every operation, newest first; opening one shows its steps from `listOperationEvents`). Then
  cost and profit (the sale's profit once sold, "with estimated fees" until the marketplace
  reports them; before that "Profit at list price", labeled as before fees and shipping), Mark as
  sold, and the details with the storage location. A marketplace with no usable connection (only
  eBay needs one) says how to list there ("Connect your eBay account in Settings > Marketplaces to
  list it here."). The size row edits the item's size (`replaceItem`, read again and applied once
  more after a `409`): every marketplace refuses clothing and shoes without one, so a listing
  refused for its size can be fixed and listed again. A `draft` item (from another device, or an
  earlier install, so not a draft on this iPhone) offers Review item, which opens the review
  flow. A sold item shows its sale (profit, ROI, the
  delist run), and after a canceled or returned sale, "Put it back for sale?" ([sales.md](sales.md)). Relist
  is offered only while the item is not sold or archived.
- **List flow**: List opens the marketplace choice, with the row's marketplace selected. eBay is
  offered when the account's eBay connection is usable (its API, or a linked eBay session,
  [ebay-automation.md](ebay-automation.md)); Poshmark, Mercari, and Depop (without an API or
  automation connection) are offered as assisted: listing them creates a task the seller finishes in the
  marketplace's app ([tasks.md](tasks.md)). A marketplace the item is already on is not offered.
  Each chosen marketplace's version is reviewed in turn ("Poshmark listing (2 of 2)"), starting
  from the seller's own copy for it from the review screen (`ListingCopyStore`), else the
  accepted analysis's variant for it, else the item's title and description, with the item's
  list price; eBay's title is counted against its 80 characters. Poshmark's, Mercari's, and
  Depop's category is the one the review's pre-fill settled; while it is a question, its ranked
  short list shows as one-tap rows, every category behind "More categories"
  ([marketplace-prefill.md](marketplace-prefill.md#listing-with-it)). Publish (or "Create Poshmark
  task") creates the draft listing (`createListing`, or `replaceListingDraft` for a draft a
  refused publish left) and publishes it (`publishListing`); a refusal (`422`, for example "eBay
  needs at least one photo.") stays on the review with the message.
- **Assisted listings**: a listing waiting on the seller ("Your turn: list it on Poshmark") has
  "Open task", which opens its task; Retry after a dismissed task makes a new one.
- **Changes**: Change price, End listing (sold elsewhere, or no longer available), Relist, and
  Check the listing each queue one operation. Retry re-queues the failed operation
  (`retryOperation`). Change price warns, without refusing, when the new price is below the
  item's floor on that marketplace (`getItemPricing`), as the price screen does. End listing
  asks first, with the word typed and the reason as its two buttons
  ([removals.md](removals.md)). A change waiting
  to try again offers Try now (`tryOperationNow`), which runs that attempt at once; when it is
  next tried is Listora's, not shown.
  When two or more marketplaces can take the same change, Relist all and End all (with one
  reason for all) queue it on each at once; each card then shows how its own change goes, and a
  marketplace Listora couldn't reach is named in the notice.
- **Work on this iPhone**: while the phone runs a listing's change, that listing's card shows
  the step it is on, its number, and about how long is left ([phone-execution.md](phone-execution.md)).
- **Activity**: the item's timeline, newest first: every step of every marketplace action, its
  tasks, sales, and delists ([activity.md](activity.md)). Browser sessions, sale checks, and step
  timings are Listora's diagnostics, for the operator's timeline only.

## Never show success the server has not confirmed

- Every status the app shows is the server's `statusDisplay` label, unchanged ("Active
  (confirmed by eBay)", "Ending the listing...", "Couldn't end the listing. Tap Retry.", "Checking...",
  "Your turn: end the listing on Poshmark", "Done (you confirmed)"). The app never sets a status
  itself: after an action it reads the item back and shows what the server says, which is
  "Listing it..." or "Ending the listing..." until the engine has verified the change on the marketplace.
- **Live updates.** While any listing's newest operation is unfinished (queued, running,
  retrying, verifying), the item screen reads the item again every second; for a retry it waits
  until the retry is due, at most 15 seconds. Polling stops when the screen goes away.
- An action is sent with one Idempotency-Key, and sent again with the same key when the answer
  was lost, so a dropped connection never queues a change twice. A refusal shows its message.

## A long list

A shop of several hundred items is read a page at a time, and `listItems` has two things for a
list that long (`apps/api/src/items/list-long.int.test.ts`):

- **How many there are.** With `includeTotal=true` the answer says how many items the filters
  and the search leave in all (`total`), whatever the page, so a list can say "120 of 456". It is
  one more statement (a count over the same filters), only for a request that asks: without the
  parameter the answer is `data` and `nextCursor` and nothing more, as before it existed, so an
  app installed earlier reads what it always read.
- **A part read again, where it stands.** `until` takes a `nextCursor` the list answered with
  before and ends the answer at that place; with `cursor` it asks for the items between two
  such places as they are now. A list that already shows several pages can so read one of them
  again (the one on screen, after a change) and put the answer in its place: an item added
  there is in it, one deleted or moved out of it is not, and nothing else that is loaded is
  read. A part that now holds more than `limit` answers with a `nextCursor` to go on from, with
  the same `until`. The place is a value of the order, not a row, so it still ends the part when
  its item is gone ([sorting.md](sorting.md#paging)).

Reading the list, with or without them, changes nothing.

**In the app** (`InventoryListModel`, `ItemListParts`, `InventoryListFollowing.swift`): the list
keeps what it read as parts, one to a page of 50, each with the place it was read after and the
place it ended at.

- **More as she scrolls.** A row that comes on screen within 20 rows of the end of what is
  loaded starts the next page, and the one after while such a row is still on screen, so a fast
  scroll does not stop at each page's end. There is no button.
- **How many.** Under the quick filters, where it stays in sight: "120 of 456 items" while there
  is more to scroll to, "456 items" once everything is loaded. The total is the server's, for
  the search and the filters in effect, read with the first page and again with every later read
  of the top of the list.
- **Her place.** Opening an item and coming back, changing tabs, and coming back from the
  background replace nothing: the same rows are there, at the same place, under the same
  search, filters, and order. Only another search, filter, or order starts the list from its
  first page, and that list is shown from its top, wherever she had scrolled to in the last one.
- **After iPadOS ended the app** in the background, the next start has the same search, filters,
  and order, and the same item at the same place (`InventoryPlace`, kept on the device each time
  she stops scrolling or changes what is shown). The list is read down to that item before it is
  shown; when the item is gone, the one now in its row is there instead. A client is kept by
  number and letters, never by name, and signing out forgets it all.
- **Rows above her never move what she is looking at** (`InventoryScroll`). When items are added
  or removed above the top of the screen, the item there stays at the same point. In the grid
  every item also keeps its column: one new item would push each of the others a column over, so
  the grid gets as many empty cells at its very top, out of sight, as keep the columns, and they
  are gone once she stops back at the top. At the top of the list a new item simply shows. A
  change that arrives while she scrolls waits until she stops.
- **Changes show in place.** Each time the list appears, on pull to refresh, when the app comes
  back to the front, and when what changes her items without the list's doing ends (a check of
  her shops, an import, a change this device was making on a shop:
  `InventoryEnvironment.isChangingItems`), the list reads again the parts with a row on screen
  and the top of the list, each between its own two places (`until`), and puts the answers
  where they stand. An item added there is in it, a changed one shows as it is now, a deleted
  one is gone, and one that moved in the order is where the later read has it, once. Every
  other part is read again when she scrolls to it. A chosen item that is gone is no longer
  chosen. Nothing else that is loaded is read, and nothing is dropped.
- **With no connection** the rows stay and the banner says when the oldest of them was read;
  signed out, the list empties and says so.

A client's page uses the same model for its items, so it keeps what it loaded as well, and says
how many items there are beside "Items". Its place is not kept once the app was ended, and rows
added above it move it: it scrolls with the rest of the client's page.
`InventoryLongListTests` holds the model against a list that pages as the server does,
`InventoryPlaceTests` her place, and
`InventoryLongListUITests` the screen on a seeded account of 160 items (`POST /items/many` on
the local stack's control endpoint, `packages/e2e/src/long-list.ts`).

**On the website** (`apps/web/src/features/items/inventory-list.ts`, `InventoryPage.tsx`): the
inventory loads the next 48 items by itself when the end of the loaded ones comes near the
window (a browser that cannot tell gets a "Show more items" button), and says above the items
how many are loaded and how many there are for the search and the filters in effect ("96 of 456
items", then "456 items"). The loaded items are kept for half an hour while she is on another
page, and how far down she was goes with the history entry she left from, so Back from an item
shows the same items at the same place, with the same search, filters, and order, which are in
the address. Whenever the list is asked again (she comes back to it or to the browser tab, or
an item was changed on the website), only the top of the list, with the total, and the parts on
screen are read, each between the two places it was first read between, and put back where
they stand; a part she is not looking at is read when she scrolls to it and stops. Nothing she
has loaded is dropped, and the page never starts over from its first items. Items added or
removed above the top of the window leave the item there at the same height (`HeldPlace.tsx`);
in the photo wall it may be in another column. After a reload the search, filters, and order are
there and the list starts at its top: the website keeps nothing in the browser to know her place
by ([web.md](web.md)).
`InventoryLongList.test.tsx` holds it, against an API that pages its list as the server does.

## The API behind it

- **Listing actions** (`apps/api/src/listings/actions.ts`): `createListing` makes a `draft` with
  Listora's variant (title, description, price, category, condition, item specifics, hashtags).
  A marketplace Listora reaches only through its API (eBay) needs the account's connection
  (`409 marketplace_not_connected`, or `marketplace_reauth_required` for one that needs
  reconnecting). `publishListing`, `reviseListing`, and `relistListing` build the listing content
  from the item as it is now (its ready photos' listing images) and the variant, refuse what the
  marketplace's adapter would refuse (`422`, the adapter's message, before anything is queued),
  and queue the operation; `changeListingPrice`, `endListing`, and `verifyListing` queue theirs
  with the desired state. Each answers `202` with the listing and the operation.
- **One change at a time.** A listing allows an action only when no operation on it is
  unfinished, and only in the state it needs: `publish` for a draft never queued (a failed
  publish is retried, never published twice, since it may have been applied), or whose publish
  was refused before sending (nothing reached the marketplace, so the seller fixes it and
  publishes again; `replaceListingDraft` allows that draft too), price, revise,
  end, and check for an active listing, relist and check for an ended one. A failed operation
  never blocks the others (a failed price change still lets the seller delist). The same rule
  computes `availableActions`, each in the mode the marketplace's capabilities give it: `api`,
  or `assisted` (the action makes a task, [tasks.md](tasks.md)); an assisted listing is never
  offered a check, since Listora cannot read it.
- **Listing views** show the newest operation that was not canceled as `latestOperation` and
  derive `statusDisplay` from it (`describeListingStatus`); an operation's own `statusDisplay`
  names what it did ("Price changed (confirmed by eBay)", `describeOperation`), so the history
  never borrows the listing's current state. The variant is Listora's version of the listing:
  a price change or revise records the requested values at once, with the status saying they
  are being applied.
- **Item status follows the listings**: the engine makes a `draft` or `ready` item `listed` once
  one of its listings is confirmed active (read-back or user confirmation) and a `listed` item
  `ready` again once none is (`syncItemListedStatus` in `@listora/operations`).
- **Operations** (`apps/api/src/operations`): `listOperations` (by item, listing, status),
  `getOperation`, `listOperationEvents` (oldest first, numbered, with a user-readable message per
  step), and `retryOperation` and `cancelOperation` through the engine's own commands.

## Local development and tests

- The local stack the UI tests run against (`packages/e2e`, started by `make ios-test`) also runs
  the fake eBay in its process, gives the API and worker a token vault key of its own, and
  connects the test user's eBay account through the fake's consent page, so a test can publish at
  once. The worker's operation delays are a tenth of production's (`OPERATION_RETRY_DELAY_SCALE`
  in `.env.example`), so an eBay change, which needs two matching reads one delay apart, is
  confirmed in about 3 seconds.
- **Control endpoint** (`packages/e2e/src/control.ts`, `LISTORA_E2E_CONTROL_URL`): UI tests seed a
  ready-to-list item (`POST /items`) and make the fake eBay fail the next matching request
  (`POST /ebay/faults`, `DELETE /ebay/faults`). Local only; the app never calls it.
- `ListingFlowUITests` drives inventory → item → List → publish to "For sale (confirmed by eBay)",
  a price change, an injected delist refusal to "Couldn't end the listing. Tap Retry.", Retry to "Ended
  (confirmed by eBay)", and search by SKU. `ReviewFlowUITests` ends in the Inventory tab, where the
  item it saved is listed. `apps/api/src/listings/actions.int.test.ts` runs the same flow against
  the API with a real operation worker and the fake eBay.
- `ClientPostingModelTests` (one client and one marketplace: only that client's items for sale
  are read, a draft left on the site is posted and an item already there is not, a read-only
  account cannot be picked and nothing is sent to one, a given-back item is skipped),
  `ClientInventoryTests` (the owner filter, a client page's scope and order), and
  `ItemCardTagsTests`. `ClientPostingUITests` filters Inventory to a client of its own on the
  local stack, posts their two ready items to the fake eBay, checks another client's item got no
  listing, then makes eBay read only and finds it refused; on an iPad it also opens the
  client's own page for the wall, the shortcut, and a card opening the item. `ClientInventoryUITests` opens a
  client's page from an iPad's sidebar (the debug sample's clients, `StubAPIServer`'s items) and
  flips the wall to the list.
