# Working offline

With no internet the seller can still look things up (clients, items, codes, prices, what sold,
the money screens) from the last copy the app read, and add new items and photos, which send
themselves once the app is back online. A client's new item says "Code on the way" until then,
since the server alone gives out codes ([clients.md](clients.md)). Anything that changes what the
server or a marketplace holds needs the internet, and the app says so in plain words instead of
letting the seller start it: posting, marking a statement paid, a new pickup, giving an item
back.

Three parts, in three places:

- **Looking things up**: the saved answers, in `apps/ios/Packages/APIClient/Sources/APIClient/Offline`,
  and the words every screen uses for them, in `apps/ios/Packages/Core/Sources/Core/Offline`.
- **Adding items**: the upload queue, `AddItemFeature/Upload` ([apps/ios/README.md](../../apps/ios/README.md),
  "Add Item: capture, drafts, and uploads").
- **Nothing is sent twice**: `createItem`'s creation key, in `apps/api/src/items`.

## Looking things up: the saved answers

A screen's model opts one of its reads in by making it inside `OfflineRead.saved`:

```swift
let read = try await OfflineRead.saved { try await service.statements(clientID: clientID) }
statements = read.value
savedCopy = SavedCopy(savedAt: read.savedAt)   // nil: the server answered just now
```

That is the whole opt-in: no storage, key, or decoding in the feature. What happens underneath
(`SavedAnswersMiddleware`, the outermost middleware of every `APIClient`):

- **Kept.** Every `GET` the read makes is held while the read runs. When the whole read
  succeeds, each answer is written to the device as it arrived, replacing the one kept for the
  same request. The request (server, path, and query) names the copy, so a list under another
  filter, page, month, or time zone is another copy.
- **Answered.** When a request of the read gets no answer (no connection, a timeout, a dropped
  connection), the read runs once more, this time against the device only: every `GET` is
  answered from its copy and nothing is sent. `read.savedAt` is then when the oldest copy used
  was saved.
- **As a whole.** A read that walks several pages (a client's whole list) is kept only when all
  of it arrived, and answered only when all of it is on the device, so a screen never shows some
  pages of now beside others of last week. A read cut off midway shows the last whole copy.
- **A weak connection.** A read that has a copy waits `OfflineRead.patience` (10 seconds) for
  the server, then shows the copy, instead of waiting out the minute a request is allowed. A
  read with no copy waits as it always did.
- **Only a server that cannot be reached is answered from the device.** The server's own answer
  (not found, refused, an error of its own) is the answer; a "not found" also removes the copy.
  A canceled read is not answered from the device. A read that did not opt in is never kept or
  answered from the device, even when another read of the same thing did.
- **Only reads, only JSON.** Nothing but a `GET` is kept, and a change made inside an opted-in
  read fails with no connection as it always did: nothing is queued. Only the server's JSON is
  kept, never a file it hands out (a photo, a backup, a spreadsheet).

With no copy the screen shows the failure it always showed ("Can't reach Listora. Check your
connection.") with its Retry.

### What the seller sees

A screen showing a saved copy says so in the same words everywhere (`SavedCopy` in Core): the
banner "Can't reach Listora", "Showing your saved copy. Last updated today at 3:42 PM.", and Try
again, which reads the server again. A section of a larger screen (a client's money, a sale's
split) says "Last updated today at 3:42 PM" under its heading instead of a banner of its own. The
time is a fixed one ("today at", "yesterday at", "Dec 12 at"), so it stays true while the screen
is open.

What needs the internet is not offered from a saved copy, and the screen says why
(`NeedsInternet` in Core): "Marking a statement paid needs the internet. Try again once you're
back online." A statement read from a saved copy has no Mark paid; the payout a site showed
cannot be typed; supplies cannot be added; a client's ready items cannot be posted; a pickup
cannot be started and an item cannot be marked Returned; an expense cannot be added or deleted
and the mileage rate cannot be changed. A client's update read from a saved copy can still be
opened in Messages or Mail and copied, since that happens on the device; logging it as sent
needs the internet, the screen says so, and an update that went out with no connection keeps
its "Log it" for later ([client-updates.md](client-updates.md)). A screen that read the server
and then lost the connection still offers its actions, and one that fails says "Can't reach
Listora. Check your connection."

### What is opted in

| Screen                                                 | Model (feature)                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------- |
| The clients, in the sidebar and in Settings > Business | `ClientDirectoryModel` (Clients)                                          |
| A client's items, My own, To sort, and Everyone        | `ClientItemsModel` (Clients), each list read whole                        |
| Inventory, and a client's items on their page          | `InventoryListModel` (Inventory)                                          |
| An item's screen                                       | `ItemDetailModel` (Inventory)                                             |
| The Sales tab and a sale's screen                      | `SalesListModel`, `SaleDetailModel` (Sales)                               |
| A sale's split, a client's statements, a statement     | `SaleSplitModel`, `ClientStatementsModel`, `StatementModel` (Consignment) |
| Money: payday, take-home, the supplies log             | `MoneyModel` (Consignment)                                                |
| Pickups, a pickup, and the Give back list              | `PickupClockModel`, `PickupDetailModel` (Pickups)                         |
| Today                                                  | `TodayModel` (Today)                                                      |
| The profit dashboard, a period at a time               | `ProfitModel` (Sales)                                                     |
| Reports: a year, and the year's expenses               | `ReportsModel` (Sales)                                                    |
| Client updates: who is due one, and a client's update  | `ClientUpdatesModel`, `ClientUpdateModel` (ClientUpdates)                 |

Inventory and Sales read a page at a time, so with no connection they show the pages that were
open; a client's page and Everyone read their whole lists, so everything of a client's is there.
A search or filter never run with a connection has no copy, and neither has a period of the
profit dashboard or a year of Reports that was never opened with one. Today from a saved copy
shows the day as it was when saved, cards and money both.

Not opted in, on purpose: anything on a marketplace's own pages, and the screens that only make
sense live (a listing's progress, the tasks, the thrift scan).

Never kept, whatever read asks (`SavedAnswersMiddleware.neverKept`, by the contract's
operations): a client's signed agreement and its pages (`getClientAgreement`,
`getClientAgreementPage`; [clients.md](clients.md)), backups (`getSmallBackup`,
`getFullBackup`; their password is never sent to the server at all), and the spreadsheets
Reports exports (`exportSales`, `exportInventory`, `exportExpenses`). The server hands these
out inside JSON, so the "only JSON" rule alone would not stop them: the client refuses them by
name, in a read that opted in too, and with no connection nothing answers for them. Opting a
screen in can therefore never pick them up.

### Where the copies live, and whose they are

They hold what the screens show, client names and contact details among it, so
(`SavedAnswerStore`):

- They are in the app's own storage only (`Application Support/Offline/SavedAnswers`), written
  with complete file protection (unreadable while the device is locked), marked to stay out of
  device backups, and named by hashes, so no name, email, or request is readable in a path.
- They are one account's at a time, named by its sign-in identity (`AccessGrant.identity`,
  never the email). The store keeps and answers nothing until it is told whose the answers are;
  it erases everything at sign-out, when the server rejects the session, and when another
  account signs in; and at launch it erases whatever is not the signed-in account's. A read
  that ends after its account signed out keeps nothing. A session whose token ran out with no
  connection to renew it still reads its copies: the account is the same.
- Nothing from a copy is logged or measured.
- An answer not saved again in 60 days is removed, and the oldest go first past 64 MB.

The app holds no bank, card, tax, or ID numbers, so none can be in a copy.

## Adding items with no connection

Drafts and their photos are saved on the device first, and the upload queue brings the server
in line with them ([ios.md](ios.md)). With no connection:

- **The queue waits; nothing stops.** A request that got no answer at all is not a failure of
  the draft or photo it was for. It counts no attempt against it, and the whole queue waits
  (`PhotoUploader.OfflineWait`): no row is asked of the server again until the wait is over, so
  each keeps its place. Only what the device does on its own goes on (reading a tag). The
  queue's own next try comes after 2, 4, 8 seconds and so on, a minute at most
  (`RetryPolicy.offlineDelay`), and at once when the system says the connection is back, when
  someone signs in, or when the seller taps Retry; any of those also starts the waits over from
  2 seconds, so a request already on its way that fails just after does not send the queue back
  to waiting a minute. Before this the queue gave up after 8 tries, about 8.5 minutes, and
  every draft then waited for a Retry of its own.
- **What the seller sees.** A draft says "Saved here. It uploads on its own once you're back
  online." with the badge "Waiting for internet", and a client's draft says "Code on the way".
  There is no Retry to tap. Reviewing the item is what needs the internet, and the draft says
  so.
- **The order added.** A client's items take their codes in the order they are created, and
  they are created in the order they were added: a client's later items wait behind an earlier
  one that is not created yet ([batch.md](batch.md), "Listing for"). Since nothing stops for
  the connection, that order holds however long it is gone, through a relaunch too.
- **The server's own answer still counts.** An error the server answered (`5xx`, `429`, a
  refusal) is retried by the policy and stops with a Retry, as before.

## Nothing is sent twice

Every request of the queue has an `Idempotency-Key` stored with its draft, so a request sent
again is answered with what it did the first time. The server keeps a key's answer for 24
hours. For an item added with no connection that is not always enough: a `createItem` whose
answer was lost on a weak connection, sent again more than a day later, was a new request to
the server, which made a second, blank item and gave it a second client code.

So `createItem` takes a `creationKey` (`ItemCreate.creationKey`): a key the app makes up for
the one item, kept with the item (`inventory_item.creation_key`) for as long as the item
exists. Creating an item whose key an item of the account already has answers that item as it
is now, with `201`, and creates and changes nothing: no second item, no second SKU, no second
client code, however long after the first request and whatever else the request says.

- The app derives the key from the draft's stored `Idempotency-Key` (`UploadAPI.creationKey`,
  a SHA-256, so the server keeps nothing the `Idempotency-Key` could be read from). The same key
  goes with every send of the create, and with the replay that finds the item of a draft the
  seller deleted before its answer arrived, so that replay no longer leaves a blank item behind.
- Two requests creating with one key at the same moment (two devices, or a retry racing its
  first try) make one item: the second waits on a lock on the key until the first committed and
  then finds its item (`itemCreatedWithKey`); the unique index is behind the lock.
- The key is optional and per account. An item created without one is created per request, as
  before; the `Idempotency-Key` behaves as it did.
- A bag's items need no key: an item joins a bag at a position, and adding at a taken position
  answers the item there ([batch.md](batch.md)). A kept scan's item is found by its scan.

## Local development

Nothing to switch on. The package tests cut the connection themselves:

- `APIClientTests/Offline`: the saved answers, through the generated client and URLSession
  against a server whose connection the test cuts; whose the copies are; where they live; what
  is never kept (`OfflineNeverKeptTests`).
- `OfflineServer.swift` in a feature's tests: the same cut for a model, through the feature's
  own service (`OfflineMoneyTests`, `OfflineSalesTests`, `OfflineReportsTests`,
  `OfflineTodayTests`, `OfflineClientUpdatesTests`, and the others).
- `AddItemFeatureTests/OfflineAddTests`: the upload queue against the fake server with
  `cutConnection()` and `loseAnswer(to:)`.
- `apps/api/src/items/creation-key.int.test.ts`: the creation key on Postgres: a replay after
  the 24-hour window, two devices at once, a bag.

In the simulator, turn the Mac's network off, or point the app at a server that is not running,
to see the saved copies; `LISTORA_RESET_LOCAL_DATA` signs out, which erases them.

## Data

`inventory_item.creation_key` (text, 16 to 128 characters of letters, digits, `_`, and `-`;
null for an item created without one), unique per account where it is set
(`inventory_item_creation_key_key`). It is never in an answer.

On the device: one file per saved answer (when it was saved, its content type, its body), in a
folder per account. Removed with the app, at sign-out, and as above.
