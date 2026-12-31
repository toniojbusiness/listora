# Sales: mark sold, the sale lifecycle, fees, and profit

Plan task T-26. A seller records a sale Listora did not see ("Mark as sold"), moves a sale
through its lifecycle (confirmed, shipped, or canceled or returned), and sees each sale's fees,
payout, profit, and ROI. Listora never relists by itself: after a cancel or return it asks the
seller whether to relist the item and where, then relists through the operation engine. Code:
`packages/sales` (`lifecycle.ts`, `fees.ts`, `money.ts`, and `recordSale` in `sales.ts`),
`apps/api/src/sales`, the worker's `sale-fees.ts`, the adapters' `readOrderFees`
(`packages/marketplaces`), sold items for the sales history and for listings sold outside the
marketplace (`packages/imports/src/sold.ts`), and the iPhone's `SalesFeature`.

## Mark as sold: the same intake as a detected sale

`createSale` (`POST /v1/sales`) takes the marketplace, one or more items with each one's sale
price (a bundle is one order), the shipping the buyer paid, the sold time (now by default, never
in the future), and an optional order number. It stores an `inbound_event` (source `manual`) and
calls `recordSale`, exactly as eBay's webhook and the order poll do
([auto-delist.md](auto-delist.md)), so the sale's auto-delist starts in the same transaction:
every other listing that may be live gets its delist operation or an urgent assisted task, and
an item that already sold opens a double-sale incident. The listing the item sold through, on
the sale's marketplace, is `sold` from the sale's time (`recordSale` sets its row, whatever
reported the sale), so the item's screen shows "Sold on Depop" there rather than a live listing.
A sale canceled or returned later gives that row back (`active` again, as before the sale:
Listora never took the listing down), unless a read found the listing sold in the meantime; what
the marketplace did with it since is a read's to say
([imports.md](imports.md#listings-that-left-the-shop)). It answers `422` for an item listed twice,
a listing that is not that item's on the marketplace, or a negative amount; `404` for another
account's item; and `409 already_exists` for an order number Listora already recorded.

## Sales history

Connecting a marketplace brings in every sale the seller made there, not only the ones of
Listora's listings, and keeps it current: the sale checks of an automation connection
([automation.md](automation.md)) read the seller's sold orders, and each one becomes a sale.

- **The first check reads the whole history**: every sold order the marketplace's pages show,
  up to each adapter's history limit (Depop 600 sales, Poshmark 1,200, Mercari 25 pages and 60
  listing pages per tab, Vinted 10 pages of 20 orders and 150 order reads for each of in progress and completed), handed to the sale intake like any order. Later checks read the
  orders since the last. Migration `20261028095905_sales_history` made every existing
  connection's next check a full read, and a full read hands over again, once, an order an
  earlier check dropped (`history:order:<id>`, before sold items existed). An app built before
  this keeps working (the phone's call protocol is unchanged): its checks send no sold listing,
  so such a sale's sold item has only the order's title and price until the app updates.
- **A sold item without photos gets them later.** A check that reads an order already recorded,
  with its sold listing's photos, while the order's sold item has no photo at all, stores the
  order once more (`photos:order:<id>:<check>`, payload `purpose: 'photos'`) and queues
  `automation_sold_item_photos` (`packages/automation/src/sale-checks/sold-photos.ts`). The
  worker fetches up to 4 of them from the marketplace's image CDN (`soldItemPhotoMaker` in
  `@listora/imports`, as an import fetches photos, outside any transaction) and adds them to the
  item while it still has none, each processed like any photo (its 640 px thumbnail and listing
  size, [photos.md](photos.md)); the event ends `processed`, or `ignored` when none could be
  fetched or the item has photos by then, and the next check that reads the order tries again.
  It reads no extra page: the photos are the ones the check's own read showed. Migration
  `20261028152207_sold_item_photos` makes the next check of each Mercari connection with such a
  sold item a full read once more, so the sales an older app recorded get theirs (Poshmark's
  sales work is paused; its sold items get photos the same way at its next full read).
- **A sale of a listing Listora doesn't have** (sold before Listora was connected, or listed on
  the marketplace itself) becomes a **sold item**: the worker's `automation_sale_order` job makes
  the item from the sold listing as the sold pages showed it (`soldItemMaker` in
  `@listora/imports`: the title, text, brand, size, condition, category, and up to 4 photos,
  fetched from the marketplace's image CDN the way an import fetches them, outside the
  transaction), with that listing on its marketplace, `sold`, and records the sale on it.
  Without the listing, the order line's title makes it; with neither, nothing is recorded (the
  event is `ignored`). A photo that can't be fetched is left out; the sale is still recorded. A
  sold listing never joins an item Listora has by itself, even one that looks the same: a wrong
  match would delist that item everywhere else. One that carries the client code of an item the
  seller still has for sale, or that carries no code and looks like an item she has from
  another shop ([imports.md](imports.md#one-garment-one-item), case 5), is most likely that
  item, sold here while its other listing is still up: it is not made a second item, the order
  waits, and the seller is asked in the import's questions. Said to be that item, the sale is recorded on it, and each of its other
  listings gets a task that asks her whether to end it; her answer ends none
  ([imports.md](imports.md#one-garment-one-item), [shop-removal.md](shop-removal.md)). One that carries the code of a sold item
  with no sale (a garment she marked as sold on another marketplace,
  [below](#sold-outside-the-marketplace)) is that garment's sale, and is recorded on that item.
  Nothing on the marketplace changes by itself.
- **What the marketplace says of the order counts.** The sale price is what the buyer paid for
  each item (Depop's receipt: an accepted offer or a bundle discount, not the listing's price).
  An order the marketplace says shipped or was delivered (Depop's receipts, Mercari's sold tab)
  is recorded `shipped`. Fees the marketplace shows replace the estimate at once (Depop's
  receipt: what the items sold for less what the seller is paid, one actual "Depop's fees" line,
  so the payout is Depop's to the cent, the Boost fee included); elsewhere they stay estimated.
- **The sales history is recorded only.** A sale that sold before the connection's history ends
  (`sale_check_schedule.history_until`: when the marketplace was linked, its first check due at
  once; for a connection linked before this, the deploy that brought sales history in) has the
  detection source `history` ("Found in your Depop sales history."), of a Listora listing too. Its items are marked sold and nothing else happens: no
  auto-delist, delist run, or delist of any other listing, no notification, no Today ship card,
  and no Pack check order, unless the marketplace's order page says it still waits to ship
  ([pack-check.md](pack-check.md), "The to-ship list"). Only a sale that sold after the history
  ends is acted on, and one the seller has to ship now: an order the marketplace says still
  waits to ship that sold in the week before the history ends (`UNSHIPPED_BEFORE_HISTORY_MS`)
  is the sale check's (`poll`), with its delists, notification, Today ship card, and label read.
  Migration `20261030181825_unshipped_before_link` made the ones recorded as history before this
  the sale check's.
- **What changed reaches a sale recorded before.** A check that reads an order Listora has
  recorded, which the marketplace now says shipped (or delivered), marks its sale shipped
  (`updateRecordedOrder`), as the seller would. Each check reads back to the oldest sale on the
  marketplace still waiting to ship (sold in the last 30 days, `OPEN_SALE_LOOKBACK_MS`), not
  only the day before its last check, so a sale's shipping reaches it at the next sync.
- **An order canceled after payment no longer stands.** A sale check that reads an order the
  marketplace shows canceled or refunded after the buyer paid (`RemoteOrder.canceled`, Vinted so
  far, [vinted.md](vinted.md#sale-checks-and-auto-delist-m6)) cancels the sale Listora recorded
  of it, or records it returned once it shipped, exactly as the seller would
  (`settleCanceledOrder`, [the lifecycle](#the-lifecycle)), and tells the seller with one push.
  Such an order never becomes a sale.
- **One sale, reported twice.** A sale the seller marked sold by hand on a marketplace and then
  found there by a check (or its history) is the same order, not a double sale
  (`findSaleOfSameListing`, `@listora/sales`).

### In total and per marketplace

`getSalesSummary` (`GET /v1/sales/summary`) adds up the sales that stand (detected, confirmed,
shipped), all time: the number of sales (a bundle is one), the items sold, and the revenue (the
sale prices plus the shipping buyers paid, as the profit dashboard counts it), in total and per
marketplace, with when the first one sold. Each marketplace with a sale or a connected account
is listed, in the fixed `KnownMarketplace` order and never ranked
([profit.md](profit.md#marketplaces-side-by-side-never-ranked): eBay's licence forbids
comparing). The sales feed (`listSales`) lists sales newest sold first (then newest recorded), so
a history recorded at once still reads in order, or in another order by date, price, or profit
([sorting.md](sorting.md)); its cursor keeps the last sale's place in the order.

## Sold outside the marketplace

A garment that sold somewhere else leaves no order on Depop: the seller marks its listing as sold
there by hand. A sale check reads receipts, and such a listing has none; an import reads the
listings for sale, and it is no longer one. So until 2026-12-16 Listora never had it, and a
client's sold items missed every garment that sold off Depop before the shop was linked.

Now each connection's sold listings are read through once, and every listing Depop says the
seller marked as sold comes in with what Depop still shows of it. Code:
`packages/automation/src/depop/sales.ts` (the read), `sale-checks/job.ts` and
`sale-checks/sold-elsewhere.ts` (when it runs, and the hand-over), and
`packages/imports/src/sold.ts` (`settleSoldElsewhere`, what becomes of each).

- **What is read.** Depop's list of the seller's sold listings names each one's status:
  `PURCHASED` when a buyer bought it, `MARKED_AS_SOLD` when she marked it herself. The read goes
  through the whole list (up to 30 pages of 24) and takes the ones marked as sold that no
  receipt of the same read names: each one's text, photos, size, the price it shows, and when
  Depop last changed it. A sold listing cannot be changed any more, so that is when she marked
  it. A purchase that was refunded is not among them. Only GETs, on a read-only connection too.
- **Once per connection, in the visit of a sale check.** `sale_check_schedule` keeps whether the
  read is owed (`sold_elsewhere_read_at` is null). A shop linked now gets it with its first
  check. A shop that was linked before gets it with its next check, on the device at its next
  sync: that check reads her sales from where it always does, not her whole history again, and
  asks for the marked listings in the same call (`{ script: 'orders', soldElsewhere: true }`,
  [phone-execution.md](phone-execution.md)). It takes no run of its own. A check that runs in
  the runs kept for the delist after a sale never carries it
  ([sync.md](sync.md#room-for-the-delist-after-a-sale)): the read then waits for a check with
  room. When it has run, the row says when and how many listings it found
  (`sold_elsewhere_found`), the worker logs `sold_elsewhere_read` with the same counts, and it
  never runs again.
- **A read that fails does not hold up the sales.** A check that asked for the marked listings
  and failed counts (`sold_elsewhere_attempts`) when the failure may be the sold list's: a page
  Listora could not read, one that took too long, Depop's own error. A check that never
  reached Depop, was put off or stopped, or needs a relink does not count. After three,
  the read is given up (`sold_elsewhere_given_up`, an error line for the operator) and the
  checks read the sales alone again. An operator sets the count back to 0 to try again. An app
  whose scripts are older than the question answers the orders alone: the read stays owed, not
  counted, and runs once the app has taken the server's scripts.
- **What she marks later.** After that read, a sale check asks for the newest of them too, at most
  once a day (`NEWEST_SOLD_EVERY_MS`) and only where the same room for background work is left:
  the marked ones on the pages of her sold list the check reads for its receipts anyway, or on the
  list's first page (24 listings) when no receipt needs one. So it takes no run of its own, and
  costs the visit one request more at most, a day (`soldElsewhere: 'newest'`). Each one marked
  since the whole read is handed over, once. That covers a garment Listora never held: listed and
  marked as sold between two syncs. A look that fails is not repeated by the next check, which
  reads her sales alone; it is tried again a day later. More than a page of listings marked and
  sold since the last look is the one thing it can miss. Only Depop's pages tell a listing she
  marked from one a buyer bought, so no other shop is read this way.
- **A sold item with no sale.** Each listing is handed to the worker like an order (an
  `inbound_event`, `sold-elsewhere:<listing id>`, once per listing, on the `automation_sale_order`
  job), and becomes an item made the way a sales history item is: its title, text, details, and
  up to 4 photos, with that listing on Depop, `sold` since the day she marked it. The item is
  `sold` from the start. It is the client's whose code its text carries, with that code, or her
  own with no code ([imports.md](imports.md#client-codes)).
- **Nothing of a sale is made up.** There was no buyer on Depop, so there is no `sale`: no sale
  price, no fee, no sold day. The price the listing shows is the item's list price and the
  listing's price, the price it was listed for. It is never copied into a sale.
- **One garment stays one item** ([imports.md](imports.md#one-garment-one-item)):
  - a listing Listora already has under that id is left exactly as it is, and so is its item;
  - its code names an item that sold (her Poshmark sale of the same garment, read from her
    closet): the Depop listing joins that item, which changes in nothing else. That sale is
    where it sold, for how much, with which fees, and when;
  - the other way round, a sale whose listing carries the code of a sold item with no sale is
    recorded on that item, not on a second one. So the two shops end as one item whichever is
    read first;
  - its code names an item she still has for sale: only she knows whether that garment is gone,
    so she is asked, with the import's own question. "It is that item" adds the listing to it
    and leaves the item as she set it; the listing then says sold with no sale, so Today asks
    where it sold and the item goes on no other marketplace until she says
    ([imports.md](imports.md#listings-that-left-the-shop)). "It's a different item" makes a sold
    item of its own, the same client's with no code. "Don't import" leaves it out;
  - its code names an item that already has a listing on Depop (she listed the garment again,
    and marked the earlier listing as sold): Listora has that garment, so nothing is made;
  - no code, or one no item has: a sold item of its own. It never joins anything by its looks. When
    it looks like another sold item she is asked whether the two are one garment
    ([imports.md](imports.md#two-sold-items-one-garment)).
- **What she sees.** The item reads "Sold" on every list, with no sale on its card, and sits
  with its client's sold items at the bottom of the client's page. On its own screen the Depop
  listing reads "Marked as sold on Depop" (`marketplace_listing.marked_sold_at`, the day she
  marked it), never "Sold on Depop", whatever sale is recorded on the item later, and its
  history says "Marked as sold on Depop". Today asks nothing about it, and nothing of it can
  be listed again. Activity names the read's events "A Depop listing you marked as sold, seen by
  a sale check".
- **Money.** Every figure comes from sales, so an item with no sale counts for nothing: it has
  no line on its client's statement, nothing is owed for it, and it is in no profit, payday,
  take-home, or report ([consignment.md](consignment.md#statements)). It is not placed before or
  after the day its client's sales count from, since it has no sold day to place.
- **Where it sold and for how much.** A sale recorded on the item says it: `createSale` (Mark as
  sold) takes the marketplace, the price, and the day, as for any item, and from then on it is a
  sale like any other, on the client's statement by its own day. Nothing else is needed on the
  server, and no double sale is opened, since the item had no sale. The app's item screen offers
  Mark as sold on such an item (`Item.isSoldWithNoSale`), with a line that says the item is in
  none of her numbers until the sale is recorded, and the form starts on the shop she marked it
  sold on; the installed iPad build (`a4e732bd`) shows the button only on an item that is not
  sold, so this arrives with the next app install. A garment that also sold on Poshmark needs
  none, since its Poshmark sale is recorded on it.

Tests: `apps/worker/src/sold-outside.int.test.ts` (processes, the fake Depop and Poshmark, the
phone runtime at the installed app's version: marked before linking, the catch-up for a shop
linked before with her setup untouched, and one item with the Poshmark sale in either order),
`packages/imports/src/sold-elsewhere.int.test.ts` (each rule above on real Postgres, with a
snapshot of every item she had), `packages/automation/src/sale-checks/sold-elsewhere.int.test.ts`
(which check carries the read, once, and when it is given up),
`packages/automation/src/phone/after-sale-room.int.test.ts` (never in the runs kept for the
delist after a sale), `packages/automation/src/depop/adapter.int.test.ts` (the read on the fake
Depop), and `apps/api/src/consignment/sold-outside.int.test.ts` (a client's page, the statements,
payday and take-home to the cent, the item's screen, and a sale she records on it).

## The lifecycle

```text
detected ──confirm──▶ confirmed ──mark_shipped──▶ shipped ──record_return──▶ returned
   │  └──────────mark_shipped──────────▲   │
   └──cancel──▶ canceled ◀──cancel─────────┘   confirmed ──record_return──▶ returned
```

`Sale.availableActions` lists what a sale allows now (`availableSaleActions`), and the app shows
only those. Each step is a POST with an `Idempotency-Key`; a step the status does not allow is
`409 invalid_state_transition`. Every change locks the sale, then its items, and writes the
items' audit log.

- **Confirm** (`confirmSale`) records `confirmed_at`.
- **Ship** (`markSaleShipped`) records `shipped_at`, the label cost the seller paid outside the
  payout (`shippingCost`, optional), and moves the items to `shipped`. The app and the website call
  it Already Shipped, with one tap and no label cost: Edit adds that
  ([today.md](today.md#sold-items)). **Undo** (`undoSaleShipped`) gives the sale and its items back
  exactly what they were, for a shipping the seller recorded herself.
- **Cancel** (`cancelSale`, before shipping) and **return** (`recordSaleReturn`, once confirmed
  or shipped). The sale no longer stands, so:
  - its delists that reached no marketplace yet are canceled (`cancelUnsentDelists` in
    `@listora/operations`: queued or waiting to retry and never sent through an API, or waiting
    for the seller, whose task is dismissed). A delist that may have reached the marketplace
    finishes, and its read-back records what is true. Canceled delists raise no SLA alerts;
  - a double-sale incident the sale was part of is resolved;
  - each item with no other sale that stands goes back to `listed` (a listing is still active)
    or `ready`, and its relist decision (`sale_item.relist_decision`) becomes `pending`.

## Relist only by the seller's choice

While a decision is `pending`, the sale's item carries `relist.options`: the item's newest
listing on each marketplace with its honest status and `canRelist`, which is true only where the
item screen would offer Relist (an ended or sold listing Listora wrote, with nothing running, in
API mode). `getItem` adds `relistPrompt`, and the app asks "Put it back for sale?". `decideSaleRelist`
records the answer per item: the listings to relist, each queued as a `relist` operation with
the listing actions' own checks (`relistListing` in `apps/api/src/listings/actions.ts`), or
none (`declined`). A listing that is not offered is `422`; a second answer is `409`. Assisted
marketplaces are relisted by the seller in the marketplace's app until assisted actions land
with the task inbox (T-21).

## Fee lines

Every sale has its fees as `fee_line` rows (marketplace, payment, shipping label, promotion,
tax, other), each `estimated` or `actual`:

- **Estimated at once.** `recordSale` adds one line per rule of the marketplace's fee table in
  effect on the sold day (`estimateFeeLines` in `@listora/pricing`, [pricing.md](pricing.md)),
  computed on the order's total sale price (so eBay's per-order fee is charged once per order),
  with the rule's name and the table's version.
- **Actual when the marketplace reports them.** For a sale with an order id on a marketplace
  whose adapter has `readOrderFees` and an API connection, recording it queues the `sale_fees`
  job. The job asks the marketplace and, once it answers, replaces the estimated lines with the
  actual ones in one transaction, so a sale never mixes the two. eBay's fees come from the
  Finances API (`getTransactions` by order id: the `SALE` transaction's marketplace fees,
  `SHIPPING_LABEL`, and Promoted Listings `AD_FEE` charges; [ebay.md](ebay.md)); Depop's from
  the order's `seller_fee_breakdown` ([depop.md](depop.md)). Not reported yet, or a temporary
  failure: the job runs again after 2 minutes, then 10, 1 hour, 6 hours, and 24 hours, and then
  stops. No access (a connection granted before Listora asked for `sell.finances`), an unknown
  order, or no fee at all: the sale keeps its estimate.
- **Actual when the seller types the payout.** For a sale with a client's item whose fees are
  an estimate, the payout the marketplace showed, typed by the seller, replaces the estimated
  lines with one actual line, "Fees, from the payout you typed"
  ([consignment.md](consignment.md#estimated-fees)); the marketplace's own fees, reported
  later, replace it in turn.
- **Hers once she corrects them.** Fees the seller corrects ([Correcting a sale](#correcting-a-sale))
  become one actual line, "Fees, as you corrected them", and are never replaced: the `sale_fees`
  job stops for a sale whose `corrected_figures` name `fees`, and checks again under the sale's
  lock before it writes, so fees corrected while the marketplace was being asked stay hers.

## Correcting a sale

`correctSale` (`PATCH /v1/sales/{saleId}`, `correctSale` in `@listora/sales`) lets the seller
correct what Listora recorded for a sale that stands: what each item sold for, the day, the
shipping the buyer paid, the fees as one amount, the label cost, and where it sold. Only the
figures sent change. It changes Listora's record only: nothing is sent to a shop, and no
listing is ended, put back, or made.

- **Only what differs is a change.** A figure sent as it already is changes nothing and leaves
  no line in the history.
- **The history keeps every change.** Each one is an `audit_log` row (`item.sale_corrected`,
  with the figure, what it was, and what it is now), shown in the sale's activity in plain
  words: "You changed what it sold for from $45.00 to $42.00", "You changed the day it sold from
  Dec 10, 2026 to Dec 8, 2026" (the day as the seller counts days), "You set the label cost to
  $5.25". A figure of the whole sale is kept on its first item, so the history says it once.
- **Which figures are hers.** `sale.corrected_figures` (and `Sale.correctedFigures`) names the
  figures she corrected. On a sale Listora read from a shop every other figure is as the shop
  reported it, and the screens say so.
- **The money follows by itself.** The payout, the profit, her take-home, and a client's split
  are worked out on read, so they are the corrected figures' at once. An estimate is worked out
  again from the corrected price, day, and shop; fees the shop reported stay the shop's; a
  payout she typed stays what she typed, and the fees become what is left of what the buyer
  paid now (a price under that payout is refused until she corrects the fees too). Fees she
  corrects on a client's sale count as entered by her, as a typed payout does: the split then
  shows the payout her fees come to and says which she did (`SaleSplit.sitePayoutFromCorrection`,
  from the sale's fee line: "Payout after the fees you corrected", where a payout she typed
  reads "Payout you typed").
- **The day keeps the listing's.** A listing the sale marked sold ended at the sale's time,
  which is how a cancel or return gives it back ([The lifecycle](#the-lifecycle)); it moves
  with the corrected day.
- **Where it sold.** Only on a sale she marked sold herself. The sale's items lose the link to
  their listing on the shop it was first recorded on, and the listings stay exactly as they
  are; a later report of the sale by the shop it really sold on meets it as the same order. A
  sale Listora read from a shop sold where the shop says (`409`).
- **A canceled or returned sale** keeps its figures (`409`).
- **A sale on a paid statement.** A paid statement never changes
  ([consignment.md](consignment.md#statements)). When a correction would change a
  client's share of a sale on one, the request changes nothing and is answered
  `409 confirmation_required` with a sentence saying by how much ("... their share of it comes
  to $40.00, not the $36.00 you paid them: $4.00 more. The paid statement stays as it is, so
  settle the difference with them yourself."); sent again with `Listora-Confirm: remove`, the
  word she typed, it saves. The difference then shows where a paid sale that changed later
  already does: the profit dashboard's "after payout" amount and Reports' "Changed after
  payout" row ([profit.md](profit.md), [reports.md](reports.md)).

It is safe to run while she works: it takes the sale's items' locks, then the sale's, as a typed
payout does, and changes only that sale's rows.

On the website a sale that stands has **Edit** on its page (`apps/web/src/features/sales`:
`SaleEditDialog`, `correction.ts`). The form opens as the sale is, Save is off until something
differs, and only what she changed is sent; the day keeps the time of day it sold. It says that
only Listora's record changes, and on a sale Listora read from a shop that where it sold stays.
The page adds no amounts up: a sale with one fee line opens with it, one with several opens
with the fees field empty, which leaves them as they are, and anything that depends on a sum
(fees above what the buyer paid) is the server's to refuse, shown in its words. A sale on a paid
statement is asked in the server's sentence with the typed confirmation, and only the request
from that question's button carries the word. The page then says whose the figures are ("eBay
reported what it sold for and the day. You corrected the fees."), a fee she corrected reads
"Corrected by you", and a History section lists the sale's changes in the server's words,
newest first (`getSaleExplanation`, read only for a sale with a corrected figure).

## Payout, profit, and ROI

`saleMoney` (`money.ts`) computes, in integer cents:

- **Payout** (`netProceeds`): the sale price plus the shipping the buyer paid, minus every fee.
- **Profit**: the payout minus the label cost the seller paid outside the payout (zero until
  known) minus the items' cost; absent until every item of the seller's own has a cost. An
  item sold for a client cost the seller nothing ([consignment.md](consignment.md)), so it is
  sold at a cost of zero, never a missing one (`SOLD_ITEM_COST` in `@listora/sales`, read by
  the sale, the Sales list and its order by profit, Today's money, the profit dashboard, and
  Reports alike): its sale has a profit with no cost to enter, shows no cost, and is the profit
  before the split. A sale from before the item's client was added is the seller's own
  (`SOLD_FOR_CLIENT`, in the same file) and keeps the item's cost.
- **ROI** (`roiBasisPoints`): the profit over the cost, in basis points; absent for a zero cost.
- **Estimates.** `feesEstimated` is true while any line is estimated, and the app labels the
  payout and profit "(estimated)".
- **Bundles.** Order-level amounts (shipping charged, order fees, label cost) are split across
  the items by sale price, largest remainder first, so the items' shares add up exactly.

`Sale` shows the order's money and each item's share; `Item.saleSummary` shows the item's share
of its latest sale that stands.

## On the iPhone

- **Item screen.** "Mark as sold" (for a draft, ready, or listed item, and for a sold item with
  no sale) opens the form: where it
  sold (the marketplaces it is listed on first), what each item sold for (the list price to start
  with; "Add item" adds bundle items), the shipping the buyer paid, the day, and an optional order
  number. It keeps one Idempotency-Key per filled-in form, so a lost answer never records two
  sales. A sold item leads with its order (where it stands, where to find it, Pack and Already
  Shipped), then its profit, ROI, and the delist run's status
  ([today.md](today.md#the-sold-items-page)); after a cancel or return it shows "Put it back for
  sale?".
- **Sale screen.** The header and status, "Put it back for sale?" with one choice per relistable
  listing, the delist on each other shop as the server words it, under "Other shops" (it keeps
  reading the server while a delist runs), the fees with "Estimated" or "From <marketplace>", payout, label, cost, profit,
  and ROI, "How Listora found it" (which check saw the sale, where and when, and each delist's
  result and when it settled; [activity.md](activity.md)), and the actions the sale allows
  (cancel and return ask first). **Edit**, in the top bar of a sale that stands and was read
  from the server, opens the sale's figures to correct ([Correcting a sale](#correcting-a-sale),
  `SaleEditModel`, `SaleEditView`): what each item sold for (one field each for a bundle), the
  shipping the buyer paid, the day (the time of day stays the sale's), the fees as one amount
  with a line saying whose they are now (Listora's estimate, the shop's, or hers), the label
  cost, and, on a sale she marked sold herself, where it sold; a sale Listora read from a shop
  says where it sold stays. It opens as the sale is, Save is off until something differs, and
  only what she changed is sent. It says that only Listora's record changes. A sale on a paid
  statement is answered with the server's sentence about the difference, asked in the typed
  confirmation; the same Save then carries the word. Under the money the screen says whose the
  figures are: "Depop reported what it sold for and the day. You corrected the fees."; a fee
  she corrected reads "Corrected by you" where a shop's reads "From Depop"; and once a figure
  was corrected a History section lists the sale's changes in the server's words, with when,
  newest first (`SaleHistorySection`, the `item` entries of `getSaleExplanation`).
- **Sales tab.** All your sales on a price tag (Hang Tag, [design.md](design.md)): the total
  across every marketplace in Fraunces, how many sales and items since when, and each marketplace
  on the tag's string, a bead each with its own sales and revenue (a marketplace without a sale
  yet hangs on a loose string, "No sales yet"). Then the sales, newest sold first or in the order
  the Sort pill above them picks ([sorting.md](sorting.md)), each with
  its sold item's photo (the item's thumbnail, `SaleItem.thumbnailUrl`; the marketplace's initial
  until it has one), price and profit ("Est. profit" while fees are estimated; "Before split"
  for a sale with a client's item, whose profit is the whole sale's and not yet what the seller
  keeps), and the way to the profit dashboard ([profit.md](profit.md)), to the year's reports
  and CSV exports ([reports.md](reports.md)), and to "Ended after a sale": every listing Listora
  ended on another shop by itself, when, and why
  ([auto-delist.md](auto-delist.md#the-history-of-removals)).

## Local development

Nothing needs a credential. The fake eBay serves the Finances API's `getTransactions` (13.6% of
the item price and shipping plus the per-order fee), and the fake Depop the order fee breakdown.
The local stack's control endpoint seeds an item live on eBay (`POST /items/listed`), which
`SaleFlowUITests` marks sold on Depop, cancels, and relists on eBay; `SaleCorrectionUITests`
corrects the fees of a client's sale that is already on a paid statement, with the typed word,
and then the paid statement's note. The fake Depop site sells
listings with Depop's own receipts (an accepted offer, a bundle, shipped or not, canceled) and
lets the seller mark one as sold elsewhere (`FakeDepopSite.sell`, `sellBundle`, `markAsSold`).

Tests: `packages/imports/src/sold.int.test.ts` (sold items from a check's orders, with and
without the listing, never joining an item, without photos),
`packages/automation/src/sale-checks/sale-checks.int.test.ts` (the full history read and a
dropped order handed over again), `packages/automation/src/phone/work.int.test.ts` (Depop on the
phone: an unshipped sale from the week before linking is one to ship, an older one and a shipped
one are history, and a later check marks it shipped once its receipt says so),
`packages/sales/src/same-order.int.test.ts`,
`packages/imports/src/sold-photos.int.test.ts` (a sold item made without photos gets its sold
listing's from a later full read, once; a CDN that doesn't give them, and the next try; an item
that got photos meanwhile), `apps/api/src/sales/summary.int.test.ts` (with each sale item's
thumbnail), and the app's `SalesSummaryTests` and `SalesModelsTests`.

## Data

Migration `20261217203000_sale_corrected_figures`: `sale.corrected_figures`, the figures the
seller corrected (`SALE_FIGURES`), empty for every sale until she corrects one. One column with
a constant default: no row is rewritten.

Migration `20261025123116_sale_lifecycle`:

- `sale`: status `shipped`; `confirmed_at`, `shipped_at`, `canceled_at`, `returned_at` (each
  required by its status); `shipping_cost_cents` (the label cost outside the payout).
- `sale_item`: `relist_decision` (`pending`, `relisted`, `declined`; null while the sale stands)
  and `relist_decided_at`.
- `fee_line`: `description` and, for estimated lines, `fee_table_version`.

Migration `20261028095905_sales_history`: `sale.detection_source` gains `history`;
`sale_check_schedule.history_until` (where the connection's sales history ends: the row's
creation at linking, and the deploy for every existing connection); and every
`sale_check_schedule.checked_through` is reset so each connection's next check reads its whole
sales history. Down drops the column and turns `history` sales back into `poll` ones.

Migration `20261030181825_unshipped_before_link`: a sale recorded as history that is still
open, whose order the marketplace said waits to ship, and that sold in the week before its
connection's history ends, becomes `poll`. Down does nothing.

Migration `20261028152207_sold_item_photos`: resets `sale_check_schedule.checked_through` of each
Mercari connection whose account has a sale there of an item without photos, so its
next check is a full read that brings their photos. Down does nothing.

Migration `20261216091200_sold_elsewhere_read`: `sale_check_schedule.sold_elsewhere_read_at`,
`sold_elsewhere_found`, and `sold_elsewhere_attempts`, for the one read of a connection's listings
sold with no order ([Sold outside the marketplace](#sold-outside-the-marketplace)). Null on every
row, so every connection that exists is owed the read once. And
`marketplace_listing.marked_sold_at`: when the seller marked the listing as sold by hand, null
for every listing that exists. Down drops the columns.

## Open items

- A sold item with no sale gets its sale through `createSale`: the app offers it from the next
  app install (above), and the website on the item's page. `Item.saleSummary` has the sale of every
  sold item with one, also a sale from her history, so an item without it truly has none.
- Depop's fees come as one line; its receipt detail splits them (payment processing, the Boost
  fee, the Depop fee). The shipping the buyer paid is not recorded (it goes to Depop's label).
  Poshmark's and Mercari's checks show no fees, so theirs stay estimated.
- eBay: a sale of a listing Listora doesn't have is not recorded yet (Seller Hub's sold rows and
  the API's order poll name no title or photos to make the sold item of).
- A sold listing that is in fact an item Listora has (listed elsewhere through Listora) becomes a
  sold item of its own; asking the seller, as the import does, could join them.
