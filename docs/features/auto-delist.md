# Auto-delist

Plan task T-20. When an item sells on one marketplace, Listora delists it everywhere else and
shows the seller, per marketplace, exactly what is true: delisted (confirmed by the
marketplace), still delisting, failed with Retry, waiting for the seller, or done (the seller
confirmed). It never shows a delist as done that a read-back did not confirm or the seller did
not confirm ([operations.md](operations.md)). Code: `packages/auto-delist` (the orchestrator),
`recordSale` in `packages/sales` (the entry point), `packages/push`
([push.md](push.md)), the worker's `auto-delist.ts` and `push.ts` features, and
`apps/api/src/sales` (the sales feed).

## Sale intake: one entry point

Every sale source ends in `recordSale` (`@listora/sales`): eBay's `ORDER_CONFIRMATION` webhook
and the 5-minute order poll ([ebay-notifications.md](ebay-notifications.md)), automation sale
checks ([automation.md](automation.md)), forwarded sale emails
([email-sales.md](email-sales.md)), Depop webhooks as they arrive, and the manual "Mark as sold"
([sales.md](sales.md)). A sale is one marketplace order, recorded once per account, marketplace, and
order id, whichever source reports it first. A sale email and a sale check cannot meet on the
order id (the email shows the marketplace's order number, the check reads the listing), so a
sale of an item that already has a standing sale on the same marketplace is that same order
when either report came from an email: a duplicate, not a double sale. Each order line is matched to the item by the
marketplace's listing id, else the seller SKU; a manual or parsed line can name the item (and
its listing) directly. A bundle records one `sale_item` per item, and each item gets its own
delist run.

## The fan-out

`recordSale` calls `startAutoDelist` (`fan-out.ts`) **in the transaction that records the
sale**, so a recorded sale always has its delists and a rolled-back one never starts any. For
each sold item:

1. **Item lock.** The items are locked in id order (`for no key update`), so two sales of one
   item arriving at once are handled one after the other. The lock does not conflict with the
   key-share lock that inserting each sale's `sale_item` row takes on the item, so the two
   never deadlock.
2. **Double sale?** If the item already sold in an order that still stands (not canceled or
   returned), the sale opens a double-sale incident instead (below).
3. **Run.** The item gets a `delist_run` and the status `sold_pending_delist` (an archived item
   is unarchived: its status follows its sales).
4. **Moot work is canceled** on each of the item's listings (`cancelMootOperations` in
   `@listora/operations`): edits (revise, price) waiting to run or retry, and publishes that
   never reached the marketplace, so a sold item is never published again. Running and
   verifying operations, and publishes that may have reached the marketplace, are kept: their
   read-backs may find a live listing. Work that waits for the user is kept too; the delist
   supersedes it when it runs ([operations.md](operations.md)).
5. **Delists.** Every listing on another marketplace that may be live gets a delist operation
   with `origin = 'auto_delist'`, the run's id, and urgent priority. The kind follows the
   listing's capabilities: `mark_sold` where the marketplace's API marks a sale made elsewhere
   (Depop: `mark-as-sold`), otherwise `end`. The engine runs it in the listing's mode: an API
   listing is ended and read back; an assisted one becomes an urgent `delist_manually` task
   with a link to the listing; an automation listing is delisted by the runner, or by the
   seller's iPhone when its marketplace runs there ([phone-execution.md](phone-execution.md)). A listing that cannot be live needs no delist: one that is ended or sold (without a
   pending listing id a relist may have left), or a draft that was never sent anywhere, in
   both cases with nothing in flight. The listing that sold is never touched, and neither is one
   on a read-only connection: it gets no delist, no task, and no word in the push
   ([read-only.md](read-only.md)). **A delist is automatic only where the listing that sold
   and the one to end are certainly one garment** (Listora posted them, their item was made
   from them, or they joined by Listora's SKU or her code, and their SKUs do not differ; or both
   show exactly the same SKU, which no other item has), and never after a sale from her sales history. Any other listing gets a
   task that asks her whether to end it instead, and only her tap ends it
   ([shop-removal.md](shop-removal.md#certainly-one-garment)).
6. **Push.** One time-sensitive notification: "Levi's trucker jacket sold on eBay. Listora is
   delisting it on Depop. Delist it on Mercari and Poshmark now." Delists that run on the phone
   add "Tap to open Listora, so it can end the listing on Depop.": tapping opens the app, which runs them, and
   the notification also asks iOS to wake the app at once, which iOS may not do. A delist is
   claimed only once the phone's read-back confirms it. A run with nothing to delist is
   completed at once, the item is `sold`, and nothing is pushed.

Each step is idempotent (the run is unique per sale and item, and each delist's idempotency
key is `auto_delist:<run>:<listing>`), so recording a sale again changes nothing. The audit
log records `item.sold` (with the delists), `item.delisted`, and `item.double_sale`.

## The seller's rules for automatic removal

What she asked for on 2026-12-31, line by line, and where each holds. "SKU" is her word for the
code on a listing ([shop-removal.md](shop-removal.md#the-same-sku) says what counts as one).

| Her rule                                                                 | Holds                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sale on one shop ends the item's listings on all others without asking | Yes, in the transaction that records the sale ([the fan-out](#the-fan-out)). Where a shop has no working link (assisted), Listora cannot act there, so it is her task                                                                                                            |
| An exact, non-empty SKU match is enough                                  | Yes, however the two listings joined their item (`garmentEvidence`). Until 2026-12-31 a pair joined on her "same item" answer asked her even with the same code                                                                                                                  |
| Only an exact, non-empty SKU match                                       | With one exception: where one or both listings show no SKU, two listings that are certainly their item's by how they came to be on it (Listora posted them, the item was made from one, or they joined by code) are still ended by themselves, since Listora itself made the tie |
| The matching listings belong to the same inventory item                  | Yes: only listings of the item that sold are looked at, and the guard checks it again                                                                                                                                                                                            |
| Never on title, photos, brand, size, or description alone                | Yes: a pair that joined by its looks, or on her answer, with no matching SKU asks her                                                                                                                                                                                            |
| A SKU that is missing, on two different items, or different asks her     | Yes, and the task says which of the three it is. A different SKU, or one on two items, asks even about listings Listora posted, unless the two are the item's own client code and system code. For a missing one, see the third row                                              |
| Temporary failures retry by themselves                                   | Yes: seven attempts over about nine hours, at once for an unknown result, and a wait for the app for 24 hours ([operations.md](operations.md))                                                                                                                                   |
| An alert only when it could not be done                                  | Yes: Today has a card only once a delist needs her, or is still under way after 10 minutes ([today.md](today.md)), and so do the reminders ([SLA](#sla-re-alerts))                                                                                                               |
| Done only when the shop confirms it                                      | Yes: `delisted` needs a read-back; one she ended herself says so (`user_confirmed`)                                                                                                                                                                                              |
| A history of automatic removals                                          | Yes: [below](#the-history-of-removals)                                                                                                                                                                                                                                           |
| Removals that worked are no task on Today                                | Yes: none while Listora ends them, none after                                                                                                                                                                                                                                    |

No listing, join, item, or open question changed when the rule came: it applies from the next
recorded sale on (`shop-removal.int.test.ts`, "changes nothing she has when it lands").

## The history of removals

`listRemovalActivity` (`GET /v1/activity/removals`, `loadRemovals` in `@listora/activity`) lists
every listing Listora ended, or tried to end, by itself after a sale, newest first (Sales > Ended
after a sale, in the app and on the website), as activity entries: "Ended on Depop", with "Denim jacket sold on eBay. It has the same code as what sold:
JR044." and when the shop confirmed it. A listing ended for how the two joined says "It is a
listing of the item that sold." One that failed or waits for her is there too and says so. The
item's own Activity, which the installed app shows, gives the same reason on the step that
queued the end. The reason is what the guard found when it let the end through: it is kept on the
item's `item.sold` line (`delists[].sku`) for as long as the item is, and on the operation's first
step (`garment`). A listing ended before 2026-12-31 has no reason.

## The delist run's truth

`loadDelistRuns` (`results.ts`) computes every run from its operations and their tasks each
time it is read; the API and the SLA job both use it. Per listing:

| State               | When                                          | Label                                                              |
| ------------------- | --------------------------------------------- | ------------------------------------------------------------------ |
| `delisted`          | The operation succeeded by a read-back        | `Ended (confirmed by eBay)`, `Marked sold (confirmed by Depop)`    |
| `user_confirmed`    | The seller confirmed an assisted delist       | `Done (you confirmed)`                                             |
| `pending`           | Queued, running, or waiting to retry          | `Ending the listing...`                                            |
| `verifying`         | Its outcome is unknown and is being read back | `Checking...`                                                      |
| `needs_user_action` | The seller has to delist it                   | `Your turn: end the listing on Poshmark`                           |
| `failed`            | It failed; the reason and Retry are shown     | `Couldn't end the listing. Tap Retry.` (Retry is `retryOperation`) |
| `canceled`          | Listora stopped delisting it                  | `Listing not ended`, with "check the listing there"                |

Only `delisted` and `user_confirmed` count as done. The run is `completed` when every listing
is done (or there was nothing to delist), `attention_needed` (`needs_attention` in the API)
when one failed, waits for the seller, or was canceled, and otherwise `in_progress`. Its label
names the most urgent part: `Couldn't end the listing on Depop. Tap Retry on the item.`,
`Your turn: end the listing on Poshmark and Mercari`, `Ending the listing on Depop...`, or `Ended on all your other shops`.

## Speed

The target: every other listing of the item delisted and confirmed **under a minute** after
Listora sees the sale (the delist run starts in the transaction that records it). How it gets
there:

- **Recorded at once.** The target's clock starts when the sale is recorded, so the time before
  that is time the item can sell a second time. A sale a check found is recorded in a pool of
  its own on the worker, never behind an import's photos or its settling, and ahead of the
  orders of the sales history ([performance.md](performance.md#worker)).
- **Delists first, side by side.** Each delist is urgent: on the worker's own pool, ahead of
  everything else that waits for the seller's device (`PHONE_AFTER_SALE_PRIORITY`), and each
  marketplace in a lane of its own on the phone, so Depop, Mercari, and Poshmark delist at once
  while eBay ends through its API.
- **Room in a full hour.** The last tenth of a marketplace's runs per hour and per day is kept
  from background reads (the timer's sale checks, a read of the listings), so a delist does not
  wait for a run to age out behind them ([sync.md](sync.md#room-for-the-delist-after-a-sale)).
  It grows with the limit: 6 of the 60 runs an hour on Depop and Poshmark.
- **No backoff to wait out.** A delist behind an older change on its listing (one still being
  read back, say) runs that change's read-back at once and looks again every 30 seconds, never
  waiting out a backoff of minutes ([operations.md](operations.md)).
- **The open app starts at once.** The app waits for its next work, and the server answers that
  wait the moment the engine hands a delist to the phone, so the delist starts within a second
  with no push ([phone-execution.md](phone-execution.md#when-the-phone-runs)). A closed app gets
  the time-sensitive push and runs the delists when the seller taps it.
- **Fewer page loads.** Mercari's and Poshmark's End act on the edit page alone, and Poshmark's
  doesn't read the listing again before the read-back does ([mercari.md](mercari.md),
  [poshmark.md](poshmark.md)).

**Measured** three ways: the trust metric `DelistEverywhereLatency` (from the recorded sale to
the last delist confirmed, one sample per sale, [observability.md](observability.md)), the SLA
job's log line `delist run completed` (`delistedInMs`, and each listing's `doneInMs`), and in the
app: the sale screen's "Other shops" card and the item's Sold section count up from the
sale ("Sold 23 s ago · 1 of 3 other listings ended"), then say how long it took ("Ended on all
your other shops in 41 s"), and the sale screen shows each delist the iPhone works on, step by step ("Deactivating",
"Step 2 of 2", about how long it has left).

## SLA re-alerts

The worker's `auto_delist_sla` job runs every minute (`sla.ts`). For every run that is not
completed, oldest first and with `skip locked`:

- its stored status follows its results; a completed run records `completed_at`, and its item
  becomes `sold` once no other run of the item is still open;
- **10 minutes** after the sale (the run's start), anything not delisted or confirmed (pending,
  checking, failed, or waiting for the seller) re-alerts the seller once: "It sold on eBay 10
  minutes ago. Delist it on Mercari now.", or for a delist still waiting on the phone, "Open
  Listora on your iPhone to delist it on Depop.";
- **30 minutes** after it, the alert escalates once ("Double-sale risk: ...") and the run's
  `escalated` flag turns on: the app shows a banner on the home screen until the run completes.

Each alert is queued in the transaction that records it (`realerted_at`, `escalated_at`).
Canceled delists and runs of a canceled or returned sale raise no alerts.

## Double sales

An item that sold again opens an incident on the later sale (`double-sale.ts`): an urgent
`resolve_double_sale` user task with the later sale's marketplace, the earlier sale, and that
marketplace's steps to cancel an order (`orderCancelGuide` in `@listora/marketplaces`), plus a
push ("It sold on Depop after it sold on eBay. Cancel one of the orders; Listora has the
steps."). The later sale starts no delist of its own: the earlier sale's run already delists
everything else. Listora never cancels an order itself. The cancel steps follow the
marketplaces' help as Listora understands it and still have to be checked in each app (like the
assisted deep links, plan red flag RF15).

## In the API

- `listSales` is the sales feed, newest first, filtered by `itemId`, sale `status`, and
  `delistStatus` (the stored run status, at most a minute behind; for example `in_progress` and
  `needs_attention` for the home banner). `getSale` is one sale. Each `Sale` has its
  `delistRuns` (one per item it started a run for) and `doubleSales`, and `isDoubleSale`.
- `getItem` adds the item's `saleSummary` (sale, time, and price), the `delistRun` of its latest
  sale (the "Sold" banner and the delist results screen), and its newest open `doubleSale`.
- `createSale` (manual "Mark as sold") and the sale lifecycle are in [sales.md](sales.md); the
  tasks API that lets the seller confirm an assisted delist (`completeTask`) is T-21. Both end in
  the functions above. A canceled or returned sale stops its delists that reached no marketplace
  yet ([sales.md](sales.md#the-lifecycle)).

## Local development

Nothing needs a credential. With `EBAY_ENV=fake`, selling a listing on the fake eBay
(`fake.sell`) sends `ORDER_CONFIRMATION`, which the worker records and fans out; pushes are
logged by the fake push driver (`PUSH_DRIVER=fake`). The chaos test
(`packages/sales/src/delist-chaos.int.test.ts`) runs the whole path against the fake eBay, the
fake Depop, and the assisted adapters, and checks every snapshot of the run against the
marketplaces.

## Data

Migration `20261025050030_auto_delist` adds `user_task.sale_id` (the sale a task is about) and
the `resolve_double_sale` task kind, at most one per later sale and item, and indexes on the
runs that are not completed (the SLA job) and on each item's runs (the item page).
`delist_run`, `delist_run_listing`, and `user_task` are described in
[operations.md](operations.md#data).

## Open items

- iOS: the "Sold" banner and the delist results screen on the item detail land with the item
  screens (T-19), from `Item.delistRun`, `Item.doubleSale`, and `Sale.delistRuns`.
- Listing actions (T-19) must refuse to publish or relist a sold item, under the item lock.
- Items with a quantity above one: today every sale delists the item everywhere.
- A delist waits behind an older operation that is running or a publish that may have reached
  the marketplace (an older one being read back is read back at once); the SLA alerts cover the
  wait.
- A `mark_sold` chosen while a Depop connection used the API fails if the connection is
  assisted by the time it runs; the seller then delists by hand.
