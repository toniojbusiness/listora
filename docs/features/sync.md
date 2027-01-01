# Sync

The seller sees Listora bring in their marketplaces: **Sync now** (and a pull to refresh on Today
and Sales) asks for read-only checks of every linked marketplace at once, an indicator says what
the phone is doing and what each check found, and Link accounts says when each marketplace last
synced. The app syncs once when it opens and whenever the seller asks. While it then stays open,
Listora reads its marketplaces' sales and listings again every 10 to 15 minutes without being
asked ([While the app stays open](#while-the-app-stays-open)), so a sale made meanwhile shows on
its own.

| Where                                                                 | What                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `apps/api/src/sync/`                                                  | `requestSync` and `getSyncStatus`: the checks asked for, the words |
| `packages/automation/src/sale-checks/schedule.ts`, `offers/`          | The sale check and offer read a sync asks for                      |
| `packages/automation/src/phone/open-app-reads.ts`, `dispatch.ts`      | The reads asked of a device whose app stays open, and their rule   |
| `packages/automation/src/adapter/run-budget.ts`                       | Who may use which part of a marketplace's runs                     |
| `packages/automation/src/profiles.ts` (`READING_LIMITS`, `LIST_READ`) | The runs, the changes among them, and a list read as one visit     |
| `SyncFeature` (iOS): `SyncModel`, `SyncIndicator`, `SyncNowButton`    | The indicator, Sync now, the sync on opening the app               |
| `Core/Sync/MarketplaceSync.swift`                                     | What Today, Sales, and Link accounts use of the sync               |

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
Depop's sales, offers, and listings, and Mercari's, Poshmark's, and Vinted's sales and listings
(Poshmark's and Vinted's by the owner's decision,
[verified-features.md](verified-features.md#poshmarks-reads-on-by-the-owners-decision)).
Poshmark's and Vinted's offers are not read.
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
- **Not before the seller asked**, on a Vinted connection older than Vinted's reads
  ([verified-features.md](verified-features.md#a-connection-from-before-the-switch)): neither
  this nor a sync reads it.
- **Read only.** Both are reads, so a read-only connection ([read-only.md](read-only.md)) is read
  like any other, and nothing here can change a marketplace.
- **The interval** is one value, `OPEN_APP_READ_INTERVAL_MS` (10 to 15 minutes). Long enough
  that a sale shows, and its delists start, within a quarter of an hour; no shorter because every
  sale check is a visit in the seller's own session, one of their runs an hour, and a person
  watching their shop does not reload its sold page more often. Each wait is drawn anew between
  the two from the connection and the time of its last read (`openAppReadDelayMs`), so shops
  whose apps opened in the same minute drift apart instead of all being read in the same one.
- **A failed read** is recorded as any is: it counts toward the owner's alert
  ([read-health.md](read-health.md)), and the next one comes with the next interval.

### Inside the run limits, and behind the seller

Every read is a run counted against the seller's runs per hour and per day on that marketplace
(60 and 400 on Depop and Poshmark, 30 and 200 on Mercari, [automation.md](automation.md)). The
seller's own Sync now, listing changes, and the delists after a sale need the same runs, and a
read over the limit fails where the seller sees it ("Couldn't check sales."). So these reads
take only what is spare (`openAppReadsThatFit`):

- **Half is never theirs.** They may fill the hour and the day only to half of the limit
  (`OPEN_APP_RUN_SHARE`: 30 an hour and 200 a day on Depop and Poshmark), counting every run of
  the connection, the seller's own included. At or above half, nothing is asked for.
- **The sale check first.** It is one run, and it is what shows a sale. Six an hour at most.
- **The listings only when the read fits** and still leaves the hour's sale checks their room
  (and half of the day's share). On Depop and Poshmark a read of the listings is one run
  however many pages the shop has, and its pages have bounds of their own
  ([below](#a-read-of-the-listings-is-one-visit)). On Mercari it is one run per page (48
  listings a page), as its last read took.

What that gives on Depop, with the app open and nothing else running:

| Listings on Depop | Pages  | Sale check         | Listings read                                |
| ----------------- | ------ | ------------------ | -------------------------------------------- |
| up to 216         | 1 to 9 | every 10 to 15 min | with every sale check, about 50 times a day  |
| 1,000             | 42     | every 10 to 15 min | twice an hour, 23 times a day                |
| 1,500             | 63     | every 10 to 15 min | once an hour, 15 times a day                 |
| 2,400             | 100    | every 10 to 15 min | once an hour (a little over), 10 times a day |

A small shop's reads rest once the day's half is used (two runs a read, with the check of the
listings it no longer showed, and half of the day's share kept for sale checks), a large shop's
once the day's pages are; both until earlier runs are a day old. Opening the app and Sync now
read as always.

**Sync now beside it.** A tap never finds the limit spent by these reads: half of each limit is
left, and every run the seller makes counts before the next read is asked for. A tap within 2
minutes of a sale check shows what that check found instead of reading the sold page again
(`SYNC_MIN_GAP_MS`), as a second tap always has.

### A read of the listings is one visit

Until 2026-12-16 every page of a read of the listings was a run of its own: 9 runs for a shop
of 193 listings, so the read came about once an hour, and a shop above about 216 listings (10
pages) was read only when the seller asked. A shop of a thousand (42 pages) could not be read
whole inside an hour's 30 runs at all. The owner asked for the limit to be raised for a shop of
more than a thousand items. Two things changed, on Depop and Poshmark:

**A read is counted as what it is to the shop: one visit.** A seller who scrolls through their
own shop makes one visit to it, however far they scroll. So the read's first page is its run
(`laterListPage`, `phone/work.ts`): it takes its place in the seller's runs and waits out the
pause between sessions. Every page after it continues that visit: it is no run, and nothing
holds it back but its own pause.

- **A pause between pages** (`listReadFor`), drawn anew for each page, and never shorter than
  the pages were apart while each was a session: 5 to 20 seconds on Depop, as before (its pause
  between sessions), and 4 to 8 on Poshmark, up from 2 to 4. Slower than a person scrolling,
  whose shop loads a page every second or two. A Depop shop of 1,000 listings is read in about
  nine minutes, one of 1,500 in about fourteen. Before, the pages were as far apart, and the
  hour's runs held the read back after at most 27 of them.
- **The pause is spent in the queue, not on the device.** Each page is still its own piece of
  phone work, due once its pause passed (`recordImportPage`), and the device holds nothing
  meanwhile. So whatever else waits for it goes first, as it always did between two pages: the
  delist after a sale, a sale check, the seller's own change, an offer read. Her Sync now in
  the middle of a long read is not refused and does not wait for the read to end.
- **Never straight after another run.** A page that comes due while something else ran starts
  only once the shortest pause passed since that run ended (`listPageGapLeft`), and a session
  that follows a page keeps the pause between sessions from it (`sessionGapLeft`).
- **One read is at most 100 pages** (`MAX_IMPORT_PAGES`): 2,400 listings on Depop, 4,800 on
  Poshmark.
- **The pages have their own bounds for the reads Listora starts by itself**
  (`LIST_READ.pagesPerHour` and `pagesPerDay`: 90 an hour, 1,000 a day), since the runs no
  longer bound them. Every page loaded counts, whoever asked for its read; the timer's read is
  asked for only when all its pages (as the last read took) fit in what is left. So a shop of
  1,500 listings is paged through once an hour, not continuously, and 15 times a day. A shop
  with more pages than an hour's (above 2,160 listings) is read once the hour held none of its
  pages. Her own Sync now is never refused by them.
- **A check stops it where it stands.** A page that meets a CAPTCHA, a bot check, a code step,
  or a sign-in page is handed to the seller, as any call is
  ([phone-execution.md](phone-execution.md)). One she is not there to complete ends the read
  with its reason: the pages before it are kept, the next page is never asked for, and nothing
  is read around it. A sign-in she declines discards the session, and nothing more is read on
  that shop until she links it again.
- **Reads only.** A read-only shop ([read-only.md](read-only.md)) is read the same way, at its
  gentler pace, and nothing here writes to a shop.

**The runs were raised for reading** (`READING_LIMITS`): 60 an hour and 400 a day, from 30 and 200. The arithmetic, for a shop of 1,500 listings whose app stays open:

| An hour of the timer's reads, at most                                               | Runs |
| ----------------------------------------------------------------------------------- | ---- |
| Sale checks, one every 10 minutes                                                   | 6    |
| Reads of the listings (a small shop: 6; a large one is held to 1 or 2 by its pages) | 6    |
| Checks of the listings a read no longer showed, one after each read                 | 6    |
| **Together**                                                                        | 18   |

The timer may fill half of the hour, so the hour needs 36. 60 leaves the timer 30, the delist
after a sale 6, and the seller's own Sync nows (4 runs each: sales, offers, listings, and the
check after them) and changes the rest. A day of 16 hours with the app open is 16 x (6 sale
checks + 2 reads + 2 checks) = 160 runs of the timer's for that shop; half of 400 is 200, the
160 and 40 to spare.

**The changes to her shop keep the limit they had** (`changesPerHour`, `changesPerDay`: 30 and
200). A run that is a step of a change (`isChangeRun`: a listing posted, edited, repriced,
ended, or refreshed, with its read-backs, and an answer to an offer) also has to fit in the
changes of the hour and the day, counted among the change runs alone. So no hour or day holds
more changes to a shop than before: the added runs are reads. Listora's own scheduled changes
(refreshes, price drops) take their shares of the changes, not of the runs
([listing-refresh.md](listing-refresh.md), [price-drops.md](price-drops.md)), and keep the pace
they had.

**Mercari, eBay, and Vinted are as they were**: each page of a list is a run, 30 runs an hour
and 200 a day (15 and 100 on Vinted), and as many changes as runs. Both are one line per
marketplace in `profiles.ts` (`limits`, `listRead`).

**The installed app needs no change.** The server decides which calls count, when a page is
due, and which work the device is handed next; the app claims what waits, runs it, and waits
for more, as before.

### Room for the delist after a sale

When an item sells on one marketplace, its listing on every other one has to end at once: until
it does, the item can sell twice ([auto-delist.md](auto-delist.md)). On a marketplace that runs
on the device, that delist is a run like any other, counted against the same runs per hour and
per day. Until 2026-12-16 any run could take the last one of the hour, so in a full hour the
delist was answered `automation_paced` and waited for a run to age out, up to an hour, with the
item still for sale. An hour fills without the seller doing anything unusual: the app open (the
timer's sale checks, to their half) and two Sync nows that each read the listings again.

So the last part of each limit is closed to background work (`run-budget.ts`). The reserve adds
no runs: it only says who may use the last ones. (The numbers below are Depop's and Poshmark's
since their runs were raised for reading; Mercari's and eBay's are 30 and 200, with 3 and 20
kept.)

| A run for                                                                                                                                      | may fill the hour and the day to       |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| the delist after a sale (an operation whose origin is `auto_delist`)                                                                           | the limit: 60 and 400                  |
| what the seller asked for: Sync now's sale check and offer read, post, end, price                                                              | the limit: 60 and 400                  |
| what Listora does on its own: a sale check on the timer, a read of the listings, a read of the sold history, a scheduled refresh, a price drop | the limit less the reserve: 54 and 360 |

A run that is a step of a change also stays inside the changes of the hour and the day (30 and
200), by the same table: the delist and the seller's own changes to 30 and 200, Listora's own
changes to 27 and 180, exactly what they could fill before the raise.

- **The reserve is a tenth** of each limit (`AFTER_SALE_RESERVE`), rounded up and never the
  whole limit: 6 of 60 an hour and 40 of 400 a day on Depop and Poshmark, 3 of 30 and 20 of 200
  on Mercari and eBay, 2 of 15 and 10 of 100 on Vinted. It grows with the limit.
- **Why a tenth.** On the device a delist is one counted run when its read-back confirms it in
  the same visit, and two when the read-back comes later (or the step runs in the cloud). Three
  runs end three items that sold elsewhere within one full hour (a bundle), or end one and read
  it back twice more. One run would cover a single delist whose first read-back confirms, and
  nothing else.
- **What it costs.** Nothing that had room before loses it: the timer's reads stop at half of
  each limit, scheduled refreshes at half of the changes, price drops at a quarter, all under
  the nine tenths left. Only a read of the listings can meet the reserve, in an hour that is
  otherwise full. Its first page then waits a minute and asks again, as it always did at the
  limit itself, and the read starts once a run ages out. (On Mercari, where each page is a run,
  every page can.)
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
Sync nows fill to the limit (30 changes of her own, or 60 runs in all) leaves the delist the
wait it had. Closing the reserve to her too is one line (`runCeiling`), and a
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
- `not_synced`: "Not checked yet", or, for a Vinted connection that waits for the seller to ask,
  "Not read yet. Open Import your listings and start the Vinted import when you want it in
  Listora.";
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
  out, so your sales there aren't being checked. Link Depop again." (the words of that day; they now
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
    first; a day of an open app for shops of 1 to 12 pages where each page is a run;
  - the reads asked for (`open-app-reads.int.test.ts`): due once the wait passed and not before;
    nothing for a device that does not wait (never waited, waited a minute ago, a claim only,
    another device), a marketplace in the cloud, one that needs a relink, or a read that is not
    live for the seller; nothing twice; a read-only shop read like any other; the reads stop at
    half of the hour and of the day, on Mercari with each page a run and on Depop with a shop
    of 1,500 listings one run;
  - end to end as the installed app (`apps/api/src/sync/open-app.int.test.ts`, the API's routes,
    the fake Depop site, the phone runtime in headless Chromium, the dispatcher on the test's
    clock, the worker's jobs): a sale made on Depop and a listing added there while the app
    waits are in Listora within one interval with no tap; a re-read of listings Listora has
    settles each as already listed, makes no second item, and leaves every item's row (its
    client, code, words, price) exactly as the seller set it; nothing for an app that was closed;
    with 12 runs an hour, the reads stop at 6 and the seller's Sync now still reads everything.
- A read of the listings as one visit, the raised runs, and the changes kept:
  - the rule (`open-app-reads.test.ts`): Depop and Poshmark alone; one run for a read of any
    size; the pages held to 90 an hour and 1,000 a day, every page counted; a shop with more
    pages than the hour's read once the hour held none; a 16-hour day of an open app for shops
    of 24 to 2,400 listings, inside half of the runs and the pages, with every sale check made;
  - the settings (`settings.test.ts`): the changes among a marketplace's runs and the pause
    between pages, never more changes than runs, never pages closer than 2 seconds;
  - on real Postgres (`run-budget.int.test.ts`): reads to 54 and 60 an hour; the changes held
    to 30 an hour and 200 a day with 3 and 20 kept for the delist after a sale, while reads go
    on to 60 and 400; no read counted as a change; a marketplace whose changes are its runs
    held exactly as before; (`open-app-reads.int.test.ts`) the pages of the hour and the day
    as the device's runs record them;
  - on the device (`phone/work.int.test.ts`, the fake Depop site, the phone runtime): the first
    page is the run and the second waits 5 to 20 seconds in the queue and is none; each page a
    run where a marketplace does not read a list as one visit; the later pages of a read go on
    in a full hour while the next read's first page is held back; a sale check and a change of
    her own go ahead of the next page, the page starts only once its pause passed since they
    ended, and a session after a page keeps its pause from it; a check on a later page ends
    the read with the pages before it kept, no further page asked for, and nothing read around
    it; a sign-in she declines on a later page discards the session and nothing more reaches
    Depop;
  - a shop of 1,000 listings end to end as the installed app
    (`apps/api/src/sync/large-shop.int.test.ts`: the API's routes, the fake Depop site with 24
    listings a page, the phone runtime in headless Chromium, the dispatcher on the test's
    clock, the worker's jobs): the timed re-read is 42 pages and one run, every pause 5 to 20
    seconds; a sale made on Depop after its tenth page is found by the timer's next sale
    check, which runs ahead of the next page; her own Sync now after the twentieth page is
    answered `syncing`, and its sale check and offer read run ahead of the next page; the read
    settles 999 listings as already known, none new, none doubled; nothing on Depop is
    changed; and every item, client, code, and listing she set up is exactly as she left it,
    but the item that sold. With `LARGE_SHOP_REAL_PACE=1` it waits the re-read's pauses out as
    the app does: on 2026-12-16 the read took 8 min 8 s (41 pauses of 5.1 to 19.3 seconds, 11.7
    on average, and 8 seconds of page loads in all).
- Room for the delist after a sale:
  - the rule (`packages/automation/src/adapter/run-budget.test.ts`): a tenth of every limit,
    rounded up, never the whole of it, and growing with it; the limit itself unchanged for the
    delist and for the seller; the timer's half always under the background ceiling;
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
    app, 14 runs an hour): the app opens, the timer reads the sales and the listings to its
    half (each read of the two pages one run), and two Sync nows read them again, until the
    hour is used up to the reserve; the item then sells on eBay, and its Depop listing is ended
    at once with a run of that same hour, ahead of the read of the listings that waited; the
    hour holds no more runs than its limit; that read runs once the hour turns; and every item,
    client, code and listing she set up is as she left it. Before the reserve the same hour was
    full, the delist was `automation_paced`, and Depop went on selling the item until the hour
    turned.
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
- On Mercari a read of the listings still costs one run per page, so a Mercari shop above about
  430 listings (9 pages of 48) has its listings read only when the app opens or the seller
  asks. Reading it as one visit is one line (`listRead`), and a decision about how hard Listora
  reads Mercari.
- The seller's own changes keep 30 an hour and 200 a day on every marketplace: cross-listing a
  shop of a thousand items is 30 publishes an hour. Raising that is a decision about how fast
  Listora writes to a shop, which nobody has made.
- The first read of a shop reads each new listing's own page (24 a page on Depop) besides the
  list, in the same visit. Its pages count toward the hour's and the day's pages like any, and
  it is one run.
- The seller's own runs may use the runs kept for the delist after a sale
  ([Room for the delist after a sale](#room-for-the-delist-after-a-sale)). A bulk of her own
  changes (cross-listing a shop is one publish per item, 30 an hour) can fill a marketplace's
  changes for the hour by itself, and a sale in that hour then waits for one to age out, as
  before. Keeping the reserve from her too would cap her own changes at 27 an hour.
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
