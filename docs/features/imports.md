# Importing existing listings

A seller who already sells on Depop, Poshmark, Mercari, or Vinted brings those listings into Listora in
one tap: each listing for sale becomes an inventory item that is already listed there (photos,
title, description, price, category, size, brand, condition, and the listing's id and URL), the
same item listed on several marketplaces becomes one item with several listings, and **List on
the others** then crosslists it to the marketplaces it is not on yet, through the normal List
flow. Listora only reads the marketplace: an import never changes or ends a listing. Sold
listings come in another way: each sale the marketplace's sale checks find becomes a sale, of a
sold item made the same way when Listora had no listing for it ([sales.md](sales.md#sales-history)).

| Where                                                            | What                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| `packages/automation/src/<marketplace>/scripts.ts` (`listings`)  | One page of the seller's listings for sale, each with its details     |
| `packages/automation/src/<marketplace>/pages/listing-details.ts` | What each marketplace's data says of a listing's photos and details   |
| `packages/automation/src/imports/`                               | Reading the pages where the connection runs, keeping what each showed |
| `packages/automation/src/imports/reconcile.ts`                   | Checking the listings a complete read no longer shows                 |
| `packages/automation/src/categories.ts` (`importedCategory`)     | A marketplace category in Listora's canonical vocabulary              |
| `packages/imports`                                               | Starting an import, settling each listing, the match, photos, answers |
| `apps/api/src/imports/`                                          | The import endpoints                                                  |
| `apps/worker/src/features/listing-imports.ts`                    | The worker's `listing_import_apply` job                               |
| `ImportFeature` (iOS)                                            | Settings > Import your listings, and the questions screen             |

Imports are offered only from marketplaces whose imports passed live (Depop and Mercari today,
[verified-features.md](verified-features.md)); Vinted's is built and offered only in Test mode until
its live import. Starting one elsewhere is refused.

## How it works

1. **Starting** (`startListingImport`, `POST /v1/imports`): only on a marketplace linked by
   signing in (an automation connection that works), one import at a time per marketplace.
   eBay is not offered yet: Seller Hub's rows carry no photos or details. **Linking starts one**
   (`linkMarketplaceSession`, after the session check and the first sale check on the phone), so
   a seller's listings for sale come in with their sales history without a tap; and every sync
   starts another ([sync.md](sync.md)), the first when the marketplace was linked before this.
   While the app stays open, the worker starts one every 10 to 15 minutes where the seller's
   run limits leave room for all its pages ([sync.md](sync.md#while-the-app-stays-open)).
2. **Reading** (automation `imports/`): one page per browser session, where the connection runs:
   on the seller's iPhone as `listing_import` phone work (behind routine changes, with the pause
   between sessions and the per-seller rate limits like any run), or in the cloud as the browser
   runner's `automation_listing_import` task. Each page is the marketplace's own list of the
   seller's listings for sale, read the way its pages read it:
   - **Depop**: the selling hub's list from Depop's web API (24 a page), then each listing's own
     edit data (`edit-listing`) for its photos, brand, condition, category, colours, and pricing.
     The category is Depop's ids (`gender` or `is_kids`, `group`, `product_type`, as
     `womenswear/bottoms/jeans`), which the server reads against Depop's taxonomy: the names in
     `categories` often stop at two levels (Womenswear > Bottoms) or use names the sell form no
     longer offers (Lingerie, Vests), so they name it only without the ids. The brand is `brand_name` ("Hollister Co."), not Depop's slug of it,
     and Depop's "Other" is no brand. A marked-down listing keeps its `original_price` beside
     the price a buyer pays now. Its listings have no title, so the item's title is the first
     line of its text.
   - **Poshmark**: the seller's closet (48 a page, `availability=available`), whose records carry
     the cover photo and the others, brand, size, condition code, and department, category, and
     subcategory.
   - **Mercari**: the active listings tab, then each listing's page, whose data (an Apollo cache:
     `ItemDetail` and the records its `__ref`s name) holds its photos, brand, size, condition,
     and category path (read on the captain's account, 2026-10-27).
   - **Vinted**: the seller's wardrobe from Vinted's web API (96 a page, newest first; the member
     from `/api/v2/users/current`), then each listing for sale's own item read for its
     description, `catalog_id`, and colours. A listing the seller hid, a draft, and a sold one
     are not for sale; one reserved for a buyer is. Until Vinted's taxonomy snapshot exists (M2),
     an imported item has no category ([vinted.md](vinted.md)).
     Every read is a GET; nothing is typed or submitted. A page's listings are kept as the import's
     entries (each listing once), the worker is asked to settle them, and the next page is asked
     for until the marketplace has no more (at most 100 pages).
3. **Stopping.** A page that could not be read ends the reading with the reason in the seller's
   words (`stoppedReason`): a check the seller is not there to complete ("Depop wants you to
   complete a check in Listora on your iPhone. Import again once it's done to read the rest."),
   a sign-in the seller declined (the connection then waits for a relink, as for any run), a page
   Listora no longer reads. Listora never passes or works around a check. The listings read
   before it still import, and importing again reads from the start: listings already imported
   settle at once. A page's listings that Listora already has (by their marketplace id, from a
   linked shop) are not read on their own pages: the call names them (`held`), and Depop and
   Mercari take them from the list as it shows them (`fromList`), since they settle as
   `already_listed` by their id. So a re-import of a 118-listing Depop shop reads its 5 pages and
   only the listings that are new, instead of 123 reads. A listing of a shop that was unlinked is
   read in full, since settling it joins it to the new shop.
4. **Settling** (`@listora/imports` `applyListingImport`, after every page): each entry becomes
   - `already_listed`: Listora already has this listing (its marketplace id); one from an
     unlinked shop joins the import's connection again, since this shop shows it
     ([marketplace-linking.md](marketplace-linking.md#relinking-another-shop)). The read is its
     read-back: an active listing takes the price the marketplace shows now (`price_cents`,
     `remote_snapshot`, `last_verified_at`), so a price the seller changed there reaches
     Listora; not while an operation on it is under way, after a newer read, or when Listora has
     it ended or sold (the operations and sale checks that know why keep those);
   - `merged`: a listing of the item it is the same as; the item keeps its own details and photos;
   - `imported`: a new item, with the listing's photos;
   - `needs_you`: a question for the seller (below);
   - `failed`: its photos could not be fetched ("Import again to try again"), or it was read
     from the list as one Listora had and its item was deleted before it settled ("Import again
     to bring it back"): the list's record has too little to import it from.
     An imported or merged listing is `active` on its marketplace as the import read it: that read
     through the seller's session is its read-back (`last_verified_at`, `remote_snapshot`,
     `remote_revision`), so it shows as "Active (confirmed by Depop)" and its item is `listed`
     (`syncItemListedStatus`). From then on it is an ordinary listing: price changes, ends, and
     relists go through the operation engine.
5. **The match** (`match.ts`, pure). Candidates are the account's items that are not sold or
   archived and have no live listing on that marketplace yet.
   - By the **SKU line**: a listing whose text ends with Listora's `SKU: AJ-000184` names the
     item with that SKU, or the item another listing with that line belongs to.
   - By **title and photos**: titles alike (the share of telling words they have in common) and
     photos alike (the closest pair's perceptual-hash distance, 64 bits). It is the same item
     only when both say so (the same photo and a close title, or a nearly identical title and
     photos that look alike) and the brands don't differ, for exactly one item.
   - **Ask when unsure**: two such items, or one that only the photo or only the title points to,
     become a question with the closest three, best first. Nothing is merged below that bar.
     Every entry is settled under the account's import lock, so imports of two marketplaces at once
     never make two items of one item.
6. **Photos** (`photos.ts`): the server fetches each listing photo from the marketplace's own
   image CDN, https only (plain http only from a local fake marketplace in development), from a
   host with public addresses only, resolved once and connected to at the address that passed (so
   a DNS answer that changes in between cannot reach a private address; the certificate is still
   checked against the host), no redirects, an image type, at most 15 MB (the read stops there),
   at most 4096 x 4096 pixels, at most 16 per listing; a PNG or WebP becomes a JPEG. Each is stored as an upload and processed by the photo
   pipeline like any other (derivatives, metadata stripped, the upload deleted); its perceptual
   hash is computed first for the match.
7. **The item's details** (`details.ts`): the title (Depop: the first line without the hashtags
   on it, within 80 characters), the description without Listora's SKU line (and Depop's
   hashtags), the brand, the size and its system, the colours (Depop's, in Listora's terms), the
   condition in Listora's terms, never claiming more than the listing (Poshmark's "Like New" and
   Mercari's "Like new" are pre-owned excellent, Depop's "Brand new" is new without tags), the
   price (the item's list price is the price before a markdown, so it never lists elsewhere at
   a sale price; the listing keeps the price it shows now), and Listora's canonical category
   and department from the
   marketplace's category (`importedCategory`: the canonical category whose mapping onto that
   marketplace lands closest to it, so List on the others places it through the same maps and
   pre-fill as any item). Each detail it set has the provenance `marketplace`.

## Listings that left the shop

An import settles the listings its read shows. A listing Listora holds as `active` that stops
being for sale without a sale Listora saw (the seller marked it as sold on Depop by hand because
it sold somewhere else, deleted it there, or relisted it by hand) is simply not on the list any
more, and used to stay "Listed" in Listora for good. Now each such listing's own page is read,
and what it shows is recorded (`imports/reconcile.ts`).

- **When.** When an import has read the seller's whole list of listings for sale: to its last
  page, with no early stop and not at the page limit. A partial read shows only part of the
  list, so it checks nothing. Each sync imports, and so does an app that stays open, every 10 to
  15 minutes where the run limits leave room ([sync.md](sync.md#while-the-app-stays-open)); each
  such read is followed by a check when it left something out.
- **Which.** Every listing Listora holds as `active` on that connection that the read did not
  show, that Listora held before the read began and no newer read confirmed since, and that has
  no change under way (no unfinished operation, no id waiting for its read-back: that
  operation's own read-back records the truth). On a marketplace whose reads carry a revision
  (Depop, Mercari), since one read is recorded. Never one that a sale waiting to be recorded
  names: the sale check of the same sync found its order and handed it to the sale intake, the
  worker records it moments later, and that sale says the listing sold. So a sale a sync finds
  costs no read here.
- **How.** The reads wait for the phone as `listing_check` work, after the import's pages. Its
  run reads each listing's own page with the marketplace's `read` script, the one every
  read-back runs: a few per import (`MAX_LISTING_CHECKS`, 5), the longest unchecked first
  (`marketplace_listing.absent_checked_at`), in one visit. The first read takes its place in the
  seller's pacing and run limits like any run, and the others continue that visit, as a
  read-back continues its send. A listing still `active` in Listora after its page was read (it
  said for sale, decided nothing, or could not be read) is read again a day later at the soonest
  (`RECHECK_AFTER_MS`), so a lingering one costs one run a day however often the listings are
  read. Every read is a GET. A connection that runs in the cloud is not checked (no marketplace
  with an import may run there).
- **What is recorded.** Exactly what the drift resync records for eBay (`recordListingRead` in
  `@listora/operations`, [operations.md](operations.md)):
  - **sold**: the listing is `sold`. Its item stays as it is: only a sale makes an item sold,
    and a listing that shows it sold keeps it off "ready";
  - **ended** (deleted, or the marketplace says it is gone): the listing is `ended`, and its item
    is `ready` to list again when it has no other live listing;
  - **still active**: nothing changes but `last_verified_at`;
  - **not found, without the marketplace saying it is gone** (a plain 404): nothing. An absence
    alone decides nothing, and the listing is looked at again later.
- **A sale Listora already has explains a sold read**, and nothing more happens: a sale of the
  item that stands (it sold on another marketplace), or a sale recorded of this very listing
  since a read last confirmed it for sale (an order canceled or returned since, whose listing
  the marketplace kept as sold; that sale's own "Relist it?" asks the seller).
- **A listing that reads sold with no such sale** is marked
  (`marketplace_listing.sold_unrecorded_at`), and a sale check is asked for at once, so a sale
  the marketplace has a record of (a buyer bought it between the sync's sale check and its read
  of the listings) is recorded as a sale like any other. When that check finds none, only the
  seller knows where it sold:
  - Today asks ([today.md](today.md), the `sold_unrecorded` card): "Where did Plaid skirt
    sell?", which opens the item, where **Mark as sold** records the sale and delists it
    everywhere else;
  - until she answers, the item goes on no other marketplace: creating, publishing, or relisting
    a listing of it elsewhere is refused in plain words ("Depop shows this item as sold, so it
    can't be listed yet. Tap Mark as sold to say where it sold, or relist it on Depop if it
    didn't sell.");
  - her answers are a sale of the item recorded since (`listingSoldUnrecorded` in
    `@listora/sales`), or relisting that listing, which says it did not sell.
- **Reads only.** Nothing on the marketplace is changed, so a read-only connection
  ([read-only.md](read-only.md)) is checked like any other, at its gentler pace.
- **A read that fails** (a page Listora no longer understands, a check, a sign-in the
  marketplace ended) ends that visit, moves its listing to the back so it never holds up the
  rest, and counts for the owner's alerts as its own read (`listing_check`,
  [read-health.md](read-health.md)). The seller is shown nothing. A read Listora's own pacing
  held back waits a minute and checks nothing.
- **The installed app needs no update.** The app runs the call's script by name and keeps a
  run's purpose as a string, so an app built before the checks runs them (its sync line reads
  "Working on Depop...") and shows the card with the server's words.

Not covered: a listing the seller relisted by hand still comes in as a second item, since the
match does not yet count an item whose listing the read no longer showed as a candidate.

## Questions

`listListingImportQuestions` lists an import's open questions: the listing (its title, price,
cover photo on the marketplace's CDN, and link) and each item it may be, with why ("A photo looks
the same"). `answerListingImportQuestion` takes `same_item` (one of the candidates: the listing
becomes that item's listing there), `new_item` (the worker imports it as an item of its own, with
its photos, and matches it no more), or `skip`.

## In the app

Settings > **Import your listings** (`ImportFeature`): each of Depop, Poshmark, Mercari, and Vinted
(each where it is on) with
why an import can't start (not linked, one under way), its newest import in the server's words
("Reading your Depop listings on your iPhone... 48 so far", "Importing 12 of 42", then "Imported
42 from Depop, 3 need you"), why it stopped early, and **Answer 3 questions**. Starting runs this
phone's waiting work at once; the screen reads again every few seconds while an import runs and
whenever the phone finishes a run. On the item screen, **List on the others** opens the List sheet
for the marketplaces the item is not on yet ([inventory.md](inventory.md)).

## Local development

Nothing to configure. The fake Depop, Poshmark, Mercari, and Vinted sites list a seller's listings with
their photos on their own image CDN (`/media/<name>.jpg`, a distinct real JPEG per name,
`fake-photos.ts`), and the worker fetches photos over plain http from them when a fake
marketplace is configured.

## Tests

- Each marketplace's `listings` read against its fake site (`<marketplace>/adapter.int.test.ts`),
  read-only; on Depop and Mercari, only the listings Listora doesn't have read on their own
  pages. On Mercari's recorded active tab, holding every listing reads none of their pages
  (`recordings/recordings.int.test.ts`).
- The phone: an import's pages read one session each, read-only, the call naming the listings
  Listora has so their own pages are not read, and a check or a declined sign-in stopping it with
  the reason (`phone/work.int.test.ts`).
- Listings that left the shop (`imports/reconcile.int.test.ts`), on the fake Depop through the
  phone runtime: marked as sold by hand, deleted, and not served, each read and recorded, and
  Today asking only about the first; bought, recorded as a sale and never asked about, also when
  it sold between the sale check and the read; a partial import checking nothing; a read-only
  shop read and never changed; a few per import, the longest unchecked first; a page that cannot
  be read; a sold read a sale already explains (one that stands, or a canceled order); a
  listing a sale waiting to be recorded names, whose page is not opened; a page read again only
  a day later; the seller's setup left as it is (her shop only read, no item's client, code,
  price, or words changed, no item added, a listing still for sale untouched); and the app
  installed before the checks. Over the API as that app meets it
  (`apps/api/src/phone/listing-checks.int.test.ts`), with the refusal to list elsewhere and both
  answers.
- Settling (`packages/imports/src/apply.int.test.ts`): new items with photos and details listed
  there, merges by SKU line and by title and photos across marketplaces, questions and their
  answers, listings Listora already has (read in full or from the list), one read from the list
  that Listora no longer has, photos that can't be fetched, and two imports at once.
- The match, the details and category mapping (with the categories of the captain's own Mercari
  listings), and the API (`apps/api/src/imports/imports.int.test.ts`).
- The app: `ImportFeatureTests` and `ListOnTheOthersTests`.

## Live verification (2026-10-27)

Read-only, in the captain's signed-in Chrome sessions on the Mac, background tabs, gentle pacing:

- **Mercari**: Listora's own import read, through the phone runtime, read the 11 listings for
  sale with every one's photos (`u-mercari-images.mercdn.net`, which the server fetched),
  brand, size, condition, and category.
- **Poshmark**: Listora's import read ran to its end on the captain's closet, which has no
  listings for sale; the record shape (photos, brand, size, condition, catalog) was read on a
  public category page.
- **Depop**: both sessions met a human check on the selling hub (Cloudflare "Just a moment..."
  and a bot check), and stopped there as they must. A later read-only scout of a real shop
  (2026-10-28, 118 listings) gave the `edit-listing` keys the import now reads (category ids,
  `brand_name`, `colour`, and `pricing` with a markdown); the fake Depop models them, and every
  one is still read leniently.

## Data

Migration `20261027194404_listing_imports`:

- `listing_import`: one import per connection at a time: status (`reading`, `importing`,
  `finished`), where it reads (`host`), the next page's cursor, pages and listings read, the
  counts of each outcome, and why reading stopped early. Deleted with its connection or account.
- `listing_import_entry`: each listing an import read (`listing`, a `ListedListing`), its outcome,
  how a merge found its item (`sku`, `title_photos`, `seller`), the item and listing it went to,
  a question's candidates, a failure's message, and whether the seller said it is an item of its
  own (`new_item`).
- `phone_work.purpose` gains `listing_import`, one per connection, with its `import_id`;
  `automation_run.purpose` gains `import`.

Migration `20261216053932_listing_checks`: `marketplace_listing.absent_checked_at` (when its
own page was last read because the list no longer showed it) and `sold_unrecorded_at` (when such
a read found it sold while its item had no sale); `phone_work.purpose` gains `listing_check`, one
per connection, which names its import; `background_read_health.read` gains `listing_check`.

## Open items

- A listing relisted by hand joins its item (the match counts an item whose listing the read no
  longer showed).
- A listing Listora holds as sold or ended that the shop shows for sale again stays as it is
  (settling refreshes only active listings).
- eBay imports, once eBay's API (or Seller Hub's listing pages) gives photos and details.
- Depop's live keys, once a session gets past Depop's check (see above).
- Poshmark's private SKU is only on its edit form, so Poshmark matches by a SKU line in the text,
  never by the private SKU.
- Server-side photo fetching from the cloud is not yet proven against each marketplace's CDN in
  AWS (Mercari's was fetched from the Mac).
- `listing_import_entry` keeps each listing's read until the import is deleted; a retention rule
  can follow.
