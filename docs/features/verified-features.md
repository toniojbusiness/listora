# Marketplace features: sellers see only what passed live

The seller sees only what Listora can actually do. That means features that are built, useful,
and proven on a real marketplace account. Listora keeps one list of each marketplace's customer
features, and a feature counts as **verified** only once it has passed a live end-to-end test.
Anything not verified is hidden:

- The app shows nothing of it: no screen, row, button, empty state, or error.
- The server never queues its checks for sellers.

Poshmark's offers are the first case. No Poshmark account with offers has been tested yet, so
Poshmark offer reads failed and showed the seller an error. Now Poshmark offers don't show at all.

Two exceptions, each the owner's call: Poshmark's three reads are on for every seller, two of
them ahead of their full live run ([Poshmark's reads](#poshmarks-reads-on-by-the-owners-decision)),
and so are linking Vinted and Vinted's three reads, every one ahead of its live run
([Vinted's reads](#vinteds-reads-on-by-the-owners-decision)).

| Where                                                          | What                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `packages/marketplaces/src/features.ts`                        | The list: the features, each marketplace's verified ones with their evidence    |
| `apps/api/src/marketplace-features/`                           | `GET /v1/marketplace-features` (`listMarketplaceFeatures`), which the app reads |
| `Core/MarketplaceFeatures` (iOS), `MarketplaceFeaturesService` | The app's copy of the list; only the features in it show                        |

## The features

| Feature           | What the seller gets                                                       | Gated where                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `sales_history`   | Past sales read from the marketplace's sold pages                          | It is a sale check's first read, so `sale_checks` requires it (the list's test checks this)                                     |
| `sale_checks`     | New sales found by reading the marketplace, which start their delists      | `enqueueSaleCheck`, `requestSaleCheck`, `dueSaleChecks`, `prepareSaleCheck`, the overdue mark and its push, Sync                |
| `offers`          | Buyers' offers read into Tasks                                             | `queueOfferCheck`, `requestOfferChecks`, the offer checks and offers in the API, offer tasks, Sync                              |
| `offer_answers`   | Accept, Decline, and Counter from Listora                                  | `offerActions` (an offer shows no answers, "Answer this offer in Depop."), `requestOfferAnswer`, the phone's claim              |
| `listing_import`  | Importing existing listings as items                                       | `importsFrom` (Import listings, starting one, Sync's listing reads), and the import's check of listings that left the shop      |
| `listing_refresh` | Refreshing live listings on a schedule                                     | `canRefresh` and the refresh schedule; the app hides Settings > Listing refresh and the item's Refresh this item                |
| `revise`          | Editing a live listing's details (title, description, aspects)             | `availableActions` (a live listing offers no `revise`), so `reviseListing` is refused before anything is queued                 |
| `market_comps`    | The thrift scan's comparisons from the marketplace's public search         | `createScan` hands the iPhone no read, `saveScanComparison` answers `404`; the card shows no row                                |
| `price_drops`     | Smart price drops on the seller's rules ([price-drops.md](price-drops.md)) | The price drop routes answer `404`, the schedule queues nothing; the app hides Settings > Price drops and the item's Price drop |

**Listora's own features** follow the same rule (`APP_FEATURES`, `VERIFIED_APP_FEATURES`,
`isAppFeatureOn`), listed in the answer's `app` rather than under a marketplace:

| Feature       | What the seller gets                                                 | Gated where                                                                                               |
| ------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `thrift_scan` | Add Item's Scan mode at the store ([thrift-scan.md](thrift-scan.md)) | `createSourcingRun`, `endSourcingRun`, `createScan`, and `keepScan` answer `404`; the app hides Scan mode |

Revise is on the list because it has not run live on any marketplace. Hiding it leaves the
seller's own edits alone: the Listora item and draft listings still edit, and nothing changes on
a marketplace until the seller publishes. The item screen's Edit listing (title and description)
shows only when the server offers `revise`, so it shows only in the owner's Test mode until
revise passes live ([test-mode.md](test-mode.md)).

The other listing actions (publish, price, end, relist) are not on this list. They passed live
(below), show as done only after a read-back, and a failure shows with Retry
([operations.md](operations.md)).

## How the gate works

- **One list, on the server.** `VERIFIED_FEATURES` records, for each marketplace, the features
  that passed live, each with the date and what the run proved. Every gate asks
  `isFeatureOn(marketplace, feature, gate)` with the account's gate (`loadFeatureGate`): the
  verified features for every seller, and every built one for an account in Test mode (the
  owner's, or one granted it)
  ([test-mode.md](test-mode.md)), which is how a hidden feature gets its live run. The app gets the same list from `GET /v1/marketplace-features`, so changing what
  shows takes only a server deploy, with no new app build.
- **Nothing hidden is queued.** Each hidden read stops before it is queued: Sync, Tasks' offer
  read, a forwarded sale email's check, linking, and the cloud dispatcher. Work queued before a
  feature was hidden is also dropped. The phone's claim deletes it without running it, a cloud
  sale check job does nothing, and no failure is recorded.
- **Answers.** An answer that has not been sent is refused before anything goes to the
  marketplace. An answer that may already have reached the marketplace is still read back, so
  its result is never left unknown.
- **No raw errors for sellers.** When a background read of a verified feature fails, the reason
  goes to the owner's alerts and the read-health admin view ([read-health.md](read-health.md)),
  not to the seller. The offer checks the app reads carry no error message, and Tasks has no
  "Offers not read" banner. Sync still says "Couldn't check sales. Sync again to try again.",
  because the seller can act on that.
- **A hidden overdue check sends nothing.** A hidden sale check is never marked overdue, so the
  seller never gets "Open Listora to keep eBay in sync".
- **A marketplace with no verified read** is left out of a sync and its status. A verified
  read's status uses only its own records.

### The app

`MarketplaceFeatures` (Core) loads the list each time the app comes to the foreground. Until
the list loads, and whenever it can't be read, nothing gated shows. The server already filters
offers, offer checks, imports, and sync, so the app's own checks cover what only it decides:
Settings > Listing refresh, the item screen's Refresh this item, and the offer screen's answers
(the server's `actions`). An app installed before this change keeps working: the server stops
handing it hidden work and data, but that app still shows its Listing refresh settings until it
updates. **The phone needs a new app build** for the refresh screens and the removed Tasks
banner.

## Local development and tests

`MARKETPLACE_FEATURES` (`.env.example`) chooses which features the API, the worker, and the
browser runner run:

- `verified` is the default and what every deployment runs.
- `all` turns on every feature that is built, for the local stacks and tests on the fakes. The
  e2e stack sets it.
- `all` is refused beside Cognito sign-in (`AUTH_DRIVER=cognito`, or the worker's
  `COGNITO_USER_POOL_ID`), so real sellers only ever see what passed live.

The tests run like this:

- Vitest runs every test file with `all` (`packages/marketplaces/src/vitest-setup.ts`). That
  way, each feature's own tests test it whether or not it has passed live.
- The gate's own tests switch to `verified` and back:
  - `marketplace-features.int.test.ts` (API): the list, a sync without eBay and without
    Poshmark's and Vinted's offers, no hidden offer reads, a failed read with no error, offers
    without answers and a refused answer, and imports only from Depop, Poshmark, Mercari, and
    Vinted.
  - `phone/work.int.test.ts`: hidden work dropped unrun, and a hidden answer never sent.
  - `sale-checks.int.test.ts`: no check, overdue mark, or push for eBay.
  - `apps/worker/src/vinted-seller.int.test.ts`: what a seller gets of Vinted, as processes on
    the verified features: its reads run, Vinted gets no request that could change it, a price
    change and a delist there are her tasks, and a sale found there ends the Depop listing by
    itself only where the two joined by her code; where they joined by their looks, a task asks.
  - `marketplace-features.int.test.ts` also: no revise offered or queued on a live listing,
    while a draft still edits.
  - `features.test.ts`: the list's evidence, what each feature requires, the key, and
    Poshmark's and Vinted's three reads with nothing that writes there by itself.
  - `cadence.test.ts`: refresh unavailable.
  - `price-drops.int.test.ts` (API) and `scheduler.int.test.ts` (price drops): Depop's drops
    shown and run for every seller, a hidden marketplace's listing neither planned nor dropped
    except in Test mode.
  - `MarketplaceFeaturesTests` (iOS).

## The verified list and its evidence

Only live runs on real accounts count here. A run on a fake site or a recorded page doesn't. A
write ran only on the owner's own accounts. A seller's live Depop shop was only ever read. Two
rows on Poshmark and three on Vinted are on without that run, by the owner's decision, and say
so.

| Marketplace | Feature                         | Verdict                                                                                                                                                                                                                                                                                                                                                                             |
| ----------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Depop       | `sales_history`                 | **Verified** 2026-10-28: the new sale check read every sale on a real shop's receipts, refund left out, totals matching to the cent                                                                                                                                                                                                                                                 |
| Depop       | `sale_checks`                   | **Verified** 2026-10-28: a check on the iPhone found a new sale on a real shop (found by the check itself, not by reading the history)                                                                                                                                                                                                                                              |
| Depop       | `offers`                        | **Verified** 2026-10-28: an offer read on the iPhone succeeded on a real shop, and its one waiting buyer offer became a task                                                                                                                                                                                                                                                        |
| Depop       | `listing_import`                | **Verified** 2026-10-28: an import read and imported all 118 listings of a real shop, with none failed (the import detail fix after it is not re-run)                                                                                                                                                                                                                               |
| Depop       | `offer_answers`                 | Hidden: tested only on the fakes; no answer has run on a real shop                                                                                                                                                                                                                                                                                                                  |
| Depop       | `listing_refresh`               | **Verified** 2026-10-31: on the owner's test shop, a refresh relisted a test listing: a fresh copy posted and read on sale with the same content, refreshed after the send, then the old listing deleted and read back as gone ([listing-refresh.md](listing-refresh.md#live-verification)). An unchanged save, tried first, moved the change time but Depop doesn't show it as new |
| Depop       | `price_drops`                   | **Verified** 2026-10-31: on the owner's test shop a rule's drop showed a day ahead, then the schedule ran it to the rule's floor ($250 to $200), confirmed by read-back, and queued nothing more past the floor or the daily cap                                                                                                                                                    |
| Mercari     | `sales_history`                 | **Verified** 2026-10-27: the owner's one real sale read correctly, with its listing                                                                                                                                                                                                                                                                                                 |
| Mercari     | `sale_checks`                   | **Verified** 2026-10-28: checks on the iPhone's mobile layout read the real sold page and succeed since that day's fix; no new sale has happened yet                                                                                                                                                                                                                                |
| Mercari     | `listing_import`                | **Verified** 2026-10-27: an import read all 11 of the owner's listings for sale                                                                                                                                                                                                                                                                                                     |
| Mercari     | `offers`, answers               | Hidden: not built; Mercari's website shows no offers page ([offers.md](offers.md))                                                                                                                                                                                                                                                                                                  |
| Mercari     | `listing_refresh`               | Hidden: no live refresh yet                                                                                                                                                                                                                                                                                                                                                         |
| Mercari     | `price_drops`                   | Hidden: no live run yet                                                                                                                                                                                                                                                                                                                                                             |
| Mercari     | `market_comps`                  | Hidden: the logged-out reader is tested on stand-in pages (Mercari showed the recorder a bot check); its live test is the owner's, at a store ([thrift-scan.md](thrift-scan.md))                                                                                                                                                                                                    |
| Every one   | `revise`                        | Hidden: no revise has run live on any marketplace (see below)                                                                                                                                                                                                                                                                                                                       |
| Depop       | `market_comps`                  | Hidden: the logged-out reader is tested on a recorded public search; its live test is the owner's, at a store ([thrift-scan.md](thrift-scan.md))                                                                                                                                                                                                                                    |
| Poshmark    | `offers`                        | Hidden: the live read failed (`element_missing`, 2026-10-28) on an account with no offers                                                                                                                                                                                                                                                                                           |
| Poshmark    | `sales_history`                 | **Verified** 2026-12-16: a read-only history read on the seller's device read a real closet's sold listings: 14 sold orders on one page, each with its listing, sale day, and price, and no error. The closet shows no order number, payout, or fees, so there are no totals to match as on Depop                                                                                   |
| Poshmark    | `sale_checks`                   | **On by the owner's decision** (2026-12-15), still to prove: the check's own script read a real closet's sold page (the history read above, 2026-12-16), but no check has found a new Poshmark sale live yet ([Poshmark's reads](#poshmarks-reads-on-by-the-owners-decision))                                                                                                       |
| Poshmark    | `listing_import`                | **On by the owner's decision** (2026-12-15), still to prove: the only live run (2026-10-27) read the owner's closet, which had no listings for sale, to its end, and a closet record's shape on a public page; no closet with listings has been imported live yet ([Poshmark's reads](#poshmarks-reads-on-by-the-owners-decision))                                                  |
| Poshmark    | answers, refresh, `price_drops` | Hidden: no live run                                                                                                                                                                                                                                                                                                                                                                 |
| Poshmark    | `market_comps`                  | Hidden: the logged-out reader is tested on a recorded public search (2026-11-02); its live test is the owner's, at a store ([thrift-scan.md](thrift-scan.md))                                                                                                                                                                                                                       |
| eBay        | every feature                   | Hidden: no eBay connection has run live                                                                                                                                                                                                                                                                                                                                             |
| eBay        | `market_comps`                  | Hidden: the logged-out reader is tested on stand-in pages (eBay showed the recorder a bot check); its live test is the owner's, at a store ([thrift-scan.md](thrift-scan.md))                                                                                                                                                                                                       |
| Vinted      | `listing_import`                | **On by the owner's decision**, still to prove: the only live run (2026-11-05, read-only, the owner's test account, a Mac's browser) read the member and an empty wardrobe in the shape the import reads; no wardrobe with listings has been imported live, and none from a device ([Vinted's reads](#vinteds-reads-on-by-the-owners-decision))                                     |
| Vinted      | `sales_history`, `sale_checks`  | **On by the owner's decision**, still to prove: the sold-orders read was asked on the test account (2026-11-05) and answered that the member must verify their account first, which the read stops at; no sold order has been read live, and no check has found a Vinted sale ([Vinted's reads](#vinteds-reads-on-by-the-owners-decision))                                          |
| Vinted      | `offers`, `offer_answers`       | Hidden: built (Vinted plan M7) on modeled pages: the offers read from the seller's conversations, and accept, decline, and counter (none below Vinted's 40% floor) on the offer's own conversation, read back; no live run. Its live test is the owner's, on the iPhone in Test mode, with offers from a second account on a toniojx test listing ([vinted.md](vinted.md))          |
| Vinted      | every other feature             | Hidden: built through M5 (and M8's label read) at most, no live run; its listing steps stay the seller's tasks and its labels are not read ([vinted.md](vinted.md))                                                                                                                                                                                                                 |
| Vinted      | `market_comps`                  | Hidden: the logged-out reader is tested on a recorded public search (2026-11-05, no bot check); its live test is the owner's, on the iPhone at a store ([thrift-scan.md](thrift-scan.md))                                                                                                                                                                                           |

Listing actions, as they ran live (only revise is gated, see above, and the automated listing
steps of a marketplace that joins automation in milestones, below):

| Marketplace | Publish, price, end, relist              | Revise (details) |
| ----------- | ---------------------------------------- | ---------------- |
| Depop       | Passed 2026-10-27, the owner's account   | Not run live     |
| Poshmark    | Passed 2026-10-27, the owner's account   | Not run live     |
| Mercari     | Passed 2026-10-27, the owner's account   | Not run live     |
| eBay        | Not run live                             | Not run live     |
| Vinted      | Built (M5), not run live: Test mode only | Assisted only    |

A seller's Vinted listing steps stay her tasks while Vinted's reads are on.

Mark a feature verified only after a live end-to-end run proves it. Make one change that adds
its entry to `VERIFIED_FEATURES`, with the date and what the run proved, and adds its row here.
A Test mode run's passed entry in the owner's log (`npm run admin -- feature-tests`,
[test-mode.md](test-mode.md)) is that evidence; the list still changes only in a reviewed PR.

## Poshmark's reads: on by the owner's decision

On 2026-12-15 the owner decided that Poshmark's reads go on from the server for every seller,
with nothing for a seller to switch on, and that they are tested once, on the seller's own
closet, after they are live. So `VERIFIED_FEATURES.poshmark` holds three entries, and two of
them carry `stillToProve`: what no live run has shown yet. That field is the only way a feature
is on ahead of its run; the list's test allows it on Poshmark and Vinted only, and each entry
loses it in the change that records its run.

| Feature          | What ran live                                                                             | Still to prove                             |
| ---------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| `sales_history`  | 2026-12-16: a read-only history read of a real closet: 14 sold orders, one page, no error | Nothing                                    |
| `sale_checks`    | 2026-12-16: the same script, on that read                                                 | A check that finds a new Poshmark sale     |
| `listing_import` | 2026-10-27: the read ran to its end on a closet with no listings for sale                 | An import of a closet with listings for it |

**What is on.** A sync reads a linked Poshmark closet's sold items and its listings for sale,
on the seller's own device and session: the first sale check is the sales history (up to 25
pages, 1,200 sold listings), each later one reads the newest sold pages, and an import brings
in the listings for sale ([imports.md](imports.md)). Import listings offers Poshmark, and the
price screen and the sourcing kit count Poshmark's sales.

**What stays off.** Everything that would change something on Poshmark by itself: listing
refresh (sharing to followers), offers and their answers, price drops, and Edit listing. They
stay hidden until each passes live, as before.

**What comes with finding a sale.** A sale starts its delists ([auto-delist.md](auto-delist.md)),
as on every marketplace: a sale a check finds on Poshmark ends the item's listings on the
seller's other shops, and a sale found elsewhere ends its Poshmark listing (Not For Sale). They
run on the seller's device while Listora is open there, and are skipped on a read-only
connection ([read-only.md](read-only.md)). The step itself, End, passed live on each shop on
2026-10-27 (the table above); a delist that a Poshmark sale check started has not run live
yet, which is part of what `sale_checks` has still to prove. A sale from the sales history
ends nothing by itself ([sales.md](sales.md#sales-history)).

**Known limits.**

- The sale price is the listing's price: the closet shows no order, so what the buyer paid
  (an accepted offer, a bundle) is not read, and the sale is recorded at what the sold listing
  shows.
- The sale day is the day the listing turned sold, and a sold listing is one order
  ([poshmark.md](poshmark.md)).
- Fees are the fee table's estimate. A client's statement with such a sale cannot be marked
  paid until the seller types the payout Poshmark showed
  ([consignment.md](consignment.md#estimated-fees)).
- The closet does not say whether a sale shipped.

**Switching it back off.** Remove the three entries from `VERIFIED_FEATURES.poshmark` (or
revert the change that added them) and deploy. From that deploy no Poshmark read is queued, a
read still waiting is dropped unrun, Poshmark leaves Sync and Import listings, and no seller is
told anything. What the reads already brought in stays: the items, their Poshmark listings, and
the sales. A single account that needs them back meanwhile gets them through Test mode
([test-mode.md](test-mode.md)), which also turns on what writes, so its Poshmark connection is
made read only first.

## Vinted's reads: on by the owner's decision

The owner asked for Vinted on 2026-12-16, the day Poshmark's reads went live for a seller's
real closet. Linking Vinted and Vinted's three reads go on from the server for every seller,
with nothing for a seller to switch on and no app update: the change that turns them on is
merged only on the owner's go. So `VERIFIED_FEATURES.vinted` holds three entries, every one
with `stillToProve`, and Vinted left `LINKING_NOT_VERIFIED`.

| Feature          | What ran live                                                                                   | Still to prove                                        |
| ---------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Linking          | 2026-11-05: the session check's reads on the owner's test account, from a Mac's browser         | A link from a seller's device                         |
| `listing_import` | 2026-11-05: the member and an empty wardrobe, in the shape the import reads                     | An import of a wardrobe with listings, from a device  |
| `sales_history`  | 2026-11-05: the sold-orders read, answered "Member verification required", which the read stops | A read of a sold order                                |
| `sale_checks`    | The same read                                                                                   | A check that reads, and one that finds, a Vinted sale |

No read of a Vinted account with listings or sales has run, and none from an iPad or iPhone:
Vinted's item and order records are still Listora's model ([vinted.md](vinted.md)). A record
that differs stops that read before anything is saved, and needs a fix on the server.

**What is on.** A seller links Vinted in Link accounts, on her device, where Vinted then runs
(never in the cloud). Linking starts her session check, her sales history (the newest twelve
sales in progress and twelve completed), and the import of her listings for sale; a sync and
the open app's timer read both again ([sync.md](sync.md)). Import listings offers Vinted, and
Today and the sync line name it like any shop. Every read waits at least 30 seconds before
each page read, and a check she did not complete stops Vinted until she links it again
([vinted.md](vinted.md#the-rules-of-a-sellers-reads)).

### A connection from before the switch

Vinted could be linked in Test mode before this. Landing the switch must not change what such a
seller has, and a first import brings in items and questions on a day nobody asked for them. So
nothing of a Vinted connection is read by itself until the seller asks for it: no import, no
sale check (the first one reads the sales history), no offers, no "Open Listora" push about
late checks, and no card on Today.

- **What counts as asking.** Linking Vinted, again or for the first time, and tapping to import
  its listings in Import your listings. Either sets `marketplace_connection.reads_asked_at`,
  and from then on it is read like any shop. Checking the connection again is not asking.
- **Where it holds.** `readsWaitForSeller` (`features.ts`), for the marketplaces in
  `READS_WAIT_FOR_SELLER` (Vinted): a sync, the open app's timer, every sale check and offer
  read, the overdue mark, and the device's claim, which drops a read queued before.
- **What the seller sees.** Vinted's sync status is `not_synced`, and Import your listings
  offers Vinted. An import that was under way when Vinted was hidden goes on from where it
  stopped, on that tap only.
- Every connection made before the column has none set, so an account that used Vinted in Test
  mode also taps once. Other marketplaces never look at it.

Tests: `sync.int.test.ts` (API: nothing however often the app syncs, then her tap),
`marketplace-sessions.int.test.ts` (a check again reads nothing, a new link does),
`open-app-reads.int.test.ts`, `sale-checks.int.test.ts` (no check, overdue mark, or push),
`phone/work.int.test.ts` (a queued read dropped unrun), and `summary.int.test.ts` (Today).

### What stays off, and what a sale does

**What stays off.** Everything that would change something on Vinted:

- its listing steps: posting, price changes, hiding, and unhiding stay the seller's tasks in
  the Vinted app (`LISTING_AUTOMATION_NOT_VERIFIED`), a delist after a sale elsewhere among
  them;
- offers and their answers, listing refresh, Edit listing, price drops, and the thrift scan's
  comparisons (not on the list);
- label reads for Pack check (`LABEL_READS_NOT_VERIFIED`).

**What comes with finding a sale.** A sale starts its delists ([auto-delist.md](auto-delist.md)),
under the rule of every shop ([shop-removal.md](shop-removal.md)):

- A **new** sale a check finds on Vinted ends the item's listing on another shop by itself,
  on her device while Listora is open there, where both show exactly the same SKU and no other
  item has it ([the same SKU](shop-removal.md#the-same-sku)), however they joined. Without a
  SKU on both, only where the two are certainly one garment: Listora posted them, the item was
  made from one, or they joined by Listora's SKU or her code. A different or shared SKU, and a
  pair joined by its looks or on her answer with no matching SKU, stays for sale and a task
  asks her whether to end it. A Vinted listing's SKU is the code on a line of its text.
- A sale from her **sales history** ends nothing: a task asks.
- Her **"It is that item"** to a question (a past Vinted sale, by its code or by its looks)
  records the sale on that item and ends nothing: a task asks.
- A sale on a **read-only** Vinted ends nothing and asks nothing ([read-only.md](read-only.md)).
- A sale found **elsewhere** cannot end the item's Vinted listing: it becomes an urgent task
  for her to hide it in Vinted, and stays in Today's Marketplace Issues until she did
  ([today.md](today.md)). A Vinted order has Pack and Already Shipped there like any shop's.

**Known limits.**

- The sales history is her newest sales only. A past sale with no code that looks like an
  item she has asks her and makes no second item; one whose listing shares neither a close
  title nor a close photo with her item of that garment is still a sold item of its own
  ([imports.md](imports.md#one-garment-one-item), case 5).
- A listing she marked as sold by hand on Vinted is not read, and one she hides, deletes, or
  marks as sold in Vinted stays "Listed" in Listora until she ends it there
  ([vinted.md](vinted.md#what-a-sellers-vinted-brings-in)).
- An imported Vinted item has no category until Vinted's taxonomy is mapped.
- Fees: Vinted charges sellers nothing, and its fee table is unverified until a real sale
  confirms it ([pricing.md](pricing.md)).

**Switching it back off.** Two lines: empty `VERIFIED_FEATURES.vinted` so it reads `vinted: {},`
and put `'vinted'` back in `LINKING_NOT_VERIFIED`, with the tests that changed with them. Not the
pull request's Revert button: it would also remove the migration
`20270101003500_connection_reads_asked`, and the next deploy stops on an applied migration whose
file is gone. Deploy. From
that deploy no Vinted read is queued, one still waiting is dropped unrun, Vinted leaves Sync,
Import listings, and Today's cards, and Link accounts no longer lists it for an account that
has not linked it. No seller is told anything. An account that linked it keeps its row, so it
can still relink or unlink, but nothing reads it. What the reads already brought in stays: the
items, their Vinted listings, and the sales; unlinking Vinted in the app removes them
([privacy.md](privacy.md)). A delist that a Vinted sale already started is not undone.

## Open items

- Whether the eBay listing actions that haven't run live should fall back to assisted mode
  until they pass.
- Pack check's label reads (live on Depop) and linking are not on the list yet. Linking a
  marketplace that joins automation in milestones can be held back instead
  (`LINKING_NOT_VERIFIED`, `isLinkingOn`): its Link accounts row then shows only in Test mode,
  or once the account linked it. None is held back today: Vinted's linking went on with its
  reads ([above](#vinteds-reads-on-by-the-owners-decision)). Putting linking on the list for
  every marketplace would hide eBay's linking, which never ran live either.
- The automated listing steps (publish, price, end, relist) of such a marketplace are held back
  the same way (`LISTING_AUTOMATION_NOT_VERIFIED`, `isListingAutomationOn`): on a seller's linked
  Vinted they stay the seller's assisted tasks, and run automated only for an account in Test
  mode. The executor reads the account's gate with the listing's connection
  (`ConnectionRef.listingAutomation`), and the automation adapter reports those kinds assisted
  without it, so the worker never hands such a step to the phone. Vinted leaves the list in the
  change that records its live run ([vinted.md](vinted.md)).
- Pack check's label read of such a marketplace is held back the same way
  (`LABEL_READS_NOT_VERIFIED`, `isLabelReadOn`): Vinted's labels are read only for an account in
  Test mode (the request and the phone's claim both check it), and a seller scans them as on a
  marketplace Listora doesn't read. Vinted leaves the list in the change that records its live
  read of a label ([vinted.md](vinted.md#shipping-labels-and-pack-check-m8)).
