# Taking a listing off a shop

Ending a listing changes the seller's real shop: Poshmark then shows it "Not for sale", Depop
removes it. On 2026-12-16 Listora ended three Poshmark listings because the seller answered
"same item" to a question about a second copy whose first item had sold, and she ended six more
with one tap on "End listings, then delete". This page is the rule that followed: **a listing
leaves a shop only for a sale Listora recorded as it happened, or for the seller's own tap, and
that tap is asked "are you sure" first.** Everything else waits for her as a task.

Code: `packages/operations/src/shop-removal.ts` (the guard and what "certainly one garment"
means), `still-for-sale.ts` (the task), `packages/auto-delist/src/fan-out.ts` (after a sale),
`packages/imports` (answers, joins, looking again), `apps/api/src/confirm.ts` (the repeated tap),
`apps/api/src/items/joined-copies.ts` (what a hidden copy says).

## The one place a listing is taken off a shop

Every marketplace operation is queued by `enqueueOperation` ([operations.md](operations.md)). An
`end` or a `mark_sold` (`REMOVAL_KINDS`) must name its cause there, and only two are taken
(`assertRemovalAllowed`):

| Cause           | Who names it                                                                                                   | Checked                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recorded_sale` | The delist of the same item on another shop after a sale ([auto-delist.md](auto-delist.md))                    | Origin `auto_delist`, the delist run is that sale's, the sale is not from her sales history, and the two listings are certainly one garment (below) |
| `seller_tap`    | End listing, an item given back to its client, and Done on a task that asks whether to end a listing (the API) | Origin `user`, and the user is a member of the account                                                                                              |

Anything else, or no cause, throws `ShopRemovalRefusedError` and queues nothing. A refusal is a
fault in Listora, so it is logged for the owner at error level by the API and the worker:
`event: "shop_removal_refused"` with the account, the listing, the kind, the origin, the cause
as it was given, and Listora's own reason word (`no_cause`, `cause_mismatch`, `history_sale`,
`not_certainly_one_garment`, `not_a_member`). No title, name, or price. The cause of each end
stays in its operation's history (the `queued` event's `cause`).

So these never end, hide, or change a listing on a shop: an import, an answer to "Is this the
same item?", a join of a second copy, archiving, a catch-up read of her sales history, a
listing check, a refresh, a price drop, or any job.

`shop-removal.test.ts` walks every caller of `enqueueOperation`: each is listed with the one
cause it may name, so a new caller fails the test until someone decides it there.

## Certainly one garment

After a sale, ending the same item's listing on another shop is right only when the two
listings are one garment. Each listing says how it came to be on its item
(`marketplace_listing.joined_by`):

- **Certain** (`certainJoin`): a listing Listora posted, the listing its item was made from
  (`joined_by` null), and one an import joined by Listora's own SKU (`sku`) or by her code
  (`code`).
- **Not certain**: one that joined because she answered "same item" (`seller`) or because its
  title and photos looked alike (`title_photos`), until she has looked at the pair again and
  said yes (`join_confirmed_at`, see [Looking again](#looking-again)).

The delist after a sale ends a listing by itself only when the sale is one Listora recorded as
it happened and either both show [the same SKU](#the-same-sku), or both the listing that sold
and the listing to end are certain and no SKU speaks against it. A sale with no listing (her own Mark as sold, a sale email)
is about the item itself, so only the listing to end counts. Every other listing gets the task
below, and the run's history says so (`item.sold` with `asked`). `garmentEvidence` decides it,
once for the fan-out and once more in the guard, and both listings must be the sold item's.

A sale from her sales history ends nothing, whatever the listings: the sale is old, and what is
for sale now is hers to decide.

### The same SKU

The seller's rule (2026-12-31): after a sale, a listing of the same item with exactly the SKU of
the one that sold is ended without asking her, however the two were joined (`listing-sku.ts`).

- **A listing's SKU** is the reference it was posted with or its shop shows (`external_sku`), or
  the code she writes into its text or sets apart in its title, by the reader the import uses
  (`listingClientCodes`). Case does not matter for a client code; nothing else is made to fit. A
  sale with no listing goes by the item's own codes: its client code and its system code.
- **`match`**: each shows exactly one SKU, it is the same, and no other item of hers has it, on
  the item or in any listing of it, whatever became of that item. The listing is ended.
- **`missing`** (one shows none) and **`own_codes`** (they differ, but both are the item's own
  client code and system code): the SKU decides nothing. A pair that is certain by how it joined
  is ended; any other asks her.
- **`different`**, and **`duplicated`** (another item has one of them too): she is asked,
  whatever the pair, also where Listora posted both listings.

The task says why she is asked.

The words of a title, the photos, the brand, the size, and the description never count.

## Still for sale: the task

Where Listora would have ended a listing by itself and may not, it leaves one task
(`askToEndListing`): a `delist_manually` task with no operation behind it, about that listing,
with `payload.ask = "end_still_for_sale"` and where and when the garment sold. It is asked in
three cases:

- she answers "same item" for a listing still for sale, and the item she names already sold;
- she joins a second copy to an item that sold;
- a sale is recorded and another listing of the item is not certainly that garment, or the sale
  is from her history.

It is asked once per listing: an open task stands, and one she dismissed about the same sale is
her answer. Nothing is asked about a listing on a read-only connection
([read-only.md](read-only.md)).

After a sale the words also say why Listora asks: "This listing shows no code, so Listora asks
you first.", "This listing has the code JR045 and the one that sold has JR044, ...", or "Another
of your items has the code JR044 too, ..." (`payload.sku`).

The installed app shows the server's title and words with its own two buttons:

> **Still for sale on Poshmark: end the listing?** This listing is still for sale on Poshmark.
> Listora has the same garment as sold on Depop on December 15. If it is the same garment, tap
> Done: Listora ends the listing on Poshmark, and does nothing more if you ended it already. If
> it is another garment, tap Dismiss task: the listing stays for sale. Nothing changes until
> you tap.

Done (`completeTask`) ends the listing as her own End listing does, after the same "are you
sure" ([below](#before-anything-is-removed)); a listing already off its shop is left alone and
the task is done. Dismiss leaves the listing for sale. The day is said on her own calendar (the
time zone of her morning summary, else UTC).

## Answers to "Is this the same item?"

- **An answer changes Listora only.** "It is that item" joins the listing to the item
  ([imports.md](imports.md#one-garment-one-item)); it never queues anything for a shop.
- **The words say so** (`question-words.ts`): what points to the item, what choosing it does,
  and what it does not do. "A photo looks the same. Tap it if this is the same garment. Nothing
  changes on Poshmark." For an item that sold: "This item already sold.
  Tap it if it's the same garment. The listing stays for sale: a task asks whether to end
  it."
- **One at a time.** A "same item" answer that comes within five seconds of her last one
  (`ANSWER_GAP_SECONDS`) is not taken: "One at a time. Listora kept your last answer and did
  not take this one. Read what choosing an item does, then answer again." (`409
invalid_state_transition`, not retryable, so the app sends her next tap as a new answer and
  reads the questions again). Fifteen answers were once given in twenty-five seconds.

## Undoing an answer

Every "same item" answer can be undone, whether it joined a second copy that was in Listora or a
listing that was no item yet, and however long ago she gave it. It is on demand only: no import
ever asks her about an answer again, and nothing is undone by itself. `undoSameItemAnswer`
(`same-item.ts`) is the one command, for the listing she says is another garment.

Each answer is kept with what it changed, as it was: in `import_double` for a pair (`before`), and
in `same_item_answer` for a listing alone. The answers given before this existed are written down
too (the migration did that and changed nothing else).

### Where she does it

On the item's page, in the app and on the website, on the card of the shop the listing is on:

> You said this Poshmark listing is the same item. **It's a different item**

The button first says in one sentence what goes back ("The Poshmark listing gets an item of its
own, this item is as it was before your answer, and nothing changes on Poshmark."; with its sale,
or back to the item it was on before, where that is so), and does it only once she says so again
in that box. Nothing is typed: nothing is removed. Afterwards the page is as it was before her
answer, and says that the listing is on its own item now.

The item carries the answers that stand (`Item.sameItemAnswers`, from `undoableAnswers`), each with
all its words, so what a client shows is the server's; `undoSameItemAnswer`
(`POST /v1/listings/{listingId}/different-item`) undoes one and answers the item the listing is on
now. A client built before this shows nothing of it.

### What undoing puts back

| What the answer changed                                                                                             | Undone                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second copy was archived and its listing moved (`separateSecondCopy`)                                             | The copy is an item of its own again, with its listing, the status it had and, where no other item took it meanwhile, its code                                                                                |
| A listing that was no item joined an item (`undoAnswer`)                                                            | The listing is an item of its own, as "It's a different item" would have made it, from what the question showed and the words and price its shop has shown since; its photos follow (`separated_item_photos`) |
| A listing she had marked as sold by hand was explained by the item's sale                                           | It is marked again, with its shop, its price, and its day, and Today asks where it sold where it asked before                                                                                                 |
| A sale went to the item: the copy's own, or the sold listing's                                                      | It goes back with the listing it sold, with its place, price, fees, and day. The item is for sale again, unless a sale of its own keeps it sold                                                               |
| The shop's sale was set aside for one she had entered by hand ([imports.md](imports.md#two-sold-items-one-garment)) | It counts again, as it did                                                                                                                                                                                    |
| A record she had posted by hand, with no id on the shop, took the shop's id or gave way                             | The record is as it was, and the shop's listing has a row of its own on its own item                                                                                                                          |
| A post that did not go up gave way (`withdrawPostNotUp`)                                                            | The post has failed again, with its reason and its Retry, or waits for her again with its task (`reinstateWithdrawn`)                                                                                         |

The item she named keeps what she changed on it herself since. Offers and tasks go with the
listing; a task that asked whether to end it because the item had sold is dismissed, and so is one
that asked about the item's other listings because of a sale that left. Delists of those that
reached no shop yet are stopped, as when a sale is canceled; one that Listora already ended stays
ended.

Refused in plain words, with nothing changed: while a change to that listing, or a delist after
its sale, is under way; and once its sale is on a statement she paid
([consignment.md](consignment.md#statements)).

The listing is a garment of its own by her word from then on: no import asks about the two again.

An answer given before what it changed was kept is undone by what the histories say, which is all
of the above but two things nobody wrote down: the price of a hand-posted record, which the shop's
read had replaced, and that an item had been a draft (it comes back as ready).

## Looking again

Only the pairs of second copies she joined before answers were asked for one at a time
(`import_double.review_owed_at`, set once by the migration `20261217035000_listing_joins`) are each
asked about once more, as the import's own question: where an import reads the joined listing
(`openJoinReview`), and for a listing that is sold, when an import of its shop starts
(`askJoinReviews`). No answer given since is.

> You said this Poshmark listing is this item. Tap it to keep them as one item. Tap It's a
> different item, and the listing gets its own item back. Nothing changes on Poshmark.

- **The item** ("Yes, same item"): they stay one item, and from then on the pair is certain
  (`join_confirmed_at`).
- **It's a different item** ("No, separate them"): the answer is undone, as above.
- **Don't import**: they stay as they are, still not certain, and she is not asked again.

None of the three changes anything on a shop. A pair joined from now on is not asked about again:
it stays "not certain", so a sale of one listing asks before it ends the other.

## A hidden copy says where its listing is

A second copy she joined is archived, and its listing is on the item she kept. The installed
app shows an archived item under All and on its client's page with the word "Archived", which
read as "taken down" while the listing was still for sale. So the status such a copy is sent
with is words (`joinedCopyStatuses`): "Second copy of JR044. Its Poshmark listing is still for
sale." (or "is sold", "is ended"; without a code, "Second copy. Its Poshmark listing is still
for sale."). The contract lets a status be one a client does not know, at most 64 characters,
and a client shows that one as it is sent. What is stored stays `archived`, and the `status`
filter still goes by it.

## Before anything is removed

A tap that takes a listing off a shop, or removes an item, a shop, a client, or the account from
Listora, is done only once the seller has read what it does (`confirmRemoval`):

- **The repeated tap** (the app installed before the typed box, which cannot show a new one).
  The first tap changes nothing and is answered `409 confirmation_required` with one sentence:
  what happens on her shop, what happens in Listora, and "Nothing has changed yet. To go ahead,
  tap the same button again within 2 minutes." Only that repeated tap does it. A second tap
  within two seconds is a slip of the finger and gets the sentence again; after two minutes it
  starts over. The first tap is noted per member, action, and target
  (`removal_confirmation`), outside the request's transaction, so another member's tap or a tap
  on another listing never confirms it.
- **The typed word** (the next app build and the website). The client shows what the tap does
  in its own box, she types `remove`, and the request carries it in the header
  `Listora-Confirm: remove`. The refusal carries the words on their own for that box in
  `fieldErrors[0]` (`field: "listora-confirm"`).

| Call                                                                       | Asked when                                      | It says                                                                                                                                                                      |
| -------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `endListing` (End listing, End all, bulk End, "End listings, then delete") | Always                                          | "This ends the listing on Poshmark: buyers can no longer buy it there. The item stays in Listora, and you can put it back for sale later."                                   |
| `completeTask` on a still-for-sale task (Done)                             | The listing is still on its shop                | The same sentence                                                                                                                                                            |
| `returnItem` (Returned, Take down)                                         | The return ends a listing                       | "This gives JR044 back to its client and ends its listing on Poshmark: buyers can no longer buy it there."                                                                   |
| `deleteItem` (Delete, "Remove from Listora only")                          | Always, except a draft that was never on a shop | "This deletes JR044 from Listora for good, with its photos and details. Nothing changes on your shops.", or which listings stay for sale untracked                           |
| `disconnectConnection` (Unlink)                                            | Always                                          | "This unlinks Poshmark. Listora deletes what it has from Poshmark: its listings, the items that came only from Poshmark, and its sales. Nothing changes on Poshmark itself." |
| `deleteClient`                                                             | Always (the client has no items)                | "This deletes client 7 from Listora for good. Nothing changes on your shops."                                                                                                |
| `deleteAccount`                                                            | Always                                          | "This deletes your Listora account and everything in it for good. Nothing changes on your shops."                                                                            |

How the installed app (build a4e732bd) shows it: the sentence is the banner on the item screen
("That didn't go through"), a row of a bulk action's results (where the repeated tap is "Try
again"), the banner on a task, the red line in Link accounts, and the banner of the client and
account screens. It sends a refused request again by itself only when it got no answer or an
unreadable one, never after this one, and a new tap carries a new Idempotency-Key.

"End listings, then delete" keeps working: the first run only explains the end and deletes
nothing; Try again ends the listings; once they are ended, the delete is explained and Try
again deletes.

Not asked, and why:

- **A draft that was never on a shop** (`deleteItem`): the app asks in its own box, and its
  upload queue sends a refused delete again by itself every few seconds, so a repeated request
  would not be her tap.
- **Mark as sold**: it records a sale, which is the one cause that ends the item's other
  listings by itself, and the app sends the same Idempotency-Key when she taps again, so a
  repeated tap could not be told from a retry.
- **Retry and Try now** on a change that failed or waits: they finish a change she, or a sale,
  already asked for.
- **Archiving**: the installed app has no archive, and the server refuses to archive an item
  with a listing still for sale.
- Deleting a photo, a storage bin, an expense, an empty pickup, a price drop rule, an
  agreement, or an invite, canceling a sale, and dismissing a task: none takes a listing off a
  shop or removes an item, a shop, or a client.

`confirmation_required` is newer than the contract's list of known error codes. The contract
lets a client meet a code it does not know and show its `message` (`ErrorCode`), which is what
the installed app does; the code joins `KnownErrorCode` with the clients that show the typed box.

## Data

Migration `20270101011500_same_item_answers`: `same_item_answer` (each answer about a listing
alone: its kind, item, listing, what the question showed, `before`, and when it was undone),
`import_double.before` and `look_alike` ([imports.md](imports.md#two-sold-items-one-garment)),
`sale.same_as_sale_id` and `set_aside_status`, and `sale_check_schedule.sold_elsewhere_newest_at`
([sales.md](sales.md#sold-outside-the-marketplace)). It writes a row for each answer given before
it, which no question comes of, and changes no item, listing, or sale.

Migration `20261217035000_listing_joins`: `marketplace_listing.joined_by`, `join_confirmed_at`,
and `joined_from_item_id` (the second copy a listing came from), and
`import_double.review_owed_at` and `reviewed_at`. It fills them for joins made before it from
the imports' own records (the newest entry that joined each listing; the copy's and the first
item's history lines of a second copy's join, which share an instant), and changes nothing else
of a listing or an item. Migration `20261217035100_removal_confirmation`: the first taps
waiting for their repeat.

## Tests

- `packages/auto-delist/src/shop-removal.int.test.ts`: the guard's refusals and their log, the
  two causes, the delist after a sale by how the listings joined and by their SKUs, and that
  nothing she has changes when the SKU rule lands.
- `packages/operations/src/listing-sku.test.ts`: the SKU a listing shows, and two compared.
- `packages/operations/src/shop-removal.test.ts`: the walk over every caller.
- `packages/imports/src/doubles.int.test.ts` (3, 7, 8) and `one-garment.int.test.ts` (3, 5):
  answers that end nothing and leave the task, looking again, separating, and the pace.
- `packages/imports/src/same-item.int.test.ts`: each kind of answer undone, every row of her items,
  listings, posts, tasks, and sales compared whole before the answer and after the undo; two sold
  items; and a sold mark restored.
- `apps/api/src/listings/different-item.int.test.ts`: the answer on the item, its words, and the one
  call; `apps/web/src/features/items/SameItemAnswer.test.tsx`, `SameItemAnswerTests`, and
  `SameItemUITests`: nothing is sent before she has read what goes back.
- `packages/imports/src/same-item-landing.int.test.ts` ("changes nothing she has"): the migration,
  the worker's start, and an import of each shop on an account with answers of every kind and two
  sold items that look alike: no answer is asked about again, and every row she had is the row it was.
- `packages/imports/src/joins-migration.int.test.ts`: the migration on joins made before it;
  nothing she set moves.
- `apps/api/src/confirm.int.test.ts` and `apps/api/src/imports/one-garment.int.test.ts`: the
  repeated tap, the typed word, the task's words, and Done ending the listing.
- `apps/worker/src/one-garment-shops.int.test.ts`: end to end with the fake Depop and Poshmark
  and the phone runtime: her answers end nothing on either shop, and only her tap on the task
  ends the Poshmark listing.
