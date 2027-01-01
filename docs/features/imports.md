# Importing existing listings

A seller who already sells on Depop, Poshmark, Mercari, or Vinted brings those listings into Listora in
one tap: each listing for sale becomes an inventory item that is already listed there (photos,
title, description, price, category, size, brand, condition, and the listing's id and URL), the
same item listed on several marketplaces becomes one item with several listings, and **List on
the others** then crosslists it to the marketplaces it is not on yet, through the normal List
flow. Listora only reads the marketplace: an import never changes or ends a listing. Sold
listings come in another way: each sale the marketplace's sale checks find becomes a sale, of a
sold item made the same way when Listora had no listing for it ([sales.md](sales.md#sales-history)).

A seller who sells for clients ([clients.md](clients.md)) writes each client's code into the
listing on the marketplace. The import reads it there: the item arrives as that client's, with
that code, and an item whose listing has no code arrives as the seller's own. Nothing imported
waits to be sorted by hand ([Client codes](#client-codes)).

| Where                                                                                            | What                                                                   |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `packages/automation/src/<marketplace>/scripts.ts` (`listings`)                                  | One page of the seller's listings for sale, each with its details      |
| `packages/automation/src/<marketplace>/pages/listing-details.ts`                                 | What each marketplace's data says of a listing's photos and details    |
| `packages/automation/src/imports/`                                                               | Reading the pages where the connection runs, keeping what each showed  |
| `packages/automation/src/imports/reconcile.ts`                                                   | Checking the listings a complete read no longer shows                  |
| `packages/automation/src/imports/photo-reads.ts`                                                 | Reading a listing's own page for the photos its list did not show      |
| `packages/imports/src/photo-fill.ts`                                                             | Adding those photos to the item an import made from that listing       |
| `packages/automation/src/categories.ts` (`importedCategory`)                                     | A marketplace category in Listora's canonical vocabulary               |
| `packages/imports`                                                                               | Starting an import, settling each listing, the match, photos, answers  |
| `packages/db/src/listing-client-code.ts`, and `owner.ts`, `clients.ts` in `packages/imports/src` | The client code a listing carries, and whose its item is               |
| `packages/imports/src/match.ts`, `apply.ts`, `sold.ts`                                           | One garment, one item: the match, where an item stands, a sold listing |
| `packages/imports/src/question-words.ts`, `summary.ts`                                           | The words under each item of a question, and the import's result       |
| `packages/imports/src/sort-existing.ts`                                                          | The one sort of the items imported before client codes were read       |
| `packages/imports/src/doubles.ts`, `double-pairs.ts`                                             | Second copies: the one look, the question, and the seller's answer     |
| `apps/admin/src/import-doubles.ts`                                                               | Measuring whether imports made second items of one garment, in counts  |
| `apps/admin/src/import-ties.ts`                                                                  | Measuring what ties an imported item to a listing held with no shop id |
| `packages/imports/src/posts-not-up.ts`                                                           | The posts to a shop that did not go up, and the items a listing may be |
| `apps/admin/src/import-posts.ts`                                                                 | Measuring what the tie of a post that did not go up would ask          |
| `apps/api/src/imports/`                                                                          | The import endpoints                                                   |
| `apps/worker/src/features/listing-imports.ts`                                                    | The worker's `listing_import_apply` job                                |
| `ImportFeature` (iOS)                                                                            | Settings > Import your listings, and the questions screen              |

Imports are offered only from marketplaces whose imports passed live (Depop and Mercari today,
[verified-features.md](verified-features.md)), and from Poshmark, by the owner's decision ahead
of its live import of a closet with listings; Vinted's is built and offered only in Test mode
until its live import. Starting one elsewhere is refused.

## How it works

1. **Starting** (`startListingImport`, `POST /v1/imports`): only on a marketplace linked by
   signing in (an automation connection that works), one import at a time per marketplace.
   eBay is not offered yet: Seller Hub's rows carry no photos or details. **Linking starts one**
   (`linkMarketplaceSession`, after the session check and the first sale check on the phone), so
   a seller's listings for sale come in with their sales history without a tap; and every sync
   starts another ([sync.md](sync.md)), the first when the marketplace was linked before this.
   While the app stays open, the worker starts one every 10 to 15 minutes where the seller's
   run limits, and on Depop and Poshmark the hour's and the day's pages, leave room for it
   ([sync.md](sync.md#while-the-app-stays-open)).
2. **Reading** (automation `imports/`): one page per call, where the connection runs: on the
   seller's iPhone as `listing_import` phone work (behind routine changes), or in the cloud as
   the browser runner's `automation_listing_import` task. On Depop and Poshmark the whole read
   is one visit: its first page takes the pause between sessions and one of the seller's runs
   like any run, and each later page follows after a pause (5 to 20 seconds on Depop, 4 to 8
   on Poshmark), with no run
   of its own ([sync.md](sync.md#a-read-of-the-listings-is-one-visit)). On Mercari each page is
   a session and a run of its own. Each page is the marketplace's own list of the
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
     the cover photo, brand, size, condition code, and department, category, and subcategory,
     then the own page of each listing Listora doesn't have, for the photos the closet's list
     does not show ([Photos the list does not show](#photos-the-list-does-not-show)).
   - **Mercari**: the active listings tab, then each listing's page, whose data (an Apollo cache:
     `ItemDetail` and the records its `__ref`s name) holds its photos, brand, size, condition,
     and category path (read on the owner's account, 2026-10-27).
   - **Vinted**: the seller's wardrobe from Vinted's web API (96 a page, newest first; the member
     from `/api/v2/users/current`), then each listing for sale's own item read for its
     description, `catalog_id`, and colours. A listing the seller hid, a draft, and a sold one
     are not for sale; one reserved for a buyer is. Until Vinted's taxonomy snapshot exists (M2),
     an imported item has no category ([vinted.md](vinted.md)). Every page read on Vinted waits
     at least 30 seconds, so a call reads three new listings and the next goes on in the same
     wardrobe page (the cursor `1#3`, [vinted.md](vinted.md#pace)).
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
   - `imported`: a new item, with the listing's photos: the client's whose code the listing
     carries, with that code, else the seller's own ([Client codes](#client-codes));
   - `needs_you`: a question for the seller (below);
   - `failed`: its photos could not be fetched ("Import again to try again"), or it was read
     from the list as one Listora had and its item was deleted before it settled ("Import again
     to bring it back"): the list's record has too little to import it from.
     An imported or merged listing is `active` on its marketplace as the import read it: that read
     through the seller's session is its read-back (`last_verified_at`, `remote_snapshot`,
     `remote_revision`), so it shows as "For sale (confirmed by Depop)" and its item is `listed`
     (`syncItemListedStatus`). From then on it is an ordinary listing: price changes, ends, and
     relists go through the operation engine.
5. **The match** (`match.ts`, pure). A listing can become a listing of an item the seller still
   has for sale that has no live listing on that marketplace, or whose listing there left the
   shop ([One garment, one item](#one-garment-one-item)).
   - By the **SKU line**: a listing whose text ends with Listora's `SKU: AJ-000184` names the
     item with that SKU, or the item another listing with that line belongs to.
   - By the **client code**: a listing that carries a client's code is the item with that code.
     This is how stock the seller listed on two marketplaces by hand becomes one item: the
     same code on both, whatever the two listings look like. The item's code is the one the
     seller set on it, else the one code its own listings carry in their stored text
     (`candidateCode`). It comes before title and photos and overrules them: a listing with a
     code is never added to an item the seller set another code on, however alike they look
     (two of the same shirt from two clients stay two items). A listing without a code is
     still matched by title and photos as before, to any item.
   - By **title and photos**: titles alike (the share of telling words they have in common) and
     photos alike (the closest pair's perceptual-hash distance, 64 bits). It is the same item
     only when both say so (the same photo and a close title, or a nearly identical title and
     photos that look alike) and the brands don't differ, for exactly one item.
   - **Ask when unsure**: two such items, or one that only the photo or only the title points to,
     become a question with the closest three, best first. Nothing is merged below that bar.
     Nor on looks alone when the listing carries a code and the item's own listings carry
     another: that too is a question ([One garment, one item](#one-garment-one-item)).
   - **Ask when near**: two shops show one photograph differently (Depop square, Poshmark
     upright), so the hash of the whole frame lands past the bar for alike photos even for the
     same picture. A listing whose title names the same thing as an item's (half of their
     telling words) and whose closest photo is within 18 bits of one of the item's is a
     question too, "The title and a photo are close", never a join, and not when the brands
     differ. The bars are the measured ones ([Measuring doubles](#measuring-doubles)): on a
     seller's two shops, second copies sat there more often than different garments do.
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

## Client codes

A client's item has a code the seller can read, the client's letters and a number: `JR001`
([clients.md](clients.md#codes)). The seller writes it into the listing's text on the
marketplace, on a line of its own under the text or under the hashtags, and Listora's own
scripts end a client's listing with `SKU: JR044`.

### Reading the code

`listingClientCode` (`listing-client-code.ts` in `@listora/db`, pure) reads it from the columns the listing is stored
with: its title, its text, and the SKU its SKU line names. A code is the letters and number
exactly as Listora stores them (2 to 4 letters; three digits, or four to six without a leading
zero), in either letter case. It is never made to fit: `JR44` and `JR-044` are not codes here,
because the item keeps the code its listing shows, unchanged.

Letters and digits also spell things that are no code: a maker's style number (`GZ5896`), a
model (`ZX750`), a season (`SS2019`). So the shape alone never decides. A code counts only in
the places a seller puts one:

1. **Listora's own line**, `SKU: JR044`.
2. **A line of its own** in the text: the code and nothing else, apart from a label in front
   (`SKU`, `Code`, `Item code`, `Client code`), marks around it (`(JR001)`, `JR001.`), and
   hashtags on the same line.
3. **Set apart in the title** (on Depop, whose listings have no title, the first line): the
   whole title, its first or last word in brackets, or its first or last word with a separator
   between it and the rest (`JR001 - Levi's 501 jeans`, `Levi's 501 jeans | JR001`). The title
   is read only when the text has no code line.

Anywhere else it is ordinary text: inside a sentence, as a bare word of a title, as a hashtag
(`#JR001`), as a size (`XL2`, `PO2`, `US10`), a measurement (`PTP 21`), or part of a longer
word (`DD1391-100`). A listing that carries two different codes names no item, and none is
read. `client-code.test.ts` holds the golden cases both ways.

Not read: a code the seller wrote inside a sentence or as a bare word of a title. Such an item
arrives as the seller's own, and the seller moves it to its client by hand.

### Whose the item is

`ownerByCode` (`owner.ts`) decides it when an item is made, in the transaction that makes it:

- **A code**: the item is the client's whose letters the code has, with exactly that code. The
  client's next code follows the highest one its items have
  ([clients.md](clients.md#the-next-code)), so a code Listora gives out later never repeats
  one an item took from its listing.
- **No client with those letters**: the import makes one (`clientForLetters` in `clients.ts`).
  It has only what the code says of it: the letters, which also stand in for its name until
  the seller says who it is (`details_needed`, `Client.needsDetails`). Listora never guesses a
  name. It takes the account's next number and the color the fewest clients have, like a
  client the seller adds. An account that already has its 200 clients gets no more: the item
  is then the seller's own.
- **No code**: the item is the seller's own, with no code.
- **A code another item has** is never given twice, since a code names one item, and a
  listing that carries it is never a new item by itself: the seller is asked whether it is
  that item ([One garment, one item](#one-garment-one-item)). When she says it is a different
  item (two listings of one marketplace that carry one code, or a listing still for sale whose
  code is on an item that sold), both are kept, not merged and not renumbered: the first has
  the code, the second is the same client's with no code. An item of a client without a code
  leads that client's page, Everyone, and Check codes, as one that needs the seller
  ([clients.md](clients.md#the-screens)), and its history line says which code its listing
  carries (`codeTaken`). The one item that is made without asking is one whose code is on an
  archived item.
- **Sold items** made for the sales history (`createSoldItem`) are sorted the same way, and so
  are the ones made of a listing the seller marked as sold by hand
  ([sales.md](sales.md#sold-outside-the-marketplace)).

### What an import never changes

What the seller set up stays as it is. An import decides whose an item is only when it makes
the item; it never changes one Listora already has:

- **Her clients.** A code whose letters a client of hers has uses that client: never a second
  one, and nothing of the client changes. Its next code follows the highest code its items
  have, the imported one included.
- **Her sorting and her codes.** An item she sorted to a client or to her own stock, and a code
  she typed, are never moved, replaced, or cleared: not when its listing is read again
  (whatever its text says by then), not when a listing of it on another marketplace joins it
  (by its code, its title and photos, or her answer to a question), and not by the one sort of
  earlier items, which reads only items still under "To sort". A listing that joins an item
  leaves the item's owner and code alone even when the listing carries a code and the item has
  none: she moves that one herself.
- **Her listings.** A listing Listora already has is that listing, however often it is read:
  it settles as `already_listed` and is never added again as a new item.
- **A code she typed** stays on her item when a new listing carries the same code: she is
  asked whether it is that item, and a new item she says is another is the same client's and
  waits without a code.
- **Her item when a listing joins it.** A join adds the listing's row and one history line,
  and changes nothing else: not the client, the code, the price, the title, the text, or the
  photos ([One garment, one item](#one-garment-one-item)). That holds for a listing she marked
  as sold by hand too, and one Listora already has under its id is never touched by that read.

`seller-setup.int.test.ts` and the API's `client-codes.int.test.ts` hold each of these, the
second through the app's own routes (`createClient`, `setItemsOwner`, `setItemClientCode`).

Every change takes the client's row lock first, then the item's, the order every change of an
item's owner takes them. The history lines (`item.imported`, `item.owner_changed`) name a
client by number only.

### From when a client's sales count

A sale counts for a client only when it sold at or after the moment the client's sales count
from ([consignment.md](consignment.md#from-when-a-clients-sales-count)). A client the seller
adds counts from the moment she added it. A client the import makes counts from the **start of
the month it is made in, in the seller's time zone** (`monthStartIn` in `@listora/shared`):
that month's sales of its items count for it, and every earlier month stays the seller's own,
as it was settled before Listora knew the client. `client.sales_count_from` is that moment and
`client.sales_count_from_day` its day; the client's page says it in the server's words
(`Client.salesNote`): "This client's sales count from December 1, 2026. Earlier sales stay
yours." The day the client was added (`created_at`) is the day the import made it.

The seller's time zone is the one the app reports with the Today screen
(`today_summary_setting.time_zone`, [today.md](today.md)), the zone Today counts the seller's
day in; UTC for an account that has reported none. A client that already exists keeps what it
has, whoever added it and whatever is imported later: the import sets a day only on a client
it makes.

### Items imported before

Before this, every imported item waited under "To sort". Those are sorted once, by the worker's
`imported_item_sort` job (`sort-existing.ts`):

- **Which accounts.** Migration `20261216053717_imported_client_codes` writes a row in
  `imported_item_sort` for every account that has items under "To sort" when it runs. The
  worker queues the job at every start; the job does the accounts whose row is not finished
  and nothing once none is. An account made later has no row and is never sorted this way.
- **Which items.** Only items still under "To sort", by the text of their own listings as the
  import stored it. No listing with a code: the seller's own. One code: the client's with those
  letters, with that code (or with none, when another item has it). Different codes on its
  listings: it stays under "To sort", where the seller sees it. An item the seller has sorted
  is not unsorted any more, so it is never read, and neither is a code the seller typed. A
  draft of the item that was never posted follows its new code
  ([clients.md](clients.md#the-code-in-a-listing)).
- **Safe to run twice.** Each item is sorted in a transaction of its own that also counts it
  on the account's row, under the account's import lock. A run that stops half way is picked
  up by the next one, and no item is counted twice.
- **What it did.** `imported_item_sort` holds the counts per account (`clients_made`,
  `to_clients`, `codes_taken`, `to_own`, `left_unsorted`, `finished_at`), and the worker logs
  one line per account, `imported_items_sorted`, with the same counts and the account's id.
  Neither holds an item, a code, or a client.

## Photos the list does not show

Poshmark's closet list shows only each listing's cover photo. The reader was written from a
public category page, whose records carry the cover and the others (`cover_shot`, `pictures`),
and the fake closet was made the same. The first import of a real closet with listings
(2026-12-16) brought one photo for each of its 62 listings (48 for sale, 14 sold), where the
listings have several: an item with one photo looks thin, cannot be posted elsewhere with its
real photos, and compares badly with the same garment on another shop. A listing's own page
shows every photo it has. (That the closet's records carry no others is read from that import's
result, not from a record: no recording of a real closet with listings exists yet. The reader
takes the others from a list record that does carry them, so it is right either way.)

**New listings: in the import's own visit.** The `listings` script reads the closet page, and
then the own page of each listing that Listora doesn't have (`held`) and whose list record
shows no more than a cover (`showsOnlyCover`), the way Mercari's reads each listing's page.
What it returns of such a listing is its page's record: every photo, cover first, in the
listing's order, so the item is made with all of them and the match compares all of them.

- **A bounded number per call**: at most 20 own pages (`MAX_OWN_PAGES_PER_CALL`), so a call
  stays well inside its five minutes on a slow connection. A call that stops there returns the
  listings read so far and a cursor that goes on in the same closet page (`<max_id>#<index>`),
  so a closet page of 48 new listings is three calls, and a closet Listora already has is one
  call per closet page, as before, with no listing's page read.
- **One listing's page never ends the import.** A page whose data Listora can't read, or that
  shows no listing yet (Poshmark's did for minutes after a change), leaves that listing to
  import as the list shows it, with its cover; a later read gets the rest (below). One that
  shows it sold, ended, or deleted since the list was read is left out. A check or a sign-in
  page still stops the read, as on any page.
- The page's answer names the listings it read on their own pages (`ListingsPage.ownPages`),
  and each such listing's entry says so (`ownPage` in `listing_import_entry.listing`).

**Items made from the list alone: a read of their listings' pages, once.** Every item imported
before this, every sold item a sale check makes from the sold list (the sale check stays one
read of that list), and an item whose page could not be read at the time has one photo. Each
such listing's own page is read once on the seller's device, and the worker adds the photos it
shows (`imports/photo-reads.ts`, `photo-fill.ts`):

- **Which listings.** Those of a linked shop whose item an import made from that very listing
  (`item.imported` in its history, with the listing's marketplace and id), that still has
  exactly one photo, is not archived, and was not read on its own page by its import. A listing
  that joined an item the seller already had is never one of them.
- **When.** After the last page of each import (every sync, and every 10 to 15 minutes while
  the app stays open), a visit is asked for when any such listing is due: `listing_photos`
  phone work, one per connection, behind everything else that waits for the device (priority
  20; an import's pages and checks are 10, the seller's own changes and sale checks go before
  those). One visit reads at most 6 listings' pages (`MAX_PHOTO_READS`), about half a minute,
  and the next is asked for five minutes later (`PHOTO_READ_GAP_MS`) while any is still due. So
  a closet of 62 such items is 11 visits, about an hour of the app being open, or a few syncs.
- **Room.** A visit is one of the seller's runs, counted like an import's page (`import`:
  inside the run limits, and never in the part kept for the delist after a sale,
  [sync.md](sync.md#room-for-the-delist-after-a-sale)). It also runs only where the hour and
  the day still have the room the open app's own reads may use with their sale checks' room
  left (`openAppReadsThatFit`, as one page of a read of the listings): otherwise it waits five
  minutes and asks again. It never takes a sale check's place.
- **How.** The `listings` script again, with the listings named (`only`): the scripts' own
  `listingPages` reads each one's page, for sale or sold, and answers what each shows and which
  pages it read (`ownPages`). It is the `listings` script, so an app that knows its scripts by
  name runs it as a read, on a read-only shop too. Every request is a GET.
- **What is recorded.** A page that was read is never read for photos again
  (`marketplace_listing.photos_read_at`), whether it showed more photos, only the cover, or no
  listing any more (deleted). When it showed more than the cover, the worker's
  `listing_photo_fill` job gets them. A page that could not be read, or showed no listing
  without saying what became of it, is tried again a day later at the soonest
  (`photos_tried_at`, `PHOTO_RETRY_AFTER_MS`), behind the ones never tried. A visit a check or
  a signed-out session stopped marks its listings tried the same way.
- **Scripts older than the read** (an app that has not yet taken the server's runtime, which
  it does once per opening) run `listings` as they know it and answer a page of the list,
  which names no page read. Then nothing is marked, and the visit is asked for again after
  the next import.
- **Adding the photos** (`fillListingPhotos`). The job fetches the listing's photos from the
  marketplace's image CDN like an import's and adds the ones the item lacks, after the photo it
  has, in the listing's order, each processed like any photo. A listing for sale's item gets as
  many as an import takes (16), a sold listing's as many as a sold item keeps (4). When the
  image host does not give the cover, nothing is added and the page is read again later.

### What it never changes

The seller's setup stays as it is. The job only ever adds photos, and only to an item that is
still exactly as the import left it. It checks again under the account's import lock, with the
item's row locked:

- **An item she had before the listing joined it** keeps its own photos, in its order: it was
  not made from that listing, so it is never read for and never added to.
- **An item whose photos she changed** is left alone: one whose single photo is no longer the
  listing's cover (she replaced it), and one with more or fewer than one photo (she added or
  removed one). The cover is compared by its file, else by its perceptual hash.
- **No photo is replaced, moved, or removed.** The photo the item has stays the same row at
  the same place, and the others follow it.
- **Nothing else of the item changes**: not its client, code, price, title, text, or status,
  and its history gets no line. Nothing on the marketplace changes.
- It is safe to run twice: the second run finds an item with more than one photo and adds
  nothing.

**Vinted.** An import reads each new Vinted listing's own record, which shows every photo, and
says so (`ownPages`), so no listing for sale is read a second time. A sold item is made from
its order's record, and no real Vinted order has been read yet to say whether that shows every
photo; so Vinted is among the marketplaces read this way (`LIST_SHOWS_COVER_ONLY`), and a sold
item that came in with one photo has its listing's own record read once, five listings a visit
(`maxPhotoReads`, one call at Vinted's pace).

An imported Poshmark item therefore carries several photo hashes (`photo.phash`, cover first)
where it carried one, which is what the match and the doubles measure compare.

**The installed app needs no update.** The device runs the scripts the server hands it
(`getPhoneRuntime`), `listings` is a script every build runs as a read, and a run's purpose is
a string (its sync line reads "Working on Poshmark..." during a visit). An app that still runs
an older runtime gets the new one the next time it opens.

## A listing she changed on the shop

A listing Listora already holds settles as already listed when her listings are read again,
and the read is its read-back: its price, its address, and what the shop showed are kept
(`refreshHeldListing` in `packages/imports/src/apply.ts`). Its words follow the shop too. When
the seller changed the listing's title, its text, or the code line at the end of its text in
the shop's own app, what Listora stores for the listing is what the shop shows now:

- **The title and the text** are taken when what Listora stored was what the shop showed at
  the last read (`lastShownText`, from the kept read) and the shop shows something else now. A
  title or text Listora stores differently from what the shop showed is Listora's own, the
  words it posts the listing with, and stays.
- **The code line** (`external_sku`, [clients.md](clients.md#the-code-in-a-listing)) is the
  line the text shows now, whatever Listora stored: the scripts find the listing by the line
  that is on the shop, and a code line she corrected no longer holds the old code, which is
  then free for the client's next item. On Depop, where the line is part of the text, a text
  without a line has none. On Poshmark a text without a line says nothing, since Listora keeps
  its own reference in Poshmark's SKU field, which no list shows: the stored line is taken out
  only when the text showed it at the last read.
- **Only what the read shows.** A list that shows no text (`fromList` with no description)
  changes neither the text nor the line. On Vinted a listing Listora holds is read from the
  wardrobe's list, and its text is never taken from there, whatever the list's record carries
  (`fromWardrobe`, vinted/scripts.ts): a list that showed only a part of the text would
  otherwise replace the stored text and cut her code line off. So on Vinted a held listing's
  title and price follow the shop, and its text and code line stay as its own record showed
  them when it came in ([vinted.md](vinted.md#what-a-sellers-vinted-brings-in)).
- **Never over her own change.** A listing with a change of hers that has not reached the shop
  yet (`desired_version` ahead of `applied_version`), with a change under way, or with a newer
  read, is left as it is, as for the price.
- **Only the listing's row.** Nothing of the item changes: not its title, its text, its owner,
  or its code. The item's history gets a `listing.changed_on_shop` line that names which of the
  three changed, and no words.

### A listing Listora holds without its id

A listing the seller posted on a shop by hand and confirmed is `active` in Listora with no
id on the shop (Listora never got one): it says its item is for sale there, and names no
listing. The shop's listing for it is then read
as one Listora does not have. Before any matching, the read listing is set against those rows
(`heldWithoutShopId` in `apply.ts`): one whose own stored code is the code the read listing
shows, **however the shop writes it** (the `SKU:` line that ends its text, a code on a line of
its own, a code set apart in the title); or, when no held listing stores that code, the held
listing of the item that has the code now. Several held listings can store one code (one went
up under it and its item was given another code since, while another item took the code and
went up under it too): then the shop's text says which it is, when it is the text exactly one
of them holds (`sameWords`: the same words, lines that are only a code left out), and
otherwise the seller is asked, with those items as the candidates. A held listing that still
stores a code its item no longer has heals at the next read of its shop's listing: it takes
the shop's id and the code line the shop shows now, or none.

A shop text that shows no code names a held listing by its **words** (`words.ts`): a listing
she posts by hand from Listora's own words has those words on the shop. The held listing with
the very same words (lines that are only a code and the spacing left out) is it, when there is
exactly one. Two with the same words, or one whose words are only nearly the same (she added a
sentence on the shop), are hers to tell: she is asked, and nothing is guessed. Without this,
every listing she posted by hand came in as a second item at the next read of the shop, since
the match never looks at an item that already has a listing there.

- **Exactly one**: the read listing is that listing. The row takes the shop's id and the
  import's connection and is read as any listing Listora holds (its price, its address, the
  code line its text shows now), and the entry settles as already listed
  (`recogniseHeldListing`). No second listing, never a second item, and nothing of the item
  changes: its title, text, owner, and code stay. The item's history gets a
  `listing.recognised` line that says how (`code_line` or `item_code`).
- **More than one** (the line is on one held listing and the code on another's item, or two
  held listings carry one line): the seller is asked, with those items as the candidates. Her
  "same item" gives the held listing of the item she names the shop's id.
- Only a row that could be that listing: `active` or `unknown`, of an item she still has for
  sale, of no shop or of the import's own, never one from a shop that was unlinked, with no
  change under way. A sold item's listing stays with the rules for a garment that sold.

**A second copy that was already made.** Until 2026-12-17 the held listing's stored code was
only set against a `SKU:` line, so a shop listing that showed the code on a line of its own
came in as a new item with that code, next to the item it is of. Such a pair is not joined by
anything but her answer: when the new item's listing is read again, and its item was made by
an import (never one she made herself, whatever code she typed on it), and a held listing
with no shop id of another item on that shop stores its code (for the same client) or holds
the words of its listing (the very words, or nearly),
the two become an open pair (`pairWithHeldListing` in `double-pairs.ts`) and the import asks
its existing question, once per pair. "It is that item" makes them one
([Second copies](#second-copies)): the item she had keeps everything, the second copy is
archived without its code, and the held record with no id is closed in favour of the listing
with the shop's id. A sale already recorded on the second copy is the garment's: it becomes a
sale of the item she had, which is sold from then on, so it counts for that item and its
client; a listing of that item still for sale elsewhere becomes a task for her, and nothing is
ended. Only when both have a sale that stands does each sale stay on its own item, and the
answer is refused in words. "It's a different item" leaves both, and is never asked again. Nothing
runs by itself and nothing on a shop changes.

**What the question says under her item.** The record Listora holds without an id is no
listing of its own on the shop: the question's listing may be that very listing. So under an
item whose listing there is such a record, both questions (a new shop listing, and a second
copy) say that she posted the item there herself, that this may be that listing, and to tap
the item if it is (`held` in `question-words.ts`); never that the item already has a listing
there, which would tell her to answer "It's a different item" or "Don't import".

**A copy she reworded on the shop.** Measured on one seller's shop (2026-12-18, `import-ties`):
of 16 second copies, 15 had nearly the words of exactly one held listing and none of two; one
had other words and another price on the shop, and one held listing was left over. So when no
code and no words tie a second copy to a held listing, it is still asked about a held listing
in one case (`leftOver` in `double-pairs.ts`): that held listing is the only one of the shop
that no listing with its id on the shop has the words of (the very words, or nearly), the
copy came into Listora between a day before she confirmed posting it by hand and a week
after, and the two texts share at least half their words. With two held listings left over nobody is asked:
half the words ties nothing by itself, since a seller's listings often share that much. This
only ever asks. What settles a new shop listing with no question stays the very words of
exactly one held listing.

**One copy only.** A held listing is one listing on the shop, so the left-over held listing is
asked about for one copy: of the shop's listings that the rule above would ask about it, the
one that came into Listora nearest her confirming. Measured on the same shop (2026-12-21,
`import-ties`): a garment she listed on the shop two and a half days later shared half the
words and came in within the week, and was asked about the same held listing as the copy
that had come in within the hour. A later one is asked only once she has said the nearer one
is a different item; two that came in equally near are not asked. A question that was already
open stays until she answers it: nothing is closed or rewritten.

Tests: `apply.int.test.ts` ("recognises a listing Listora holds without its id on the shop",
"her sequence: a shop listing that shows the code its held listing went up under", "asks her
about a second copy that was already made of a held listing", "asks about a second copy she
reworded on the shop only when one held listing is left over", "a held listing that is left
over is asked about for one copy only")
and, through the phone runtime on the fake Depop,
`apps/worker/src/one-garment-shops.int.test.ts` ("recognises a Depop listing Listora holds
without its id on the shop"), both with her items and clients compared whole.

### A post that did not go up

When Listora's own post of an item to a shop fails, or goes to her to post by hand and she
never confirms it, the item has a draft record on that shop and no listing there
([Measuring posts that did not go up](#measuring-posts-that-did-not-go-up)). A seller who
then posts the garment on the shop herself would have it twice: nothing in the shop's listing
names the item, and the draft record counts as a listing of the item's own. So the post itself
is the tie (`posts-not-up.ts`), and it only ever asks:

- **At its first read**, a listing that would become a new item, and that came into Listora
  after she asked for such a post and within a week of its last try, becomes the import's
  question instead (`decide` in `apply.ts`), with the items of those posts under it: the
  three nearest in time at most. No second item is made.
- **A second copy that already came in** is asked about the same way where its listing is
  next read (`pairWithHeldListing` in `double-pairs.ts`), as a pair with the reason `post`,
  when no code and no words tie it to a held listing.

An item is never offered when its record on the shop got its listing some other way (she
linked it, a retry went up), when a post of it is under way or she canceled it, when it and
the listing carry two different codes, when it was made after the listing's own item, or
when she already said the listing is a different item than it. A listing she said is an item
of its own is never asked about again, by this or by the words of a held listing
(`importMadeItem`, and the held check in `decide`, which a "different item" answer now passes).

Under each item the question says that Listora's post of it did not go up and to tap it if
she posted it herself and this is it (`not_up` in `question-words.ts`). **"It is that item"**
makes the shop's listing the item's listing (`withdrawPostNotUp`): the post is withdrawn for
good (`withdrawOperation` in @listora/operations: it can never be retried, unless she undoes her
answer, [shop-removal.md](shop-removal.md#what-undoing-puts-back), and a task that
waited for her is closed), the draft record is closed, and for a second copy the copy is
archived as ever ([Second copies](#second-copies)). Nothing is posted, ended, or changed on a
shop. **"It's a different item"** leaves the post and its record as they were. Nothing is
joined, hidden, or changed without her answer.

Tests: `apply.int.test.ts` ("a post that did not go up: the listing she then posted
herself"), with her item, its record, its post and its task compared whole before her tap;
`posts-not-up.test.ts`; `question-words.test.ts`; `packages/operations/src/assisted.int.test.ts`
("withdraws a step that waits for the user, or that failed, for good").

Tests: `apply.int.test.ts` ("takes the title, text, and code line she changed on the shop",
"keeps the code Listora holds in Poshmark's own SKU field") and, through the phone runtime on
the fake Depop and Poshmark, `apps/worker/src/one-garment-shops.int.test.ts` ("takes a code
line she corrected in the shops' own apps"), which also compares her items and clients before
and after and checks that neither shop was written.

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
  the marketplace kept as sold; that sale's own "Put it back for sale?" asks the seller).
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

A listing the seller relisted by hand joins its item once this check has read the old
listing's own page as gone ([One garment, one item](#one-garment-one-item)); until then the
new listing is not imported.

## One garment, one item

A garment the seller already has in Listora stays one item, whatever she does with its
listings by hand: lists it on a second marketplace, relists it, leaves a listing up after it
sold elsewhere. An import never makes a second item of a garment whose code Listora knows
without asking her, and a join never changes anything she set on the item. `apply.ts` loads
every item of the account that is not archived, with where it stands on the import's
marketplace (`CandidateStanding`):

| The item                                                   | Standing       | A listing that matches it                           |
| ---------------------------------------------------------- | -------------- | --------------------------------------------------- |
| For sale, no live listing there                            | `free`         | joins it                                            |
| For sale, its listing there not shown by the import's read | `unseen`       | waits: for the rest of the read, then for the check |
| For sale, its listing there still up                       | `listed_there` | by its code: a question. By its looks: no match     |
| Sold or shipped                                            | `sold`         | by its code: a question. By its looks: no match     |

1. **Her code in a listing she already has.** The code that names an item is the one she set
   on it, else the one code its own listings carry in the text Listora stored (the same reader
   and rules, `client-code.ts`). An item she moved to its client by hand without typing its
   code is found by the code its Depop listing shows. That code is a key only: it finds the
   item and is never written onto it. A code she typed wins over the same code in another
   item's listing text. An item whose listings carry two different codes is named by neither.
   **Two different codes never join on looks.** A listing that carries a code and looks like
   an item whose own listings carry another code (and that has none set) is two garments or a
   typing slip, and only the seller knows which: a question, whose words name both codes ("It
   looks the same, but this item's listing says JR203 and this one TW203"). A wrong join would end one
   garment's listing when the other sells.
2. **A listing relisted by hand.** A new listing on a marketplace that matches an item (its
   code, or the same text and photo) whose listing there the import's read did not show may
   be that item, relisted, or a second listing of it. An absence decides neither, and no
   listing is ever marked ended because the list no longer shows it. The new listing waits:
   - while the pages are still being read, it stays `pending`, since a later page may show the
     old listing;
   - once the read is over, it is not imported, with why ("This may be a listing you relisted.
     Listora is checking whether the old Depop listing is gone, and brings this one in with
     the next import.", or after a read that stopped early, "Listora couldn't read all of your
     Depop listings this time, so it can't tell yet whether this is a listing you relisted.
     Import again to bring it in."), and counts among the import's "couldn't be imported";
   - the listing check then reads the old listing's own page
     ([Listings that left the shop](#listings-that-left-the-shop)). Read as gone (ended, or
     sold), the item has no live listing there any more, and the next import joins the new
     listing to it like any other. Read as still for sale, the two are two listings of one
     shop (case 4). Not found without the marketplace saying it is gone, it is read again
     later, and the new listing keeps waiting.
3. **A listing for sale whose code is on an item that sold or shipped** (it sold on one
   marketplace while the other's listing is still up). Not a new item, and nothing is ended by
   itself: a question. "It is that item" adds the listing to the sold item and ends nothing:
   the listing stays for sale, and a task asks her whether to end it; only her tap on that
   task ends it ([shop-removal.md](shop-removal.md#still-for-sale-the-task)). Never a task
   for a listing on a read-only connection, nor for an item from one
   ([read-only.md](read-only.md)): the listing then joins and stays as it is, for the seller
   to end. "It's a different item" makes a new item.
4. **A listing whose code is on an item with a live listing on that same marketplace** (two
   listings, one code, both shown by the read): a question, never a new item by itself. An
   item has one listing per marketplace, so "it is that item" is refused in plain words ("That
   item already has a Depop listing that is still for sale, and an item can have only one Depop
   listing. If this is a second listing of the same garment, tap Don't import. If it is another
   garment, tap It's a different item.").
5. **A sold listing a sale check found** (`sold.ts`, [sales.md](sales.md)) whose text carries
   the code of an item she still has for sale: it sold on this marketplace while the item's
   other listing is still up. Before, it became a second, sold item. With a code the match is
   exact, so no second item is made and nothing is ended by itself: the order waits (its event
   stays unfinished) and the seller is asked, as a question of the connection's newest import
   (`listing_import_entry.sale_event_id`). Open questions of this kind move to each new import
   of that connection, since the app shows the newest import's questions; a sale found before
   any import of its connection waits without a question and is asked about when the first
   import starts (`adoptSaleQuestions`). "It is that item": the sale is recorded on the item
   (its price, fees, and day are the sale's). Its other listings are not ended by her answer:
   each gets a task that asks her whether to end it, also for a sale from the sales history
   (`delistOthers`, [shop-removal.md](shop-removal.md#certainly-one-garment)); a sale on a
   read-only account asks and ends nothing, as always. "It's a
   different item": a sold item of its own, as before. "Don't import": the sale is left out.
   **With no code**, a sold listing joins nothing by itself either, and makes no second item
   of a garment she has: when it looks like an item of hers by the match's own rules (the same
   photo under a close title, a nearly identical title, or a title and a photo that are near),
   the order waits and she is asked the same question (`alikeItems`). Only an item the sale
   can be of is offered: one she still has for sale, or a sold one with no sale yet, with no
   listing of its own on that marketplace; an item that holds a sale is another garment, and
   her codes decide before any look does. One that is like nothing she has is a sold item of
   its own at once.
6. **A listing with no code that is alike to nothing she has** is a new item, most likely a
   garment that exists only on that marketplace. It is never unseen: the import's result says
   each kind by its count, "From Poshmark: 5 new items, 12 joined to items you have, 3 need
   your answer, 180 already in Listora" (`importFindings`), and the sync line says the same
   counts ([sync.md](sync.md)).
7. **A listing she marked as sold by hand** (`sold.ts`,
   [sales.md](sales.md#sold-outside-the-marketplace)): it sold somewhere else, so Depop has no
   order of it and Listora never had it. Read once per connection, it is never a sale, and it
   follows the same rule as everything above: a garment Listora has is not made again.
   - Listora has that listing: nothing changes.
   - Its code names an item that sold (the same garment's sale on another marketplace): it
     joins that item, by itself, since nothing can follow from it: no listing is ended, no
     money moves, and the item changes in nothing but the listing's row and a history line.
   - Its code names a sold item with no sale of its own, and a sale by that code arrives later
     (her Poshmark closet is read after her Depop shop): the sale is recorded on that item.
   - Its code names an item she still has for sale: a question, whose words say what the
     listing is and what choosing the item does ("You marked this Depop listing as sold. Choose
     it if this is the same garment, and Listora asks you where it sold."). "It is that item"
     adds the listing, which then says sold with no sale: Today asks where it sold
     ([Listings that left the shop](#listings-that-left-the-shop)). With no import of that shop
     yet to carry the question, it waits and is asked with the first, like case 5.
   - Its code names an item with a listing on that marketplace already: nothing is made. She
     listed the garment again and marked the earlier listing as sold.
   - No code, or a code no item of hers has: a sold item of its own, with no sale.

Two listings of one marketplace that only look alike, with no code, are still two items when
both are for sale: nothing but a code says they are one garment.

**The installed app needs no update.** The questions are the import's own, in the shape the
app has always decoded (nothing was added to the contract), and the words under each item are
the server's (`candidateWhy`): what points to the item, where it stands, and what choosing it
does. `apps/api/src/imports/one-garment.int.test.ts` holds them against what the build at
commit a4e732bd decodes and draws.

### Second copies

Before the match asked about near listings, a garment listed on two shops by hand could come in
as two items, and one sold on one shop and marked as sold by hand on the other as two sold
items. Nothing says for sure that two such items are one garment, so nothing is joined by
itself: the seller is asked, with the import's own question, and only her answer joins them
(`doubles.ts`).

- **The one look** (the worker's `import_doubles_pass` job, queued at every start). Migration
  `20261216215318_import_doubles` writes a row in `import_double_pass` for every account that
  has an item an import made; each is looked through once, under its import lock, and an
  account made later never is. A second copy can only be an item an import made that nothing
  of the seller's has touched: no change of hers in its history, no answer of hers that it is
  an item of its own, no sale, one listing (for sale, or sold) with nothing under way on it.
  An item she made, sorted, coded, priced, or renamed is never one. Each is set against the
  items she had before it that are on other shops only, with the match's own rules; a pair
  the match would join or ask about becomes an open pair in `import_double`, three at most,
  the closest first. Two items whose codes differ are never a pair. The look changes no item,
  listing, or code, records counts only on its row (`items_checked`, `items_asked`,
  `pairs_asked`), and logs one line per account, `import_doubles_found`, with the same.
- **The question.** While a pair is open, every import of the second copy's shop settles its
  listing as a question instead of "already in Listora" (`apply.ts`), and a listing that is
  sold, which no page shows, is asked about when an import of its shop starts
  (`askSoldDoubles`). So the question is in the newest import, where the app shows it, and
  the sync line counts it. The words under the item she had first say what choosing it does
  and what it does not do (`doubleWhy`): "The title and a photo are close. Listora has this
  Poshmark listing as a separate item. Tap this one if they are one garment, and Listora
  makes them one item. Nothing changes on Poshmark."
- **"It is that item."** The second copy's listing becomes a listing of the item she had
  first, which keeps its client, code, price, title, text, and photos; its offers and tasks go
  with it. The second copy is archived with the status it had (so it never returns to her
  stock), keeps its own details and photos, and gives back the code an import read for it.
  Nothing is ended, hidden, or changed on a shop, whatever the item she names: for a listing
  still for sale for an item that sold, a task asks her whether to end it
  ([shop-removal.md](shop-removal.md#still-for-sale-the-task)). The listing remembers the copy
  it came from, and what the join changed is kept, so she can separate the two again, with
  everything as it was ([shop-removal.md](shop-removal.md#undoing-an-answer)), and the hidden copy says where its
  listing is now instead of "Archived". A listing she marked as sold that joins an item with a
  sale is explained by that sale, so Today asks nothing about it.
- **"It's a different item"** (or "Don't import"): both stay as they are, and the pair is
  never asked about again, by any import or any later look.
- **Refused, with nothing changed**: the item she names already has a listing on that shop,
  the second copy's listing sold since she was asked (its sale stays on its own item), or a
  change to that listing is under way.
- **Not asked about by the one look**: a second copy that holds a sale of its own, and one she
  has touched. Two sold items that look alike are asked about apart
  ([below](#two-sold-items-one-garment)).

The installed app needs no update: the question, its fields, and its answers are the import's
own. A near match, and a pair asked about by a post that did not go up, go out with the
contract's reason `photo_and_title`, and the server's words say what it is.

### Two sold items, one garment

A garment that sold on one shop and that she marked as sold by hand on the other is one item where
both listings carry its code ([case 7](#one-garment-one-item)). Where the codes differ, or one is
missing, it came in as two sold items, and as two sales when she had also entered the sale by
hand. Nothing but a code says for sure that two items are one garment, so nothing is joined by its
looks: she is asked (`sold-pairs.ts`).

- **When** (`look-alikes.ts`). These questions can wait, so they stay out of her way: three at most
  are open at a time (`MAX_LOOK_ALIKES`), and none while an import has any other question for her.
  Once every shop's newest import has finished with no question left, the account's sold items are
  set against each other by the match's own rules for a title and photos, whatever their codes say
  (`soldPairs`), and the first three become open pairs in `import_double` (`look_alike`) with the
  import's existing question (`offerLookAlikes`). When another question comes up, from any shop,
  they are taken back (`withdrawLookAlikes`), and come again with an import after she has answered
  it. The look changes no item, listing, or sale.
- **The words** say why she is asked: "They look alike, but this item has TW203 and the Depop
  listing you marked as sold JR203. Tap it if they are one garment, and Listora counts the sale
  once. Nothing changes on your shops."
- **Which of the two she keeps**, and is asked about: the one whose sale she entered by hand, else
  the one she has touched, else the one with the sale, else the older (`keptFirst`).
- **"It is that item"**: one sold item, sold once. The other's listing joins it, and a sale the
  shop reported goes to it with its figures.
- **A sale she entered is never changed**: not its item, place, price, day, or fees. When the
  other item has the shop's own order of the same garment, hers counts and the shop's is **set
  aside** (`setAsideSale`): it is `canceled` as far as every figure goes, names hers
  (`same_as_sale_id`) and the status it goes back to (`set_aside_status`), and is left out of her
  sales. "The sale you entered stays."
- **"It's a different item"**: both stay, and the two are never asked about again.
- **Never asked about**: two shops' orders (two buyers are two sales) and two sales she entered;
  an order still to ship, one of a bundle, and one on a statement she paid; an item with a listing
  still for sale, or with one on the other's shop; and an item she said is one of its own, against
  one that was there when she said so.

Every answer can be undone from the item's page ([shop-removal.md](shop-removal.md#undoing-an-answer)).

### Measuring doubles

Two listings of one garment on two shops, with no code and a title or photos that differ past
the match's bars, come in as two items. Whether that happened in an account, and how often, is
measured, not guessed: `npm run admin -- import-doubles --account <account-id> --since <time>`
(in AWS, `scripts/admin-remote.sh <env> -- import-doubles ...`; `apps/admin/src/import-doubles.ts`).
It reads only, in a read-only transaction, and prints counts only: no title, text, price, code,
or name.

For the items imports made new on each shop since that time (`item.imported` in their history:
from the list of listings for sale, from a sale in the sales history, or from a listing marked
as sold by hand), it counts how many carry a code, how many have no photo to compare, and how
many she already said are a different item. Then, for each one, its nearest among the items on
other shops only, for sale and sold apart (an item with a listing on the same shop is not the
one it doubles: a garment has one listing per shop):

- what the match says of the pair today (`matchListing`): the same by code, the same by title
  and photos, a question, or a new item;
- the closest pair of photos, in bands of bits apart that start with the match's two bars (0-6
  the same photo, 7-12 alike, then 13-18, 19-24, 25+, or none to compare);
- the closest title, in bands of shared words that start with its two bars (80%+, 50-79%,
  then 25-49%, 1-24%, 0%), and the closest text the same way (every word of the title, the
  description, and the listings' text);
- the photo band by the title band at the one item closest by both together.

Two more counts say how to read those. **Different garments**: the other shops' items, each
against the rest of them, which is what chance alone looks like (a seller's photos share a
background, her titles a brand). **The same garment**: the listings that joined an item since
then, by how (her code, title and photos, her answer), each with how alike its title and text
are to its item's. New items that sit where real pairs sit and different garments do not are
likely doubles. The photos' shapes (square, upright, on their side) are counted per group too:
a shop that crops a photo changes its hash. Last it says what the look for
[second copies](#second-copies) found and how her answers stand (second copies still open,
joined, and kept apart, each split into for sale and sold), and the account's totals (items by
status, listings, items on two or more shops), which do not move until she answers.

Measured on one seller's two shops (2026-12-16, 48 new Poshmark items against 180 items on
Depop only): none had a title 80% alike (those had been asked about), 18 had one 50 to 79%
alike, where chance alone gives about 19; but 8 of them also had a photo 13 to 18 bits away,
where chance gives 3 to 4. Every Depop photo was square and every Poshmark photo upright, and
the ten listings she had joined by her answer all had titles 80% alike with photos the hash did
not call alike. Hence the near rule's two bars.

### Measuring ties

A listing she posts by hand from Listora's task leaves Listora
[holding it without its id](#a-listing-listora-holds-without-its-id). What would tie the shop's
own listing to it is measured too, not guessed:
`npm run admin -- import-ties --account <account-id> --since <time>` (in AWS,
`scripts/admin-remote.sh <env> -- import-ties ...`; `apps/admin/src/import-ties.ts`). It reads
only, in a read-only transaction, and prints kinds, counts, and times: never a title, text,
price, code, size, or name.

For each shop it sets every listing whose item an import made since then (and she never made)
against every listing Listora holds there with no shop id, of another item that was there
first, and counts how many find **exactly one** held listing, **none**, and **more than one**,
and how many held listings the ones that found exactly one name between them. It does so for
each tie alone: the very text; the same words with code lines left out, nearly the same words,
and half the words, each against the held listing's own text, its item's text, and its item's
title and text; her code against the held listing's item's code and against the code the held
listing stores; the same price; the same size; the same number of photos; a photo within 6,
12, 18, and 24 bits; and the listing appearing in an import within an hour, a day, and a week
of her confirming the task. Then for two ties together (words, price, size, number of photos,
photos, and time, one of each kind). Before the counts it says what there is to compare at
all: how many held listings have a text of their own, a price, a size, photo fingerprints,
and her confirmation, how many of the imported ones have a text kept, and when an import last
read them. Last it measures what the question the import asks today leaves over: the
imported ones whose words are not (even nearly) those of any held listing's own text, against
the held listings none of the imported ones names, by the same ties alone and two together. A
rule that asks her may use a tie that finds one for most and several for a few; a rule that
settles by itself needs one that never finds several.

### Measuring posts that did not go up

When Listora's own post of an item to a shop fails, or goes to her to post by hand and she
never confirms it, the item keeps a **draft record** on that shop and has no listing there. If
she then posts the garment on the shop herself, nothing ties the shop's listing to the item:
Listora wrote no code and holds no words of it, and the draft record counts as a listing of
the item's own, so the shop's listing can only come in as a new item. Measured on one seller's
shop (2026-12-21, `import-doubles`): two listings that came in a day and a half after two
posts had failed had under half the title of every item on her other shops and no photo
within 12 bits, as close as her unrelated garments are to each other, so no bar of the match
can be lowered to catch them.

What ties them is the post itself (`posts-not-up.ts`). A **post that did not go up** is an
item she still has whose record on the shop is a draft with no id on the shop, none waiting
for a read-back, of no shop that was unlinked, and the newest thing asked of that record is a
post that failed or waits for her (a post under way, one she canceled, and a record that got
its listing some other way are none). A listing **may be** such an item when it came into
Listora after she asked for the post and within a week of its last try (the post's own
history says when; the record's last change once that history is no longer kept), the item
was there before the listing's own, and she has not said the listing is a different item.

`npm run admin -- import-posts --account <account-id> [--marketplace <shop>]` (in AWS,
`scripts/admin-remote.sh <env> -- import-posts ...`; `apps/admin/src/import-posts.ts`) counts
what asking by that tie would do, before any rule asks: per shop, the items with such a post
(failed, or gone to her by hand), when they were asked for and last tried, the listings of
items imports made, how many of those came in after one of the posts, how many of them a code
or words tie to a [held listing](#a-listing-listora-holds-without-its-id) instead, how many
she already answered, for how many she would be asked (and for how many of those a question
is open already), how many items the question would offer, and how many of the items no
listing came in after. It asks the same code a rule would (`afterPostNotUp` in
`double-pairs.ts`), reads only, in a read-only transaction, and prints kinds, counts, and
times: never a title, text, price, code, size, or name. The rule that asks by this tie is
[A post that did not go up](#a-post-that-did-not-go-up).

## Questions

`listListingImportQuestions` lists an import's open questions: the listing (its title, price,
cover photo on the marketplace's CDN, and link) and each item it may be, with why, in the
server's words (`candidateWhy` in `question-words.ts`): what points to the item ("A photo looks
the same", "This listing has this item's code"; both codes when the two differ), and for an item
that sold or whose listing there is still up, where it stands, what choosing it does, and
what it does not do ("This item already sold. Tap it if it's the same garment. The listing
stays for sale: a task asks whether to end it."). An answer never ends anything on a shop,
and "same item" answers are taken one at a time ([shop-removal.md](shop-removal.md)).
An item whose listing there the read did not show is never a question when it is asked
(the listing waits instead); one that comes to stand so later is refused in plain words until
that listing's page was read as gone ("Listora is still checking whether that item's Depop
listing is gone. Sync again in a little while, then answer.").
`answerListingImportQuestion` takes `same_item` (one of the candidates: the listing becomes that
item's listing there), `new_item` (the worker imports it as an item of its own, with its photos,
and matches it no more), or `skip`. An item made by `new_item` is sorted by the code its listing
carries, like any new item; `same_item` leaves the item it joins as it is. A question about a
sold listing takes the same three answers, and the worker's sale job then does what the answer
says ([One garment, one item](#one-garment-one-item)).

## In the app

Settings > **Import your listings** (`ImportFeature`): each of Depop, Poshmark, Mercari, and Vinted
(each where it is on) with
why an import can't start (not linked, one under way), its newest import in the server's words
("Reading your Depop listings on your iPhone... 48 so far", "Importing 12 of 42", then "From
Depop: 39 new items, 3 need your answer"), why it stopped early, and **Answer 3 questions**. Starting runs this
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
- The phone: an import's pages read as one visit (the first page the run, each later one after
  its pause and no run), or one session each where the marketplace does not read a list as one
  visit, read-only, the call naming the listings Listora has so their own pages are not read,
  and a check or a declined sign-in stopping it with the reason, on the first page or a later
  one (`phone/work.int.test.ts`).
- Photos the list does not show. The reader (`poshmark/listing-photos.int.test.ts`, on a fake
  closet whose list shows only covers): each new listing's own page read, 20 per call, going on
  in the same closet page; no page of a listing Listora has, or where the list shows every
  photo; a page that can't be read or shows none yet leaving the listing to import from the
  list; a check stopping the read; and named listings' pages, for sale, sold, and deleted. The
  record's photos on real-shaped records (`poshmark/pages/listing-details.test.ts`), the call
  and its answer from scripts old and new (`adapter/script-call.test.ts`,
  `phone/answers.test.ts`). The job (`packages/imports/src/photo-fill.int.test.ts`): the others
  added after the cover, once; each picture once, within an import's and a sold item's number;
  what the image host does not give; no cover; and her setup, each with a snapshot before and
  after: an item she had before the listing joined it, one whose photo she replaced, one she
  added a photo to, an archived one. As processes
  (`apps/worker/src/poshmark-photos.int.test.ts`): a real worker, the fake shops, and the
  device as the installed app is, running the runtime script the server hands it through the
  app's message handler at the installed build's runtime version. A new listing comes in with
  every photo and its page is read once; the items the closet list alone made (for sale and
  sold) get theirs a few per visit on a read-only shop, with a device on older scripts changing
  nothing first, every item's client, code, price, words, and own photos as they were, and
  nothing read twice; and a visit waits for room, goes after a sync's own reads, and tries an
  unreadable page a day later.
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
- The match, the details and category mapping (with the categories of the owner's own Mercari
  listings), and the API (`apps/api/src/imports/imports.int.test.ts`).
- Client codes: the golden cases of what is and is not a code (`client-code.test.ts`), the
  first of the month in a time zone (`packages/shared/src/zoned-time.test.ts`), and on Postgres
  (`client-codes.int.test.ts`) the client made from a code, the seller's own without one, a
  client the seller already has, one code on two listings of a marketplace, one code on two
  marketplaces, a code against title and photos, an item the seller sorted, importing again,
  two imports at once, a sold item, and the day a made client counts from.
- What the seller set up (`seller-setup.int.test.ts`): a code with the letters of a client she
  has, in an import, a sold item, and the one sort; her sorted items and typed codes through a
  re-read, changed listing text, the same items on another marketplace, a new listing with a
  code she typed, and the one sort; and her listings read three times over.
- One garment, one item (`one-garment.int.test.ts`, on Postgres), each case with a snapshot of
  the item before and after (client, code, price, title, text, photos): the code in a listing
  she already has, a typed code winning, and a look-alike with another code in its own
  listing asking; a relist waiting un-imported while its old listing is only missing from the
  list, joining by its code and by the same text and photo once that listing's page was read
  as gone, asking when the page shows it still for sale, waiting for the rest of the read,
  and adding nothing when the read stopped early; a code on a sold item, asked, joined and ended, and never queued on a read-only connection;
  two listings of one shop with one code; a past sale with the code of an item for sale,
  asked, recorded on the item with its other listing left for sale and a task asked, kept
  apart, left out, on a read-only account, and with no import yet; a past sale with no code
  that looks like an item she has, asked instead of made a second, sold item (by the same
  photo and title, by the title alone, of a sold item with no sale), never asked about an item
  with a listing on that shop or one that holds a sale, her codes deciding before its looks,
  and made at once when it is like nothing she has; and the result's sentence. The code
  key and each question's words are unit tests (`match.test.ts`, `question-words.test.ts`).
- As processes, both shops (`apps/worker/src/one-garment-shops.int.test.ts`): a real worker,
  the fake Depop and the fake Poshmark, and the phone runtime in headless Chromium. A closet
  linked read only joins its listings to the Depop items by code, asks about a sold item's
  listing and a past sale, makes one new item, changes nothing on either shop whatever she
  answers, and a second import and re-read change nothing; a relist by hand on Depop waits
  until the phone read the old listing's page as gone, and joins with the next sync; with a
  closet Listora may change, her answers take the sold garment's other listing down on each
  shop through the phone.
- The questions as the installed app meets them (`apps/api/src/imports/one-garment.int.test.ts`):
  the fields the build at a4e732bd decodes, the server's words under each item, the refusal it
  shows in its banner, and each answer.
- The one sort of earlier items (`sort-existing.int.test.ts`): each kind of item, the ones it
  leaves alone, its counts and log line, a second run, a run picked up half way, and the
  migration's rows.
- Second copies: the near rule's golden cases both ways (`match.test.ts`: asked at both bars,
  a new item past either, with no photo, or with another brand; never against a code she set;
  a sure match turned into a question by a near item), which items the look pairs
  (`doubles.test.ts`), every sentence within the contract (`question-words.test.ts`), and on
  Postgres (`doubles.int.test.ts`) the look (an untouched imported item against the item she
  had first; never one she touched, called its own, or sold; never against her codes; once),
  the question in every import until she answers, "It is that item" with a snapshot of her
  item before and after and the second copy archived, a listing ended only for an item that
  sold and never on a read-only shop, "It's a different item" never asked again, a listing
  marked as sold joining its garment's sale, and each refusal. As the installed app meets it
  (`apps/api/src/imports/one-garment.int.test.ts`), and a real worker running the look at its
  start (`apps/worker/src/listing-import-codes.int.test.ts`).
- Measuring doubles (`apps/admin/src/import-doubles.test.ts`, `import-doubles.int.test.ts`):
  the bands, an item's nearest among others and what the match says of it today; and on
  Postgres an account whose imports made a second copy of a skirt, a jacket just outside both
  bars, a coded item, a past sale, and a listing marked as sold by hand, counted per shop with
  both comparisons, printing no word of any listing, reading one account, and writing nothing.
- Measuring ties (`apps/admin/src/import-ties.int.test.ts`): on Postgres an account that holds
  three listings with no shop id and two items an import made of the shop's own listings,
  counted by each tie and by two together (one held listing, none, several), leaving out an
  item an import made before, one she made, and another account's, and printing no word, code,
  or price of any listing.
- Measuring posts that did not go up (`apps/admin/src/import-posts.int.test.ts`): on Postgres
  an account with two such posts (one failed, one gone to her by hand) and six items an import
  made of the shop's listings, counted as the two she would be asked about with two items
  offered each, leaving out a post under way, one she canceled, an item she no longer has, a
  record that got its listing some other way, a listing that came in before the posts or more
  than a week after, one tied to a held listing by its words, one she already answered, and
  another account's; it prints no word or price of any listing and writes nothing.
- Through the API (`apps/api/src/imports/client-codes.int.test.ts`): what a made client's page
  says, the mark that it needs its details, and its statements around the first of the month
  in the seller's time zone, next to a client the seller added.
- As processes (`apps/worker/src/listing-import-codes.int.test.ts`): a real worker and browser
  runner, headless Chromium, and the fake Depop site: the worker sorts earlier items at start,
  an import of two pages sorts each listing by its code, and a second import changes nothing.
- Listings she marked as sold by hand (case 7): `sold-elsewhere.int.test.ts` (a sold item with
  no sale; a listing Listora has left as it is; joined to the item that sold elsewhere; a later
  sale recorded on it; the question and its three answers; nothing made of a second listing of
  a garment listed there), each with a snapshot of the items she had, and as processes
  `apps/worker/src/sold-outside.int.test.ts` ([sales.md](sales.md#sold-outside-the-marketplace)).
- The app: `ImportFeatureTests` and `ListOnTheOthersTests`.

## Live verification (2026-10-27)

Read-only, in the owner's signed-in Chrome sessions on the Mac, background tabs, gentle pacing:

- **Mercari**: Listora's own import read, through the phone runtime, read the 11 listings for
  sale with every one's photos (`u-mercari-images.mercdn.net`, which the server fetched),
  brand, size, condition, and category.
- **Poshmark**: Listora's import read ran to its end on the owner's closet, which has no
  listings for sale; the record shape (photos, brand, size, condition, catalog) was read on a
  public category page. The first import of a closet with listings (2026-12-16) brought every
  listing with one photo: a closet's list shows only the cover
  ([Photos the list does not show](#photos-the-list-does-not-show)).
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

Migration `20261216053717_imported_client_codes`:

- `client.details_needed` (the import made the client and it still has only its letters for a
  name), and `client.sales_count_from` with `client.sales_count_from_day` (the moment a
  client's sales count from and its day; both null for a client that counts from the moment it
  was added, [consignment.md](consignment.md#from-when-a-clients-sales-count)).
- `listing_import_entry.match` gains `code`: the listing found its item by its client code.
- `imported_item_sort`: an account owed the one sort of earlier items, and what the sort did,
  in counts.

Migration `20261216053932_listing_checks`: `marketplace_listing.absent_checked_at` (when its
own page was last read because the list no longer showed it) and `sold_unrecorded_at` (when such
a read found it sold while its item had no sale); `phone_work.purpose` gains `listing_check`, one
per connection, which names its import; `background_read_health.read` gains `listing_check`.

Migration `20261216054628_import_sale_questions`: `listing_import_entry.sale_event_id`, the
order's inbound event for a question about a sold listing a sale check found (null for every
entry an import's pages read).

Migration `20261216215318_import_doubles` ([Second copies](#second-copies)):

- `import_double`: a second copy (`item_id`) and an item the seller had first
  (`candidate_item_id`), what points from one to the other (`reason`), its place in the
  question (`position`), and her answer (`same`, `different`, or null while open). Deleted with
  either item.
- `import_double_pass`: an account owed the one look for second copies, and what the look
  found, in counts.

Migration `20261221210500_import_double_post_reason`
([A post that did not go up](#a-post-that-did-not-go-up)): `import_double.reason` may also be
`post`. Only the list of reasons grows; no row is read or changed.

- `listing_import_entry.double_item_id`: the second copy a question is about (null for every
  other entry, and again once she has answered). A second copy she deletes takes its open
  questions with it.

Migration `20261217011654_listing_photo_reads`: `marketplace_listing.photos_read_at` (when the
listing's own page was read for its item's photos) and `photos_tried_at` (when such a read last
failed to get the page); `phone_work.purpose` gains `listing_photos`, one per connection.

## Open items

- **A code Listora keeps in Poshmark's SKU field** is not read again: the list of a closet does
  not show that field, only a listing's edit form does. A code she changes there stays as
  Listora stored it.
- Photos are compared by the hash of the whole frame, so one photograph cropped two ways is
  only near, never the same: the near rule asks, where a hash of the frame's centre square
  could tell. It needs each stored photo's bytes hashed again.
- A second copy that holds a sale of its own is not asked about: joining it means moving a
  sale between items and delisting the other item's listing as after any sale.
- The look for second copies runs once per account. A later look (after crop-tolerant hashes,
  for one) needs its own row, and never re-asks a pair she answered.
- What a real closet's list records carry is known from an import's result only (one photo per
  listing). A recording of a closet with listings (`npm run recordings:record -- poshmark`)
  would show the record itself.
- A listing's photos are read from its page once. Photos the seller adds to the listing on
  Poshmark later do not reach the item.
- A sold item made by a sale check has its cover until the visit after the next import reads
  its listing's page.
- A listing whose code is on an archived item is still a new item of that client without the
  code, with no question.
- A relisted listing waits for the listing check, which reads a few old listings per import
  (`MAX_LISTING_CHECKS`), the longest unchecked first: after many relists at once, some new
  listings wait several imports. The check could read first the listings a new one waits on.
- On a marketplace whose listing reads carry no revision (Vinted), the listing check reads
  nothing, so a listing relisted there by hand keeps waiting until the seller ends the old
  listing in Listora.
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
- The app does not yet show `Client.needsDetails`, `Client.salesCountFrom`, or
  `Client.salesNote`; until it does, a client the import made shows under its letters as its
  name.
- A listing's code line stays in the item's description, so a listing Listora posts for that
  item elsewhere shows the code twice: the seller's line and Listora's `SKU:` line.
- A listing whose code another item has is told apart only by having no code on its client's
  page and by its history line; no screen says which code it carries.
- A listing with a code that joins an item Listora already has does not give that item its
  code or its client. So an item whose first listing had no code stays the seller's own even
  when its listing elsewhere carries one, until she moves it.
