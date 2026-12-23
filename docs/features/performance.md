# Performance and efficiency

How fast Listora answers, what it costs to run idle, and what each part spends, measured on a
synthetic 2,000-item seller. This page records the measurements of the efficiency pass of
2026-10-25, what was changed because of them (with before and after numbers), what was checked
and left alone, and the levers not taken. Rerun the measurements after a change that could move
them; the tools below are in the repository.

## Tools

- **The synthetic seller** (`apps/api/src/perf/seed.ts`, `seedSyntheticSeller`): one account's
  inventory written straight into the database with set-based SQL, in about 1.5 s for 2,000
  items. Deterministic (hashes of the row number), so two runs measure the same data. Per
  2,000 items: 12,000 ready photos, about 4,600 listings (every listed item on eBay, most also
  on Poshmark, Mercari, or Depop; sold items sold on one and ended on the rest), about 6,900
  operations with 27,500 events, 482 sales with their fee lines and delist runs, 40 open
  assisted tasks (and the done ones), 10,000 audit entries, 20 storage locations, and four
  connections (eBay by API, Poshmark and Mercari automated, Depop assisted).
- **The API benchmark**, `npm run perf:api` (`apps/api/src/perf/bench.ts`): seeds the seller
  and, by default, four more sellers of the same size into the same tables on a scratch database
  (so a query that misses its account index shows), then calls each screen's read endpoints in
  turn through the real app (`buildApp`, driven with `inject`: routing, validation, auth, SQL,
  and serialization, not the network) and prints p50, p95, and max latency, the SQL statements
  per request, the response size, and the bytes sent. Requests accept what the app's
  URLSession accepts (`gzip, deflate, br`), so the bytes sent are compressed as for the app.
  Options: `--items`, `--other-sellers`, `--iterations` (default 100 after 5 warm-up calls),
  `--only <name parts, comma-separated>`, `--json <file>`, and `--encoding <Accept-Encoding>`
  (`identity` for uncompressed answers).
- **The query-count guard**, `apps/api/src/perf/perf.int.test.ts`: every benchmark scenario
  runs against a 150-item seller in the integration suite, and each list endpoint must read a
  page of 100 in exactly as many statements as a page of 2. An N+1 query fails it.

Numbers below are from an Apple M-series laptop running Postgres 18 locally, on a busy machine
(load average around 14 on 12 cores), so single runs are noisy; before and after were measured
in alternating rounds and the steady rounds are quoted. Production adds the network and runs on
much smaller hardware (0.5 vCPU for the API and the worker together in the personal
environment, 0.25 vCPU until 2026-10-28), so read them as relative.

## API and database

At 2,000 items every screen's read is a fixed handful of indexed statements; nothing grows with
the inventory except what a page shows. No endpoint was slow:

| Endpoint (2,000-item seller, 5 sellers in the tables) | p50 ms | p95 ms | SQL statements |
| ----------------------------------------------------- | -----: | -----: | -------------: |
| Inventory, first page (25)                            |    5.4 |    7.8 |              8 |
| Inventory, page 5 (cursor)                            |    4.7 |    6.5 |              8 |
| Inventory, 100 per page                               |    9.9 |   12.0 |              8 |
| Inventory, search (`q`)                               |    5.7 |    7.9 |              8 |
| Inventory, listed on eBay                             |    4.7 |    7.2 |              8 |
| Item detail, listed                                   |    2.6 |    3.9 |             12 |
| Item detail, sold                                     |    2.5 |    4.1 |             16 |
| Today, before                                         |   15.4 |   18.3 |             13 |
| Today, after                                          |   10.1 |   12.8 |             13 |
| Sales feed                                            |    2.9 |    3.8 |              7 |
| Sale detail                                           |    1.5 |    2.0 |              7 |
| Profit, last 30 days                                  |    2.7 |    3.7 |              6 |
| Profit, last 365 days                                 |    4.9 |    6.0 |              6 |
| Tasks                                                 |    4.4 |    5.3 |              3 |
| Operations                                            |    1.1 |    1.9 |              2 |
| Listings                                              |    3.1 |    4.9 |              6 |
| Connections, connection health, usage                 |  < 0.7 |  < 1.1 |              2 |

The statement counts include the two of authentication and tenancy. The largest cost of the
100-item inventory page is serializing its 120 KB, not the database.

What was found and changed:

- **Today's stale-listing query.** It was the slowest statement of any screen (8.2 ms mean).
  Its two subqueries were correlated through `item.account_id`, so Postgres either hashed the
  "no change in 14 days" check over every account's recent operations and listings, with
  sequential scans of both whole tables (a small platform), or ran it once per listed item (a
  larger one). They now name the account as a parameter, and Postgres hashes only this seller's
  recent changes. The statement went from 8 ms mean (up to 15 ms) to about 3 ms with 5 sellers
  in the tables and from 11-14 ms to about 5 ms with 50 (100,000 items, 340,000 operations),
  and the Today endpoint from 15 ms to 10 ms. The card and its query were later removed: listing
  refresh keeps old listings fresh instead ([listing-refresh.md](listing-refresh.md)), and its
  per-listing reads bind the account the same way (`loadRefreshFacts`).
- **Cover photos.** The inventory list and Today read each item's cover with
  `distinct on (item_id) ... order by position`, which reads and sorts every photo of every
  item on the page (6 per item, with their JSON). Photo positions are a gapless sequence from 0,
  so the cover is now the row at position 0: one lookup per item on `(item_id, position)`
  (0.73 ms mean before; under the noise of the endpoint after).

Checked and left as they are:

- **Pagination.** Every list that grows is cursor-paginated (items, listings, operations and
  their events, sales, tasks). Connections and marketplace sessions have one entry per
  marketplace, an item's photos and listings are bounded by the item, Today reads at most 50
  cards of a kind, and the profit dashboard aggregates in SQL and lists only the 5 oldest dead
  items.
- **Sorted lists** (2026-10-28, [sorting.md](sorting.md)). Sorting Inventory by date listed,
  price, or profit, and Sales by profit, reads the account's rows by the same account indexes
  and sorts them in memory: on the same machine the first page answered in 8 to 16 ms at the
  median and 10 to 30 ms at p95 (the unsorted pages 5 to 8 ms and 7 to 14 ms in that run), so no
  index was added for them.
- **Indexes.** Every hot statement uses an index that leads with `account_id`. The rest of the
  top statements by time are under 1 ms each at 2,000 items. The task inbox's statement spends
  more time planning (six joins) than running.

## Worker

The worker runs operation steps on Graphile Worker with 5 slots, its other jobs (photos,
analyses, an import's settling, scheduled tasks) with 2 more, and the recording of the sales a
sale check found with 2 of their own (below, "A found sale"). Each of the three runners polls the
queue once per interval for all its slots (Graphile Worker's local queue, `LOCAL_QUEUE_SIZE` in
`packages/operations/src/worker.ts`); before 2026-10-29 every slot polled on its own. New jobs
don't wait for a poll: Graphile Worker hears of them through LISTEN/NOTIFY (below: when they
did). Only jobs dated in the future (retries, read-backs, rechecks) are found by polling, and in
production the shortest of those is 30 s away.

| Idle worker, 120 s (`OPERATION_RETRY_DELAY_SCALE=1`) | Before (2 s poll) | After (5 s poll) |
| ---------------------------------------------------- | ----------------: | ---------------: |
| Queue polls a minute                                 |               216 |               93 |
| All SQL statements a minute                          |               264 |              141 |
| CPU time                                             |  0.24 s (0.2%) \* |    0.20 s (0.2%) |
| Resident memory                                      |        110-200 MB |       110-155 MB |

\* Both within the measurement's noise: the idle worker is already cheap on CPU.

One shared poller per runner, measured 2026-10-29 (an idle worker with production's 5 + 2 slots
and 5 s poll, 60 s, `pg_stat_statements` on the local cluster): 77 queue polls a minute before,
24 after. The local queue holds at most one fetched job while every slot is busy, so a newly
queued delist waits behind one job at most. `engine.int.test.ts` checks that 8 slots poll as one.
Graphile Worker warns at each runner's start that this size is below the runner's concurrency;
the size is deliberate, so that warning is logged at debug (`LOCAL_QUEUE_WARNING`,
`worker-logs.int.test.ts`) instead of in every deploy's warnings.

Each runner's job fetch looks at listing queues only for jobs it can run
(`packages/operations/src/job-fetch.ts`, which changes Graphile Worker's fetch on the runner's
own pool). Until 2026-11-02 the fetch ran as Graphile Worker 0.18 writes it, and Postgres
checked a job's named queue before its task whenever the runner had many tasks (the other-jobs
runner has about 30) or the prepared fetch had gone to a generic plan. For any due job in a
listing queue, even an operation, that check locked every free listing queue for the moment of
the fetch. The two runners fetch together (each new-job notice reaches both, and their polls
started together), so the operations runner's fetch skipped every listing queue, found nothing,
and left a new operation queued until a later poll: 5 s, often 15 s. Run 6 at a time, the
worker's process test failed 3 times in 48 runs that way (seen on CI as a 20 s test timeout);
after the change it passed 48 of 48, its eBay test taking 2.3 s at most. `job-fetch.int.test.ts`
checks that 100 new operations each start within 2 s while the other runner fetches with them.

The poll interval is now a sixth of the shortest retry delay, between 2 s and 5 s
(`queuePollIntervalMs` in `packages/operations/src/policy.ts`): 5 s in production, so a retry
or read-back starts at most 5 s late, and still 2 s on the local stack, whose delays are a tenth
of production's. The rest of the idle traffic is the stopped-worker check (12 a minute) and the
minute-by-minute scheduled tasks (the automation dispatch and the delist SLA); nothing else
polls.

**A found sale** (2026-12-15). The job that records a sale a sale check found
(`automation_sale_order`) runs on a runner of its own with 2 slots (`urgentTasks`,
`URGENT_TASK_CONCURRENCY` in `packages/operations/src/worker.ts`), and among those jobs a sale
to act on goes ahead of the orders of the seller's sales history (`SALE_ORDER_PRIORITY` in
`packages/automation/src/sale-checks/orders.ts`). Before, it shared the other jobs' 2 slots at
their priority: during the live account's first import a sale found at 19:22:53 UTC was recorded
at 19:27:59, behind the import's photo jobs, and its delists elsewhere start only once it is
recorded. A priority alone would not have been enough: an import's settling is one job that
holds a slot for as long as the import has listings to settle, so two imports at once (Depop and
Poshmark) hold both slots. The worker's process test (`apps/worker/src/main.int.test.ts`) queues
300 photo jobs and then a found sale: before, 299 of the photos were processed first; now none
is, and the delist on the other marketplace is confirmed with 2 to 6 of the 300 processed. The
third runner costs an idle worker one more queue poll per interval, one LISTEN connection, and
one liveness session.

Throughput is bounded by the marketplaces, not the worker: an operation step is a marketplace
call followed by a read-back one retry delay later, so 5 slots keep 5 marketplace calls in
flight. Photo processing, the heaviest local job, takes 28 ms of wall time and about 200 ms of
CPU for a 2048 x 1536 upload (measured with 6 libvips threads; 43 ms with 1, which both the
worker and the API now use, see below), with a peak of about 240 MB
for the process, so the personal environment's 0.25 vCPU of then processed an item's 6 photos in about
5 s. The derivatives of such an upload take about 1.5 MB (original 898 KB, listing 463 KB,
AI 165 KB, thumbnail 20 KB at the 400 px of then; the 640 px thumbnail of now is about 2.5
times that).

## AI cost

Checked, nothing changed:

- **Prompt caching is hit.** The system prompt (`ITEM_ANALYSIS_SYSTEM`, about 5,400
  characters, roughly 1,350 tokens) holds every rule and vocabulary and nothing about one item,
  and carries the request's only cache breakpoint (`buildParams` in
  `packages/ai/src/anthropic-provider.ts`; its unit test pins the breakpoint). The minimum
  cacheable prefix is 512 tokens on Claude Haiku 5.5 and Claude Sonnet 5.5, so it caches; every
  call records its cache read and write tokens in `ai_usage_event`, so the operator's AI cost
  report shows the hit rate from real traffic. Analyses of a batch of items within 5 minutes
  read it at a tenth (Haiku) or a twentieth (Sonnet) of the input price.
- **Images are the right size.** The AI sees the 1024 px `ai` derivative of each photo (about
  1,050 image tokens for 1024 x 768) plus at most one sharper tag crop. The app uploads at most
  2048 px at JPEG quality 0.85. Sending 768 px instead would cut image tokens by about 44%, but
  tag text needs the resolution; that is a quality trade-off to decide with the real-provider eval
  (`npm run eval -- --provider anthropic`), which costs money to run, so it was not changed.
- **Nothing calls AI on routine operations.** The only callers of the AI client are the item
  analysis job (started by `startItemAnalysis` and `escalateAnalysis`, once per item, photo-set
  hash, and tier) and the voice correction fallback, which sends (as text) only the phrases the on-device
  rules cannot map ([voice.md](voice.md)). Listing, delisting, sales, Today, and
  every other screen and job make no AI call.

**Cost per item**, estimated from the token counts above at the current price table
(`packages/ai/src/prices.ts`, checked against Anthropic's pricing page on 2026-10-25): an
analysis of 6 photos is about 7,800 uncached input tokens (images, OCR text, tag facts), 1,350
cached ones, and about 1,500 output tokens (the details and four marketplace copies).

| Analysis                              |   Input | Cached prompt |  Output | Per item |
| ------------------------------------- | ------: | ------------: | ------: | -------: |
| Standard (Claude Haiku 5.5)           | $0.0008 |   $0.00001 \* | $0.0008 |  $0.0015 |
| "Identify harder" (Claude Sonnet 5.5) | $0.0156 |    $0.0001 \* | $0.0150 |  $0.0307 |

\* A cache read; the first call in 5 minutes writes it instead ($0.0002 on Haiku, $0.0034 on
Sonnet).

The eval harness, on the fake provider at Haiku 5.5 prices, bills $0.00033 per item analysis
(its fixtures have smaller token counts than real answers). The live cost per item worked on is
in the admin CLI's AI cost report (`npm run admin -- --help`).

## Browser automation runner

Measured with Playwright's headless Chromium (`chromium-headless-shell` 156) on the laptop:

| Step                                               | Time or memory            |
| -------------------------------------------------- | ------------------------- |
| Loading Playwright                                 | 180 ms                    |
| Launching Chromium (first, cold)                   | 2.9 s                     |
| Runner `self-test` (start, launch, one page, exit) | 0.9 s, 250 MB peak        |
| Opening a session (new context and page)           | 40-65 ms                  |
| Memory while a session is open (Node + Chromium)   | about 165 MB + 230-275 MB |
| Memory between sessions                            | about 165 MB + 180 MB     |

The runner already launches Chromium once per process and reuses it for every session, one at
a time; only the browser context is new per session. Reusing contexts would save about 50 ms a
session against steps paced at human speed (seconds), and would let one seller's cookies outlive
their session, so contexts stay per session. The runner is on demand (no task while idle, exiting
2 minutes after its last job), so its cost is its task's hours: unchanged at about $1.48 a
month ([costs.md](costs.md#browser-automation)).

Not changed: the runner reserves 1 vCPU and 4 GB. The measured peak is under 0.5 GB on a light
page; real marketplace pages are heavier, but 2 GB would very likely do. That would save about
$0.19 a month at the estimated 21 hours, too little to risk out-of-memory failures before a
real marketplace page has been measured.

## iOS

- **Remote photos are cached and decoded at display size.** Every screen showed server photos
  with SwiftUI's `AsyncImage`, which keeps no decoded copy: a row scrolled back into view
  downloaded or re-read its photo and decoded it again, at full size (a 400 x 300 thumbnail
  decodes to 480 KB to fill a 72-point square), and the app's shared `URLCache` holds 10 MB on
  disk, a few hundred thumbnails. A 2,000-item inventory's thumbnails are about 130 MB at 640 px. Now
  `RemoteImage` (DesignSystem) shows them: `RemoteImageLoader` fetches through its own 200 MB
  disk cache (public photo URLs are immutable, so cached copies are used whatever their age),
  decodes off the main actor at the smallest size that fills the frame (288 x 216 for a 72-point
  row at 3x: 249 KB), and keeps up to 48 MB of decoded images in memory, so a row that comes
  back shows its photo in its first frame with no download and no decode. The inventory, Today,
  tasks, task detail, review, and batch screens use it. Only photos the server served are kept:
  an error (a thumbnail asked for just after its upload, before the worker made it, answers 404)
  is never cached, and one an older build cached is dropped, so the photo loads the next time
  it is shown instead of staying blank until the cache evicts it.
- **Listing photos load like thumbnails (2026-10-28).** After importing 118 real Depop listings
  (526 photos), the owner found the photos slow. Measured on those photos through the real
  photo CDN, in the simulator on the Mac's Wi-Fi with an empty cache: the Inventory grid, the
  default layout since the Hang Tag redesign, showed each cell's 1600 px listing image (about
  300 KB) because the 400 px thumbnail was too small for a 161-point cell at 3x, and fetched it
  only when the cell scrolled into view; the item screen fetched each listing photo only when it
  was swiped to. Now the thumbnail is 640 px (about 67 KB on these photos), sharp in the widest
  cell, and the grid shows it; the inventory downloads every loaded page's thumbnails at once,
  and the item screen downloads all of the item's photos when it opens and shows the cached
  thumbnail until the large one arrives (`RemoteImage(url:preview:)`,
  `RemoteImageLoader.prefetch`). A photo is downloaded once at a time, so a view that asks
  while its prefetch is on the way waits for it. Photos processed before get the new thumbnail
  from the worker's thumbnail refresh ([photos.md](photos.md)).

  | Same 118 items and photos, cold cache                  |               Before |                 After |
  | ------------------------------------------------------ | -------------------: | --------------------: |
  | Inventory grid, 10 screens scrolled: bytes downloaded  | 19.0 MB for 62 cells | 5.5 MB for all 118 \* |
  | Inventory grid: a cell's wait for its photo, p50 / p90 |      500 ms / 565 ms |         0 ms / 163 ms |
  | Item screen: next photo after a swipe                  |     about 550 ms \** |         1-9 ms (disk) |
  | Relaunch: a photo from the disk cache                  |      6-18 ms (Today) |  22-37 ms (Inventory) |

  \* Every thumbnail of the inventory (and Today's), prefetched, at the 400 px the CDN still held:
  the refresh had not run on them. At 640 px it is about 11 MB, still less than the 62 listing
  images, for all 118 items. \** Three photos measured, 507-595 ms each.
  The relaunch was already served from disk before; on a phone's mobile data the cold numbers
  grow with the bytes, which is where the grid's quarter-size photos matter most.

- **Next pages.** Appending a page checked each new row against every row already shown; it now
  uses a set (2,000 comparisons instead of 100,000 at the 40th page).
- **A long Inventory list (2026-12-22).** A seller with several hundred items lost her place
  each time the list came back on screen, and asked that a list of 500 and more stay quick
  ([inventory.md](inventory.md#a-long-list)). Measured on an invented account of 600 items, each
  with a real 480 x 640 thumbnail of about 50 KB (`POST /items/many` on the local stack's
  control endpoint, `packages/e2e/src/long-list.ts`), with
  `InventoryLongListUITests/testMeasuresALongList` (skipped unless
  `TEST_RUNNER_LISTORA_MEASURE_LONG_LIST=600`): the app starts with no photo cache, opens
  Inventory, is swiped to the last item, opens it and comes back, and rests at the end while
  the app's memory (its footprint, read from the Mac with `footprint`) is sampled every two
  seconds. An iPad (A16) simulator, iOS 26.3, a Dev build, on a Mac that other builds were
  using, so single numbers are noisy; main and the change were run in turn.

  | 600 items, cold photo cache                           | Before (main)      | After                  |
  | ----------------------------------------------------- | ------------------ | ---------------------- |
  | First rows after Inventory is tapped                  | 1.65 s, 1.75 s     | 1.65 s, 2.07 s, 2.19 s |
  | Swiped to the last item (79 swipes, the test's pace)  | 237 s, 238 s       | 238 s, 241 s, 250 s    |
  | Back from the last item: it is on screen again        | never (place lost) | 2.4 s, 2.5 s, 2.6 s    |
  | Memory with all 600 loaded, at rest and at its peak   | 154 to 168 MB      | 149 to 165 MB          |
  | Main thread held by the photo prefetch, per page load | 10 ms at 50 rows,  | 0.2 ms at 50 rows,     |
  |                                                       | 65 to 82 ms at 600 | 1.6 ms at 600          |

  The two slower runs of the change started while the Mac's load average was 61 and 240; the
  others, and both of main, under 45.

  What the numbers showed, and what was changed:
  - **Her place.** On main the last item was not on screen after Back: the list had started
    over from its first 50. Now the list keeps what it loaded and reads the rows on screen
    again in place.
  - **The photo prefetch grew with the list.** Each time a page loaded, the list asked the
    photo cache whether every loaded row's thumbnail was on disk, on the main thread, and
    asking reads the disk: 10 ms with 50 rows and 65 to 82 ms with 600, on a Mac. Now
    `RemoteImageLoader.prefetch` looks at a photo once (a set lookup for the rest) and asks the
    disk off the caller's thread: 1.6 ms at 600 rows.
  - **Reading ahead.** A row within 20 of the end of what is loaded starts the next page, so
    the swipes above never waited at a page's end (the count read 150, 200, 300, ... 600 as
    they went).

  Checked and left as they are: the page of 50 (reading ahead kept up with the swipes, so a
  larger page would only make each answer heavier); the thumbnail's size and the 48 MB of
  decoded photos kept in memory (the footprint grows by about 25 MB from the first screen to
  all 600 loaded); and the first rows, which take what they took. Swiping to the end takes
  the same four minutes either way because the test swipes at its own pace, about three
  seconds a swipe: it shows that nothing stalls, not how smooth a scroll is, which the
  simulator cannot say. On an iPad the prefetch's times are longer than on this Mac; they were
  not measured there.

  **On the website**, the same 600 items in headless Chromium against the local stack
  (`LISTORA_MEASURE_LONG_LIST=600 npm run e2e:web -- e2e/long-list.spec.ts --project chromium
-g measures`), main and the change twice each:

  | 600 items, 1280 x 900 window                        | Before (main)            | After                  |
  | --------------------------------------------------- | ------------------------ | ---------------------- |
  | First items after a reload                          | 164 ms, 175 ms           | 111 ms, 120 ms         |
  | All 600 loaded, scrolling to the end over and over  | 3.3 s, 3.5 s             | 2.1 s, 2.3 s           |
  | "Show more items" pressed on the way                | 12 times                 | never                  |
  | JavaScript memory / elements on the page, all drawn | 17.4 MB / 32,920         | 17.4 MB / 32,923       |
  | Back from an item near the end: the first items     | 215 ms, 233 ms           | 228 ms, 250 ms         |
  | Back: where the window is                           | where it was             | where it was           |
  | Back: reads of the list                             | 13 (every page, in turn) | 3 (the top, on screen) |

  The page was quick at 600 before and is now: nothing there called for a change. What
  changed is what she does (no button), what is read when she comes back (3 answers of at most
  100 items instead of all 13 pages), and how long her place is kept (the loaded items stay
  half an hour, not five minutes, and the place is put back by the page itself in every
  browser, not left to the browser).

- **Uploads are already efficient.** Photos are prepared on the phone as upright JPEGs of at most
  2048 px at quality 0.85 with no metadata (about 0.8 MB for a 2048 x 1536 photo instead of
  3-5 MB from the camera) and uploaded by a background `URLSession` that the system schedules and
  retries, so uploads continue when the app is suspended.
- **Networking is on demand.** The app reads a screen's data when it appears and on pull to
  refresh; it does not poll in the background.
- **A quiet launch and idle app (2026-10-28).** Measured through a logging proxy in front of the
  local stack (`npm run e2e:stack`, 26 listed items, a Dev build on the simulator), from launch
  through 150 s on Today:

  | Window                    | Before                   | After                                   |
  | ------------------------- | ------------------------ | --------------------------------------- |
  | First 10 s (the launch)   | 16 requests, 580,127 B   | 13 requests, 5,747 B                    |
  | `GET /v1/phone-runtime`   | 573,353 B (whole bundle) | 96 B (digest only)                      |
  | `GET /v1/today` at launch | 3                        | 2 (the second follows the opening sync) |
  | Next 140 s, idle          | 25 requests, 1,003 B     | 11 requests, 149 B                      |

  The launch no longer downloads the runtime the app ships (`RuntimeScripts`,
  [phone-execution.md](phone-execution.md)); the idle app no longer claims and checks the
  runtime after every 20-second wait that found nothing (7 of each in 140 s before, none after;
  a safety claim every 5 minutes); and Today loads once as it first appears, reloading only
  when the app comes back from the background. What is left while idle is the wait itself and
  the Tasks badge's 30-second poll.

## Server efficiency pass of 2026-10-28

The read-only efficiency audit of 2026-10-28 found most of production's API traffic and much
of its slowness in three places; all three were changed. Numbers from this laptop under heavy
load (load average 50-57 on 12 cores), so latencies are noisy; request counts and bytes are
exact.

**Response compression** (`apps/api/src/compression.ts`).
No answer was compressed: API Gateway's HTTP API does not compress, though the app's URLSession
accepts gzip and brotli. An `onSend` hook on the root now compresses every JSON, JavaScript, or
text answer of at least 1 KB with brotli (gzip for a client that accepts only that), never a
photo, for a client that asks with `X-Listora-Compression: accepted`. Brotli runs at quality 4:
on a 75 KB inventory page it took 0.19 ms of CPU against 0.31 ms for gzip and 39 ms at brotli's
default quality 11, which the API and worker sharing half a vCPU cannot spare per request. The
benchmark asks (`npm run perf:api -- --items 120 --other-sellers 4 --iterations 60`, then again
with `--encoding identity`):

| Endpoint                | Bytes before | Bytes sent after |
| ----------------------- | -----------: | ---------------: |
| Inventory, first page   |       28,558 |            4,818 |
| Inventory, 100 per page |      119,465 |           16,924 |
| Item detail, listed     |        9,843 |            1,581 |
| Today                   |        2,212 |              813 |
| Sales feed              |       46,096 |            5,586 |
| Tasks, open             |       26,455 |            4,238 |
| Operations              |       13,516 |            1,805 |
| Listings                |       34,893 |            3,137 |
| Connection health       |        4,113 |              924 |

3-11 times fewer bytes on every screen; answers under 1 KB (Usage) go as they are. The perf
integration test checks that every scenario of 2 KB or more is sent at under half its size.

The app asks (`CompressionOptInMiddleware` in `APIClient`); its builds from before it asked
never do, so they get every answer as before whatever their download code does with compressed
answers. The screens read compressed answers fine: the app's own client and transport (the
generated `Client` over `URLSessionTransport`, as `APIClient` builds it, on macOS), against a
300-item synthetic seller at production's sizes, decoded inventory 50 and 100 per page (63 and
123 KB, sent as 9 and 17 KB), item detail, a sold item, sales (97 KB, sent as 11 KB), a sale,
Today, tasks (42 KB, sent as 6 KB), an offer, and connection health, three rounds each, in 3-48
ms. While this was built, `PhoneExecutionUITests` and `LinkAccountsUITests` timed out now and then
(the app never settling, a minute at a time, while a marketplace's sign-in page was open), at
first only on runs with compression, so the app held off asking. They then timed out the same way
on main, with no compression, at a load average of 150-300 from other worktrees; and on a quieter
machine, two rounds each of this branch with the app asking and of main all passed. The stall is
the loaded simulator's, not compression's.

**The item screen waits instead of polling** (`waitForItemChange`,
[operations.md](operations.md#following-a-change)). While a listing's change ran, the item
screen read the item and each listing's operations every second, also while the change waited
for the phone or a retry: 12,083 of production's 17,430 non-health requests in 7 days (70%).
It now holds one wait of up to 20 s that the server answers the moment one of the item's
operations changes, and reads the item only then. One item screen open for 60 s on a Poshmark
listing waiting for the phone, its change failing at 45 s (scratch script driving the real API):

| Item screen, 60 s           | Requests |  Bytes | Change shown after |
| --------------------------- | -------: | -----: | -----------------: |
| Before (read every second)  |       90 | 63,152 |             516 ms |
| After (wait for the change) |        8 |  2,545 |              33 ms |

**One libvips thread** (`limitImageThreads`, in the worker and in the API, which processes the
pack check's photo). libvips used one thread per core, so a burst of photos (an import's 526)
took every core from the requests sharing the task (0.25 vCPU then): `GET /v1/items` p50 went from 15
to 204 ms within a minute of a processed photo. With one thread a 2048 x 1536 photo took 76-85
ms of CPU here against 97-99 ms with 6 (24 photos, two rounds each), and its wall time is the
same or a little longer (61-95 ms against 63-75 ms on this loaded laptop); the work no longer
fans out over several cores at once.

## Production and CI baselines of 2026-10-28

The efficiency audit's measurements, from production aggregates (Logs Insights and CloudWatch
over 7 days, no seller data) and the GitHub Actions API, before the fixes above. Re-measure
against them.

**API latency in production** (the API's own `responseTime`, no network; 0.25 vCPU task then):

| Route                                  | Requests | p50 ms | p95 ms | p99 ms |
| -------------------------------------- | -------: | -----: | -----: | -----: |
| `GET /health/live`                     |   15,980 |    0.3 |    0.8 |     84 |
| `GET /v1/operations?listingId=` (poll) |    9,018 |    3.7 |    8.5 |     72 |
| `GET /v1/items/{id}` (poll)            |    3,065 |   10.6 |    101 |    297 |
| `POST /v1/phone-runs`                  |    1,022 |   19.6 |    239 |    600 |
| `GET /v1/phone-runtime`                |      605 |    2.6 |    500 |    750 |
| `GET /v1/tasks`                        |      525 |    7.5 |    533 |    721 |
| `GET /v1/connection-health`            |      399 |   11.1 |    700 |  1,253 |
| `GET /v1/items`                        |      307 |   17.1 |    704 |  1,272 |
| `GET /v1/today`                        |      248 |    312 |  1,007 |  1,475 |
| `GET /v1/account/profile`              |      112 |    142 |    668 |    895 |

No 5xx in 7 days. Locally the same routes take 1-12 ms, so the slow ones were CPU starvation on
the shared task: photo bursts (`GET /v1/items` p50 15 ms calm, 204 ms within a minute of a
processed photo) and the launch burst of about 10 parallel requests (Today, profile). The task
is now 0.5 vCPU with one libvips thread.

**The phone's traffic** (Debug build on a simulator, against the local stack): a launch sent
about 638 KB (146 KB if compressed), 569 KB of it the phone runtime the app already ships; the
open, idle app made 11 requests a minute (about 86 KB a minute); the item screen's 1 s poll
was 70% of production's non-health requests. Compression and the item screen's wait are above.

**Phone marketplace actions** (production p50 / p90 of the script on the phone): Depop listing
39 / 54 s, Mercari 27 / 28 s, Poshmark 52 / 91 s, a delist 7-9 s. Deliberate pacing is about
16-22 s of each listing (measured on the fake sites, [automation.md](automation.md)); the
read-back by SKU is the slow tail (Depop p90 24.5 s, Poshmark 37 s).

**Worker idle:** 93 queue polls a minute in production at the 5 s interval; one shared poller
per runner (above) cuts the local measurement from 77 to 24.

**CI** (the last 200 runs of `ci.yml`): a pull request's run took 49 min p50 and 66 min p90, the
iPhone checks being the critical path; the backend check 13.6 min p50. Of 8,861 macOS minutes
in 2.6 days, 24% were runs cancelled by a newer push and 16% failed runs; 7 of the 58 failed
macOS jobs failed only the lint, which now runs on Linux first. The ATS check made 6
`xcodebuild -showBuildSettings` calls (about 3 min); it now makes 3. The 10 slowest UI tests
took 19.3 of the 43.5 UI test minutes (`scripts/ios-ui-test-seconds.tsv` has the current times).

## Live phone timings of 2026-10-30

The phone's own runtime and marketplace scripts, run in a signed-in Mac Chrome tab at normal
pacing on the owner's own test shops: main (983214fc) against the phone time savings of
[#192](https://github.com/toniojbusiness/listora/pull/192) (R13-R15, 038e1686). One create of a
marked test listing, its read-back, a delete, and one re-import (every listings page) per run;
each test listing was deleted and read back as gone.

| Marketplace | Code | Create | Confirm (read-back) | Delete | Re-import           |
| ----------- | ---- | -----: | ------------------: | -----: | ------------------- |
| Poshmark    | main | 16.9 s |       0.8 s, 1 read |  8.7 s | 1.8 s, 0 listings   |
| Poshmark    | #192 | 16.9 s |       1.3 s, 1 read |  8.3 s | 1.8 s, 0 listings   |
| Depop       | main | 19.3 s |       2.6 s, 1 read |  7.6 s | 1.4 s, 0 listings   |
| Depop       | #192 | 17.7 s |       1.8 s, 1 read |  7.9 s | 1.4 s, 0 listings   |
| Mercari     | main |      - |                   - |      - | 16.5 s, 11 listings |

- On both test shops the new listing's page showed at once, so every create took the path #192
  leaves unchanged; the differences are run to run. Poshmark's confirm by the edit form's SKU
  (R13) and a re-import that skips the listings Listora holds (R14) did not run live: the test
  shops had no other listings.
- Mercari was not live-checked. A create on main got no answer after the submit, one on #192
  got "the item could not be listed due to an error", and its sessions showed bot checks, so
  Mercari stopped for the day to protect the account. No test listing was left (read back by SKU and on the active listings).
- Depop refused a dress whose title names no length ("it marked a field as needing a fix"):
  its dress length is read only from the title (`depop/attributes.ts`).

## Cloud cost

The personal environment's monthly estimate is about $41 with browser automation
([costs.md](costs.md), which has the measured bill). The 0.5 vCPU task added $7.39; the log-only
metric breakdowns, the silent `/health/live`, and the ECR retention took about $1.80 off. The
quieter idle worker takes database load off the `db.t4g.micro`, whose only usage charge is CPU
above its burst baseline.

## Follow-ups (not done here)

- Graviton (arm64) tasks for the app, migrations, and runner, built natively on the free
  `ubuntu-24.04-arm` runner: about -$3.60 a month at 0.5 vCPU; a separate decision.
- Profile the 10 slowest UI tests (19.3 of 43.5 UI test minutes) on a Mac.

- Profile inventory scrolling with Instruments (Animation Hitches) on a device with a 2,000-item
  account; the image work above is measured in bytes and decodes, not in hitches.
- Returning from an item to the inventory list reloads the first page and drops the pages
  scrolled past; keeping them (and refreshing the item that changed) would keep the position.
- Measure the runner's memory on real marketplace pages, then consider 2 GB.
- Decide the AI image size (768 px) with the real-provider eval.
- Live-check #192's R13 and R14 on a test shop that already holds listings, and Mercari creates
  once its sessions are clear (above).
- A Depop dress with no length in its title: ask for the length before posting, and name the
  field in Depop's refusal instead of "a field".
