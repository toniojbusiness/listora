# Sync

The seller sees Listora bring in their marketplaces: **Sync now** (and a pull to refresh on Today
and Sales) asks for read-only checks of every linked marketplace at once, an indicator says what
the phone is doing and what each check found, and Link accounts says when each marketplace last
synced. The app syncs once when it opens and whenever the seller asks. While it then stays open,
Listora reads its marketplaces' sales and listings again every 10 to 15 minutes without being
asked ([While the app stays open](#while-the-app-stays-open)), so a sale made meanwhile shows on
its own.

| Where                                                              | What                                                               |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `apps/api/src/sync/`                                               | `requestSync` and `getSyncStatus`: the checks asked for, the words |
| `packages/automation/src/sale-checks/schedule.ts`, `offers/`       | The sale check and offer read a sync asks for                      |
| `packages/automation/src/phone/open-app-reads.ts`, `dispatch.ts`   | The reads asked of a device whose app stays open, and their rule   |
| `packages/automation/src/adapter/run-budget.ts`                    | Who may use which part of a marketplace's runs                     |
| `SyncFeature` (iOS): `SyncModel`, `SyncIndicator`, `SyncNowButton` | The indicator, Sync now, the sync on opening the app               |
| `Core/Sync/MarketplaceSync.swift`                                  | What Today, Sales, and Link accounts use of the sync               |

## What a sync reads

`POST /v1/sync` (`requestSync`) asks, for every connection linked by signing in (an automation
connection that works), read-only:

- **Sales**: a sale check now (`sale_check_schedule.next_reason` `sync`), on the phone as
  `sale_check` phone work, or the browser runner's job in the cloud
  ([automation.md](automation.md)). A sale it finds starts its delists as any check's does, and
  a sale recorded before that the marketplace now says shipped is marked shipped: the check
  reads back to the oldest sale still waiting to ship ([sales.md](sales.md#sales-history)).
- **Offers**: a read of the buyers' offers (`requestOfferChecks`, [offers.md](offers.md)).

Each read happens only where it passed live ([verified-features.md](verified-features.md)):
Depop's sales, offers, and listings, and Mercari's and Poshmark's sales and listings
(Poshmark's by the owner's decision,
[verified-features.md](verified-features.md#poshmarks-reads-on-by-the-owners-decision)).
Poshmark's offers are not read.
A marketplace with no verified read is not part of a sync, and its status is not shown.

- **Listings**: an import ([imports.md](imports.md)), which brings in what was listed there
  since and gives each listing Listora has the price the marketplace shows now. The first one
  when none ran yet (a marketplace linked before linking imported its listings), then once the
  last one finished. It reads the listings Listora has from the marketplace's list pages only
  (#192), so every sync reads them; one under way is never started twice. A read that reached
  the end of the list is followed by a check of the listings Listora holds that it no longer
  showed: each one's own page is read, a few per sync, and recorded as sold, ended, or still
  active ([imports.md](imports.md#listings-that-left-the-shop)). One that reads sold with no
  sale asks for a second sale check in the same sync. On Poshmark, whose closet list shows only
  each listing's cover photo, the read is also followed by a read of a few listings' own pages
  for the photos their items lack, behind everything else that waits for the device and only
  where the runs leave room; a sync's status does not wait for it
  ([imports.md](imports.md#photos-the-list-does-not-show)).

A marketplace whose sale check started in the last 2 minutes (`SYNC_MIN_GAP_MS`) is not checked
again, and neither are offers read nor listings imported in that time, so repeated taps and pulls
read nothing twice.
Every read is a read: a read-only connection ([read-only.md](read-only.md)) is synced like any
other, and nothing a sync queues can change a marketplace.

**When a marketplace that runs on the device is read.** When the seller opens the app (one sync
per launch), taps Sync now, or pulls to refresh; when something asks for a check (a forwarded
sale email, an accepted offer, linking); and every 10 to 15 minutes while the app stays open
(below). Never while the app is closed: the device runs every step, and its schedule's due time
then marks its checks overdue, which asks the seller to open Listora
([activity.md](activity.md)). The dispatcher queues the due sale checks of cloud connections on
their own schedule, and offers are read only when the seller asks ([offers.md](offers.md)). eBay
through its API is not part of a sync: its order poll runs every 5 minutes on the server
([ebay-notifications.md](ebay-notifications.md)).

## While the app stays open

Until 2026-12-16 nothing read a marketplace that runs on the device unless the seller asked, so
an app left open (a seller packing orders with Listora beside them) showed no sale made
meanwhile, and its delists elsewhere did not start, until the next tap. The owner reversed that
choice. Now, every minute, the worker's dispatcher (`AutomationDispatcher`,
`phone/open-app-reads.ts`) asks each device whose app is open for the reads that are due on the
marketplaces that run on it:

- **a sale check**, 10 to 15 minutes after the marketplace's last sale check started;
- **a read of the listings** (an import), 10 to 15 minutes after its last import started, once
  that one finished.

They are the same read-only phone work a sync queues. Queued work wakes the open app's wait
(`waitForPhoneWork`, [phone-execution.md](phone-execution.md)), so the device runs it within a
second. The installed app needs no change: its indicator says "Checking Depop sales..." while
the device works, and Today and Sales read their data again when it ends. Offers are not part of
it.

The rules:

- **Only a device that waits.** The open app waits for work, one wait after another, each at
  most 20 seconds. Every wait notes its time on the device (`app_device.waiting_at`,
  `notePhoneWaiting`), and a device whose last wait is older than 45 seconds
  (`PHONE_WAITING_WINDOW_MS`) is not open: nothing is queued for it. A claim does not count,
  since the app also claims while it is closed (a background refresh, overnight on the charger).
- **Only reads that are live for the seller**: verified on the marketplace
  ([verified-features.md](verified-features.md)) or the account is in Test mode
  ([test-mode.md](test-mode.md)), exactly as for a sync. A connection that needs a relink, and
  one that runs in the cloud, are left alone.
- **Never twice at once.** A sale check that already waits for the device stays the one, and an
  import under way is never started again. A marketplace whose listings were never read has no
  read of them here: its first import is linking's or a sync's.
- **Read only.** Both are reads, so a read-only connection ([read-only.md](read-only.md)) is read
  like any other, and nothing here can change a marketplace.
- **The interval** is one value, `OPEN_APP_READ_INTERVAL_MS` (10 to 15 minutes). Long enough
  that a sale shows, and its delists start, within a quarter of an hour; no shorter because every
  sale check is a visit in the seller's own session, one of their 30 runs an hour, and a person
  watching their shop does not reload its sold page more often. Each wait is drawn anew between
  the two from the connection and the time of its last read (`openAppReadDelayMs`), so shops
  whose apps opened in the same minute drift apart instead of all being read in the same one.
- **A failed read** is recorded as any is: it counts toward the owner's alert
  ([read-health.md](read-health.md)), and the next one comes with the next interval.

### Inside the run limits, and behind the seller

Every read is a run counted against the seller's runs per hour and per day on that marketplace
(30 and 200 by default, [automation.md](automation.md)). The seller's own Sync now, listing
changes, and the delists after a sale need the same runs, and a read over the limit fails where
the seller sees it ("Couldn't check sales."). So these reads take only what is spare
(`openAppReadsThatFit`):

- **Half is never theirs.** They may fill the hour and the day only to half of the limit
  (`OPEN_APP_RUN_SHARE`: 15 an hour, 100 a day), counting every run of the connection, the
  seller's own included. At or above half, nothing is asked for.
- **The sale check first.** It is one run, and it is what shows a sale. Six an hour at most.
- **The listings only when the whole read fits.** A read of the listings is one run per page of
  the shop (24 listings a page on Depop, 48 on Poshmark), as its last read took. It is asked for
  only when all its pages fit in the half and still leave the hour's sale checks their room (and
  half of the day's share).

What that gives on the default limits, with the app open and nothing else running:

| Listings on Depop | Pages | Sale check         | Listings read                         |
| ----------------- | ----- | ------------------ | ------------------------------------- |
| up to 24          | 1     | every 10 to 15 min | with every sale check                 |
| up to 72          | 3     | every 10 to 15 min | about every 20 minutes                |
| up to 216         | 9     | every 10 to 15 min | about once an hour, 5 times a day     |
| more              | 10+   | every 10 to 15 min | when the app opens or the seller asks |

Where the listings are read too, the day's half is used after about 11 hours of an app open
without a break, and the reads rest until earlier runs are a day old; opening the app and Sync
now read as always.

**Sync now beside it.** A tap never finds the limit spent by these reads: half of each limit is
left, and every run the seller makes counts before the next read is asked for. A tap within 2
minutes of a sale check shows what that check found instead of reading the sold page again
(`SYNC_MIN_GAP_MS`), as a second tap always has.

### Room for the delist after a sale

When an item sells on one marketplace, its listing on every other one has to end at once: until
it does, the item can sell twice ([auto-delist.md](auto-delist.md)). On a marketplace that runs
on the device, that delist is a run like any other, counted against the same runs per hour and
per day. Until 2026-12-16 any run could take the last one of the hour, so in a full hour the
delist was answered `automation_paced` and waited for a run to age out, up to an hour, with the
item still for sale. An hour fills without the seller doing anything unusual: the app open (the
timer's sale checks, to their half) and two Sync nows that each read the listings again.

So the last part of each limit is closed to background work (`run-budget.ts`). Nothing is added:
the limits are what they were, and no hour or day holds more runs than before. Only who may use
the last runs changed.

| A run for                                                                                                                                           | may fill the hour and the day to       |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| the delist after a sale (an operation whose origin is `auto_delist`)                                                                                | the limit: 30 and 200                  |
| what the seller asked for: Sync now's sale check and offer read, post, end, price                                                                   | the limit: 30 and 200, as before       |
| what Listora does on its own: a sale check on the timer, the pages of a listing read, a read of the sold history, a scheduled refresh, a price drop | the limit less the reserve: 27 and 180 |

- **The reserve is a tenth** of each limit (`AFTER_SALE_RESERVE`), rounded up and never the
  whole limit: 3 of 30 an hour and 20 of 200 a day (2 of 15 and 10 of 100 on Vinted).
- **Why a tenth.** On the device a delist is one counted run when its read-back confirms it in
  the same visit, and two when the read-back comes later (or the step runs in the cloud). Three
  runs end three items that sold elsewhere within one full hour (a bundle), or end one and read
  it back twice more. One run would cover a single delist whose first read-back confirms, and
  nothing else.
- **What it costs.** Nothing that had room before loses it: the timer's reads stop at half of
  each limit (15), scheduled refreshes at half, price drops at a quarter, all under 27. Only a
  listing read can meet the reserve, in an hour that is otherwise full. Its next page then waits
  a minute and asks again, as it always did at the limit itself, and the read finishes once a
  run ages out. A shop of 193 listings is 9 pages a read; with the hour's six sale checks that
  is 15 of the 27.
- **Who a run is for** is read from what Listora recorded of its work (`runUseOf`): the
  operation's origin, or why the sale check under way runs (`sale_check_run.reason`: `scheduled`
  and `retry` are the timer's; `sync`, `email`, `offer`, and `linked` were asked for). A run of
  work it knows nothing of counts as the seller's, which is what every run was before. The same
  rule holds where a marketplace runs in the cloud (`RunnerSessions`).
- **A read that rides on a check stays out of the reserve too.** The one read of the listings
  a seller marked as sold by hand ([sales.md](sales.md#sold-outside-the-marketplace)) is part
  of a sale check's visit and takes no run of its own. It is Listora's own work, so a check
  that runs where background work has no room left (her Sync now's check in the reserved
  runs) reads her sales alone, and the read waits for a check with room (`backgroundRoom`).
- **First on the device.** The delist is handed to the device ahead of everything else that
  waits for it (`PHONE_AFTER_SALE_PRIORITY`): before the check of a session just linked, a sale
  check, a listing change, an offer read, and a page of a listing read. One run per marketplace
  at a time still holds, so it waits for a run that is under way there to end, which is one
  page or one change.

The seller's own runs may still use the last runs, as before. An hour that her own changes and
Sync nows fill to the limit (30 of her own, or 3 on top of 27 of background work) leaves the
delist the wait it had. Closing the reserve to her too is one line (`runCeiling`), and a
decision about her own taps ([Open items](#open-items)).

## What the seller sees

`GET /v1/sync` (`getSyncStatus`) gives each linked marketplace's sync in the seller's words,
without internal codes:

- `syncing` while a read waits or runs: "Checking sales...", "Checking offers...", "Reading your
  listings..." (also while the check of the listings the import no longer showed waits or runs);
- `synced`: what the last reads found: "52 sales found" (the first check, which reads the sales
  history), "2 new sales" or "No new sales", then ", 1 offer waiting" and what the newest read
  of the listings brought, each kind by its count: ", 3 new items, 2 matched to items you already
  have, 1 needs your answer" ([imports.md](imports.md#one-garment-one-item));
- `failed`: what the last sync could not read: "Couldn't check your sales. A new sale there
  isn't in Listora yet. Tap Try again." (or "offers"), a check the marketplace asked for
  ("Asked to check it's you. Keep Listora open and tap Try again to finish the check."), and
  what the seller can do when it is theirs to fix
  ([What a sync could not read](#what-a-sync-could-not-read));
- `not_synced`: "Not checked yet";
- `lastSyncedAt`: when a sale check or offer read last got through.

### What a sync could not read

Until 2026-12-16 a read that failed said "Couldn't check sales. Sync again to try again."
whatever stopped it, and a shop that had to be linked again was not in the answer at all: its
line was gone, and with it its "Last synced". Now the line names what the seller can fix
(`sellerFix`, `relinkWords`), and still nothing of a fault that is Listora's own:

| What stopped the read                                                                                  | The line (after "Depop: ")                                                                                           |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| The shop waits to be linked again (`reauth_required`, `revoked`) after its sign-in was ended           | "Listora is signed out, so your sales there aren't being checked. Link Depop again in Link accounts."                |
| The shop waits to be linked again for another reason (a check Listora must not pass, access removed)   | "It has to be linked again, so your sales there aren't being checked. Link Depop again in Link accounts."            |
| A check the marketplace wants the seller to complete, with the shop still linked (`stopped_for_check`) | "Couldn't check your sales. Depop asked to check it's you. Keep Listora open and tap Try again to finish the check." |
| No sign-in to read with on a shop still linked (`no_session`, `session_rejected`)                      | "Couldn't check your sales. Listora is signed out of Depop. Link Depop again in Link accounts."                      |
| A check Listora must not pass on a shop still linked (`captcha`, `bot_check`, `login_challenge`)       | "Couldn't check your sales. Depop asked to check it's you. Link Depop again in Link accounts."                       |
| Anything else: a page Listora could not read, a timeout, its browser, the marketplace's own error      | "Couldn't check your sales. A new sale there isn't in Listora yet. Tap Try again."                                   |

- **Which read.** The line says what was not read: "Couldn't check your sales", "Couldn't check
  your offers", or, for a read of the listings that stopped partway at something the seller can fix,
  "Couldn't read all your listings", each followed by the same words for what to do. A read of
  the listings that stopped at a fault of Listora's own says what it brought, as before; the
  import's own screen says the rest ([imports.md](imports.md)).
- **A shop that waits to be linked again** is in the answer of `GET /v1/sync` and of
  `POST /v1/sync` as `failed`, with when a read last got through, so Link accounts keeps its
  "Last synced 2 days ago". For a marketplace whose sales Listora does not check it says "its
  listings aren't being read". A sync still asks nothing of it: no sale check, no offer read,
  no import, and nothing waits for the device. The first read after the seller links it again
  makes the line the shop's own sync again.
- **Listora's own faults stay unnamed.** The code, the step, and the reader's words go to the
  owner ([read-health.md](read-health.md)); the seller's line says only that the read didn't
  get through, with Try again. A code added later is unnamed too, until someone decides the
  seller can fix it.
- **Only Listora's records.** The words come from what the reads already recorded
  (`sale_check_run.error_code`, `offer_check.last_error_code`, `listing_import.error_code`, the
  connection's status and `last_error_code`). Nothing more is read on a marketplace.
- **The installed app** shows it with no change: it puts the marketplace's name before the
  server's words and keeps a `failed` line, with Try again, until the next sync. Its Sync code
  at commit `a4e732bd` was given the answer for a signed-out shop and showed "Depop: Signed
  out, so its sales aren't being checked. Link Depop again." (the words of that day; they now
  read "Depop: Listora is signed out, so your sales there aren't being checked. Link Depop
  again in Link accounts.")
- **On Today**, a working shop whose sales were last checked more than a day ago has a card
  ([today.md](today.md#sales-not-checked-for-a-day)), and a shop to link again its `reconnect`
  card.

In the app (`SyncModel`):

- **The indicator** shows over the bottom of Today and Sales, one line per marketplace: what the
  phone is doing, from the run's purpose ("Checking Depop sales...", "Checking Depop offers...",
  "Reading your Depop listings...", "Checking your Depop listings...", "Updating your Depop
  listing..."; a purpose the app has no words for reads "Working on Depop...", as the check of
  listings that left the shop does in an app built before it), or "Syncing Mercari..."
  for reads that wait or run elsewhere. Once a marketplace's reads end (Listora no longer says
  `syncing` and the phone no longer runs them), it shows what they found ("Depop: 52 sales
  found") for 6 seconds, or a failure with **Try again**, which syncs again, until the next sync.
  A listing change shows while the phone runs it and leaves no result here: its own screen shows
  whether it was done, from the marketplace's read-back ([operations.md](operations.md)).
  Listora unreachable says so ("Listora couldn't be reached to sync...") with Try again.
- **Sync now** sits in Today's and Sales' headers and spins while a sync runs; a pull to refresh
  there syncs too. Both screens read their data again when a sync ends.
- **Opening the app** syncs once per launch (and again for the next person to sign in).
- While it follows a sync, the app asks Listora how the reads go every 2 seconds, for at most 3
  minutes; that reads Listora's records only, never a marketplace.
- **Link accounts** shows "Last synced 5 minutes ago" under each marketplace.

## Tests

- API (`apps/api/src/sync/sync.int.test.ts`): the checks a sync asks for, on the phone and in
  the cloud; nothing again within 2 minutes; a read-only account synced with nothing that could
  change it queued; listings imported on the first sync when none were, never twice at once, and
  again once the last import finished; the words of what a sync found and of a failure; what a
  sync could not read: each code the seller can fix in its words for sales, offers, and
  listings, every other code unnamed, and a shop signed out or to link again told with its last
  sync while a sync queues nothing for it; another account sees nothing.
- Offers only when asked (`packages/automation/src/phone/work.int.test.ts`).
- While the app stays open:
  - the rule (`packages/automation/src/phone/open-app-reads.test.ts`): each wait within 10 to 15
    minutes and spread across them; what fits in half of the hour and the day, the sale check
    first; a day of an open app for shops of 1 to 12 pages;
  - the reads asked for (`open-app-reads.int.test.ts`): due once the wait passed and not before;
    nothing for a device that does not wait (never waited, waited a minute ago, a claim only,
    another device), a marketplace in the cloud, one that needs a relink, or a read that is not
    live for the seller; nothing twice; a read-only shop read like any other; the reads stop at
    half of the hour and of the day;
  - end to end as the installed app (`apps/api/src/sync/open-app.int.test.ts`, the API's routes,
    the fake Depop site, the phone runtime in headless Chromium, the dispatcher on the test's
    clock, the worker's jobs): a sale made on Depop and a listing added there while the app
    waits are in Listora within one interval with no tap; a re-read of listings Listora has
    settles each as already listed, makes no second item, and leaves every item's row (its
    client, code, words, price) exactly as the seller set it; nothing for an app that was closed;
    with 12 runs an hour, the reads stop at 6 and the seller's Sync now still reads everything.
- Room for the delist after a sale:
  - the rule (`packages/automation/src/adapter/run-budget.test.ts`): a tenth of every limit,
    rounded up, never the whole of it; the limit itself unchanged for the delist and for the
    seller; the timer's half always under the background ceiling;
  - on real Postgres (`run-budget.int.test.ts`): each use at 26, 27, and 30 runs an hour and at
    180 and 200 a day; a call that continues a session not counted; which use each run is, by
    operation origin and by why the sale check runs;
  - on the device (`packages/automation/src/phone/after-sale-room.int.test.ts`, the fake Depop
    site, the phone runtime): in a full hour the timer's sale check and a page of a listing read
    are held back while her Sync now's sale check and the delist run, the delist with the last
    run; at the limit itself a second delist and her own change wait; the delist is handed over
    before a session check, a sale check, a publish, an offer read, and a listing page; the
    read of the listings she marked as sold is not carried by a check in the reserved runs, and
    rides the next check with room as part of its one run;
  - in the cloud runner (`runner-sessions.int.test.ts`): the same reserve;
  - end to end on the local stack (`packages/e2e/src/after-sale-room.int.test.ts`: the real API
    and worker processes, the fake eBay, the fake Depop site, the phone runtime as the installed
    app): the app opens, the timer reads the sales to its half, and two Sync nows read the
    listings again, until the hour is used up to the reserve; the item then sells on eBay, and
    its Depop listing is ended at once with a run of that same hour, ahead of the listing page
    that waited; the hour holds no more runs than its limit; the rest of the listing read
    finishes once the hour turns; and every item, client, code and listing she set up is as she
    left it. Before the change the same hour was full at 16 of 16, the delist was
    `automation_paced`, and Depop went on selling the item until the hour turned.
- App (`SyncFeatureTests`): the indicator's lines while the phone works and after, a result that
  goes and a failure that stays with Try again, Listora unreachable, one sync on opening, none
  signed out, how long it follows; `LastSyncedTests` for Link accounts; the run's purpose in the
  phone's progress (`PhoneRunnerProgressTests`).

## Data

Migration `20261028134627_sale_check_sync`: `sale_check_schedule.next_reason` and
`sale_check_run.reason` gain `sync`.

Migration `20261216001000_app_device_waiting`: `app_device.waiting_at`, when the open app last
waited for work on the device. A sale check asked for while the app stays open runs with the
schedule's own reason (`scheduled`, or `retry` after a failed one), never `sync`.

## Open items

- The indicator shows on Today and Sales; the item screen keeps its own progress card.
- A read of the listings costs one run per page, so a shop above about 216 Depop listings has
  its listings read only when the app opens or the seller asks, not while the app stays open.
  Counting an import's pages as one visit, or a higher limit, would change that; both are
  decisions about how hard Listora reads a marketplace.
- The seller's own runs may use the runs kept for the delist after a sale
  ([Room for the delist after a sale](#room-for-the-delist-after-a-sale)). A bulk of her own
  changes (cross-listing a shop is one publish per item, 30 an hour) can fill a marketplace's
  hour by itself, and a sale in that hour then waits for a run to age out, as before. Keeping
  the reserve from her too would cap her own changes at 27 an hour.
- While a marketplace's hour is at or over half used, by anyone, the timer asks for no sale
  check there, so a sale on it is found only by her next Sync now or once runs age out.
- An eBay sale (the order poll, a notification) is recorded in the worker's shared task pool,
  behind an import's jobs; a sale a check found has a pool of its own
  ([performance.md](performance.md#worker)).
- Nothing is read while the app is closed. Forwarded sale emails and notifications are how
  Listora reaches the seller then ([email-sales.md](email-sales.md), [push.md](push.md)).
- eBay through its API has no "Last synced" yet: its order poll keeps no record per connection.
  So it has no "sales last checked" card on Today either.
- A `failed` line always has Try again in the app, also where only linking the shop again
  helps; the words say so. A button that opens Marketplaces there needs the next app build.
