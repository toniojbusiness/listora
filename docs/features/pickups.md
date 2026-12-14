# Pickups and the 90-day clock

A pickup is a bag the seller collects from a client on a day. Every item that came in it is on
that pickup's clock: two weeks to list it, a heads-up at day 75, and at day 90 what did not sell
goes on the client's Give back list. The seller taps "Returned" when they hand an item back, and
its listing comes down. The seller's own items have no clock.

The pickup itself (its day, its client, the items that came in it) and
`inventory_item.returned_on` are the clients groundwork's; see [clients.md](clients.md).

Code:

- `packages/today/src/pickup-clock.ts`: the clock's rules, pure. `pickup-facts.ts`: every
  pickup with its client and its items counted. `pickup-cards.ts`: Today's cards.
- `apps/api/src/pickups`: the routes, the item lists (`repository.ts`), the views, giving an
  item back (`return.ts`), and what counts as stock once one went back (`stock.ts`).
- `apps/api/src/listings/actions.ts`: `endListing`, which "Returned" runs, and the refusal to
  list an item that was given back (`assertListable`).
- `apps/ios/Packages/Features/Sources/PickupsFeature`: the screens. The app wires them in
  `AppFeature/AppDependencies+Pickups.swift`.

No AI is involved. The only marketplace work is End listing, through the operation engine.

## The clock

The rules are `PICKUP_RULES` in `pickup-clock.ts`, and one function reads them,
`pickupClock(pickedUpOn, today)`:

| Date                | Rule                   | A pickup made on 2026-12-01 |
| ------------------- | ---------------------- | --------------------------- |
| "Finish listing by" | The pickup day plus 14 | 2026-12-15                  |
| The heads-up starts | The pickup day plus 75 | 2027-02-14                  |
| "Goes back on"      | The pickup day plus 90 | 2027-03-01                  |

- **Days are calendar days.** A pickup day is the seller's own (`YYYY-MM-DD`, as they wrote
  it), and "today" is the seller's today: the calendar day in the time zone their device sends
  (`timeZone`, as Reports and the money screens send it). Adding days is plain date arithmetic,
  so a month's length, a leap day, and a clock change never move a date. The server's own time
  zone plays no part.
- **Day 0 is the pickup day.** `day` counts the days since, `daysLeft` the days until it goes
  back (0 on that day and after), and `daysOver` the days since it was due.
- **Stages** (`PickupStage`): `listing` through day 14, `selling` from day 15, `heads_up` from
  day 75, `give_back` from day 90 on.
- **An item** is `to_list` (a draft, or ready), `listed`, `archived` (put away unsold), `sold`,
  or `returned` (`pickupItemState`). The first three are still with the seller, unsold: they
  are the ones the heads-up and the Give back list are about. An item archived after its sale
  stays `sold`. An item given back is `returned` whatever its listing says.
- **Words.** `daysLeftLabel` says the days as the app shows them: "62 days left", "1 day
  left", "Goes back today", "Due back yesterday", "Due back 3 days ago". The apps show these
  and never count a day themselves, so the iPad, the iPhone, and the web say the same.

Both readers of the clock (Today's cards and the pickups API) call `pickupClock`, and both
count a pickup's items with `loadPickupFacts`, so they cannot disagree.

## The API

Paths are in `packages/api-contract/paths/pickups.yaml`, schemas in
`components/schemas/pickups.yaml`. Every read takes `timeZone`.

- **`getPickupClock`** (`GET /v1/pickup-clock`, optional `clientId`): every pickup with its
  three dates, `day`, `daysLeft`, `daysOver`, `daysLeftLabel`, `stage`, its items counted
  (`tally`), `open` (false once every item sold or went back), and `listingOverdue` (its
  "finish listing by" day passed with items still to list; never once its 90 days ended, when
  what was not listed goes back instead). The pickups that still need the
  seller come first, the one that goes back soonest first; then the finished ones, newest
  first. With them, three lists of items, at most 500 each:
  - `giveBack`: unsold items whose 90 days ended, the longest overdue first;
  - `headsUp`: unsold items from day 75, the fewest days left first;
  - `stillListed`: items already given back whose listing may still be live somewhere.
- **`getPickupClockPickup`** (`GET /v1/pickup-clock/pickups/{pickupId}`): one pickup and its
  items, the ones still with the seller first.
- **`returnItem`** (`POST /v1/items/{itemId}/return`) and **`undoItemReturn`** (`DELETE`): see
  below.

Making a pickup, moving its day, and deleting an empty one are the clients API's
(`createClientPickup`, `replaceClientPickup`, `deleteClientPickup`).

Another account's client, pickup, or item is `404`. A time zone the runtime does not know is
`422`.

## Giving an item back

`returnItem` records the day the seller handed the item back (`returnedOn`; the seller's today
when left out, never before the pickup day and never after today) and takes the item's listings
down. It is allowed on any day, not only once the 90 days ended: a client may ask for an item
early.

- **Through End listing, and nothing else.** For each listing of the item that may be live,
  `returnItem` calls `endListing`, the function the item screen's End listing runs: the same
  checks, the same `end` operation on the operation engine, the same honest status. There is no
  second way to a marketplace.
- **Read-only accounts are left alone.** End listing refuses a listing on a read-only
  connection ([read-only.md](read-only.md)), and `returnItem` does not work around it: the
  listing is answered as `left_up`, with the reason and what the seller can do ("...take this
  listing down in the Depop app"). The same goes for a listing with a change still in progress
  and for a marketplace Listora cannot end on.
- **Never false success.** The answer has one entry per live listing: `ending` (an operation
  was queued, named by `operationId`; assisted marketplaces get a task in Tasks) or `left_up`.
  A listing shows as ended only once the marketplace confirmed it or the seller did, as always.
  Until then the item is on `stillListed`, so a listing a buyer could still buy from is never
  out of sight.
- **Sending it again** for an item already given back keeps its day and tries the listings
  still live again ("Take down" in the app).
- **Refusals.** `409 invalid_state_transition` for an item that is not a client's, or that
  sold.
- **A returned item is not listed again.** `assertListable` refuses to create, publish, or
  relist a listing of an item with `returned_on`: "JR044 was given back to its client, so it
  can't be listed." Without this, the item would turn `ready` once its listing ended and "Post
  all ready items" would post it again.
- **Undo.** `undoItemReturn` takes the day away, for an item marked by mistake. Nothing is
  relisted by itself; the seller relists from the item screen. The item is stock again, exactly
  as it was (below).
- **History.** `item.returned` (the day, the client's number, the code) and
  `item.return_undone` go in the item's history, with End listing's own
  `listing.end_requested`. A client is named by number, never by name.
- **Locks.** The item's live listings are locked first, in id order, then the item: the order
  every listing action takes them in.

## A returned item is not stock

An item given back is with its client, so it is no longer something the seller holds to sell.
Giving it back does not change its `status`: the item keeps the one it had (and turns `ready`
once its listing ended, as any item does), and `returned_on` alone says it went back. So the
rule is read, not written, and undoing the return puts every list and count back exactly as it
was, with nothing to restore.

The rule is in one place on the server, `apps/api/src/pickups/stock.ts`:

- **Stock** is an item in `draft`, `ready`, or `listed` (`STOCK_ITEM_STATUSES` in `@listora/db`)
  that was not given back (`isStock`).
- **A file that lists every item** says "Returned" for one that was given back and did not sell
  since (`showsAsReturned`), as the apps do.
- **A list filtered by status** (`hasStatus`) answers a returned item under none of those three,
  whatever its own status says. It still answers it under `sold` and `archived`, which say what
  became of it, and without a status filter, where it is listed like any other item.

Every read that counts or offers stock asks there:

| Read                                         | What a returned item does                                 |
| -------------------------------------------- | --------------------------------------------------------- |
| `listItems` with `status`                    | Leaves Drafts, Ready to list, and Listed                  |
| `listItems` sorted `stale_first`             | Comes after what is for sale, with the sold and archived  |
| Dead stock on the profit dashboard           | Leaves the counts, the cost tied up, and the oldest items |
| Sell-through on the profit dashboard         | Is not among the items listed now                         |
| Today's `review_drafts` card and the summary | A draft given back is not one to review                   |
| "Post all ready items" on a client's page    | Is not read, so it is never counted or sent               |
| The inventory export (`exportInventory`)     | Reads "Returned", with the day in "Returned on"           |

What is not about stock still shows it: Inventory's All, a search, a client's page, the
`marketplace` filter (a listing a buyer could still buy from is never out of sight; it is also
on `stillListed`), and Needs you when its take-down failed. `Item` and `ItemSummary` carry
`returnedOn`, and the apps show "Returned Mar 1" in place of the status on the item's card, its
row, a client's page and the item sheet a card opens there, the To sort and Everyone lists, a
pickup's items, and the item screen. The item screen offers no List or Relist for it, and the
bulk List and Relist skip it with the reason; End listing stays.

## Today's cards

One card per pickup, never per item (`pickup-cards.ts`; the table of every card is in
[today.md](today.md)). A card is gone once its work is done.

| Card              | Shown for                                                                                       | Urgency                                  |
| ----------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `give_back`       | A pickup from day 90 with items still out                                                       | `high`                                   |
| `finish_listing`  | A pickup with items not listed yet, from 3 days before its "finish listing by" day until day 75 | `normal` before that day, `high` from it |
| `pickup_heads_up` | A pickup from day 75 to day 89 with items still out; it also says how many are not listed yet   | `normal`                                 |

Each card's action opens that client's pickups (`destination: pickups`, `clientId`), and its
`pickup` carries the dates. A card names the client by number ("Give back 2 items to Client
1"), as every list does. The morning summary says the same in a few words ("Give back 2 items,
list 1 pickup item...").

`getToday` takes an optional `timeZone` for the seller's day. Without one it uses the zone the
morning summary's setting keeps, and UTC for an account that has none yet. The morning summary
job passes the account's own zone.

## The screens

- **A client's page** has a Pickups section (`ClientPageSections` in Core): "New pickup", the
  Give back list, the items given back that are still listed, the ones going back soon, and
  the client's pickups as cards. Everyone's page shows every client's, each row and card
  marked with its client.
- **Settings > Business > Pickups** is the same for every client, the way to it in a narrow
  window, with a "New pickup" of its own that asks whose it is. Its row says what is due back
  ("3 items to give back").
- **Add Item's Listing for** starts a pickup too, for the client chosen there
  ([batch.md](batch.md#listing-for)): the bag is in her hands when she adds its items.
- **A Today card** about a pickup pushes that client's pickups on Today's own stack.
- **A pickup** opens to its items. An item still with the seller can be given back from there
  on any day; the pickup's day can be moved, and a pickup nothing came in can be deleted.
- **"Returned"** asks once ("Give JR044 back?"), then shows what happened to each listing in
  the server's words, with an Undo.

The app shows the server's dates, days, and words. It formats a calendar day as written
("Dec 15"), never through a time zone.

## Local development

Nothing to switch on. The e2e stack's control endpoint seeds a Give back list:
`POST /pickups/give-back` (`seedGiveBack` in `packages/e2e/src/seed.ts`) makes the invented
client Jane Roe a pickup dated 91 days back, with one item live on the fake eBay and one never
listed; `POST /pickups/listing` `{ listingId }` answers a listing's status, for a test to see
that it ended.

## Tests

- `packages/today/src/pickup-clock.test.ts`: days 14, 75, and 90 and the days on each side of
  them; month ends, year ends, and leap days; a clock change; one instant read as two days in
  two time zones; the seller's midnight; the days in words; an item's state.
- `packages/today/src/pickup-cards.test.ts`: when each card shows and leaves, its words, its
  urgency.
- `packages/today/src/summary.int.test.ts` and `morning-summary.int.test.ts`: the cards from
  real rows, the time zone given, kept, or missing, and the morning summary's sentence.
- `apps/api/src/pickups/pickups.int.test.ts`: the clock's dates and tally, the lists, the
  seller's own calendar, one client, another account's pickups as `404`, Today's cards
  through `getToday`, a return through End listing, a replayed retry, a read-only account left
  alone and said so, the refusals, a returned item not listed again, and undo.
- `apps/api/src/pickups/returned-stock.int.test.ts`: every read of stock before a return, after
  it (an item never listed, one still live, and a draft), and after undo, which must equal the
  first; the lists that still show a returned item, with its day; and the inventory export's
  Status and "Returned on", for a returned item and for one that sold all the same.
- `apps/ios/Packages/Features/Tests/PickupsFeatureTests` and `TodayFeatureTests/PickupCardTests`:
  what the screens show of the server's clock, the models, and Today's cards.
- `apps/ios/Packages/Features/Tests/InventoryFeatureTests`: "Returned" and its day on a card
  and a row whatever the status (`ClientInventoryTests`), no List or Relist on the item screen
  (`MarketplaceRowStateTests`), and the bulk List and Relist skipping it (`BulkActionModelTests`,
  `ClientPostingModelTests`).
- `apps/ios/Packages/Features/Tests/ClientsFeatureTests/ClientMappingTests.swift`: the same
  words on the clients' screens, kept when the item takes a new code.
- `apps/ios/ListoraUITests/PickupsUITests.swift`: against the local stack, a Give back card
  opens the client's pickups, "Returned" ends the listing on the fake eBay, a new pickup
  starts with 90 days left, Settings says what is due back, and a returned item leaves
  Inventory's Ready to list, reads "Returned" with its day under All, and is back once the
  return is undone.

## Data

No table of its own. It reads `client_pickup` and `inventory_item` (`pickup_id`, `status`,
`pre_archive_status`, `returned_on`) and writes `inventory_item.returned_on`
([clients.md](clients.md#data)).

## Open items

- **Days left on Inventory's cards.** `Item` carries the pickup day, not its dates. A card
  that shows days left should take them from this API, or from dates added to `ItemPickup`,
  rather than count them in the app.
- **Returned items in other reads of unsold items.** The full backup's photos
  (`IN_STOCK_STATUSES` in `apps/api/src/backups`), the sourcing insights' unsold items
  (`unsoldItems` in `apps/api/src/sourcing`), and the import's match against items not yet on a
  marketplace (`packages/imports/src/apply.ts`) read the status alone.
- **Automatic changes to a listing left up.** A returned item's listing that could not be
  ended (a read-only account) can still get a scheduled price drop or refresh until it is down.
- **A push at day 75 and day 90.** The heads-up is a Today card and a line of the morning
  summary; it has no notification of its own.
