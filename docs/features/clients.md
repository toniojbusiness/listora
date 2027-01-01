# Clients

Listora also runs a consignment business: people hand the seller their clothes, the seller sells
them, and both sides earn. A **client** is one of those people. Each has a number that is theirs
for good ("Client 1"), the letters their item codes start with (`JR`), a color, and how to reach
and pay them. A **pickup** is the day the seller took a bag of a client's items. Every item is
the seller's own, a client's, or not sorted yet, and a client's item carries a code the seller
can read and match on a listing: `JR044`.

This doc covers the clients themselves: the screens, the data, the codes, and the API. The
features on top of them have their own docs: [pickups.md](pickups.md) (the 90-day clock),
[consignment.md](consignment.md) (the split, statements, payouts), [backups.md](backups.md),
[client-updates.md](client-updates.md), and [offline.md](offline.md).

Code: `packages/db/src/client-codes.ts` (the number allocator, the next code, and the code
allocator),
`apps/api/src/clients` (routes, repository, the word checks in `letters.ts`, an item's owner in
`owner.ts`, the signed agreement in `agreement.ts` and `agreement-routes.ts`), the owner fields
of `apps/api/src/items` and `apps/api/src/batches`, and a listing's
reference in `apps/api/src/listings` (`insertDraftListing`, `followItemReferences`,
`content.ts`). The app: `apps/ios/Packages/Features/Sources/ClientsFeature`, wired in
`AppFeature/AppDependencies+Clients.swift`.

## The screens

The Clients feature owns the side list's rows and each row's page. A feature never imports
another, so the page is put together from sections the other features hand over
(`ClientPageSections` in `Core`): the items ([inventory.md](inventory.md)), the pickups, the
money, and the updates, in that order. A section nobody draws for a page is left out.

- **The side list.** In a wide window (an iPad) the sidebar lists Everyone, each client by
  number ("Client 1"; the name shows on the client's own page), My own, and To sort while
  anything waits there. In a narrow window (an iPhone, an iPad in Slide Over) the same rows are
  Settings > Business > Clients (`ClientsListView`), whose row says how many clients there are
  and how many items wait to be sorted. The clients are read when the app opens
  (`ClientDirectoryModel`) and forgotten at sign-out.
- **A client's page** (`ClientPageView`) is headed "Client 1 - Jane Roe - JR" with the client's
  mark in their color and their item count. Under it a card shows when they want updates, how
  they are paid, their phone and email, and their next code, with **Edit client** and **Check
  codes**. Then come the sections. The items are Inventory's section: a wall of large photo
  cards with bright tags, a plain list a tap away, and "Post all of Client 1's ready items
  to...". What is still for sale comes first, what sold is under it, and what went back to the
  client is last ([The order of a page](#the-order-of-a-page)). **My own** is the same page for
  the seller's own items, without the card.
- **Tapping an item's card** on a client's page or on My own opens the **item sheet**
  (`ItemSheet`), not the item screen: the item's photo, title, code, price, and status; the code
  to change by hand, for a client's item; whose the item is, with **Move to another client or My
  own**; and **Open item**, which goes on to the item's own screen (photos, details, listings).
  Inventory's section shows the sheet through `InventoryEnvironment.clientItemSheet`, which the
  app sets to `ClientsEnvironment.itemSheet(for:)`; where no sheet is handed over a card opens
  the item screen as before. When the sheet
  closes the page reads its items again, so a price changed on the item screen shows.
- **A move or a new code** shows on the page at once: every change counts
  `ClientDirectoryModel.itemsRevision` up, the lists of the Clients feature follow it, and
  Inventory's section follows it through `InventoryEnvironment.clientItemsRevision`. An item
  moved to My own leaves the client's page, and the counts in the side list follow.
- **Pulling the page down** reads the clients, the counts, and the page's items again (the same
  count, so every list on the page follows). The other sections read when the page appears.
- **Everyone** (`EveryoneView`, `EveryoneModel`) lines up every client's items and the seller's
  own for cross-checking: a group per client by number, headed "Client 1 - Jane Roe" with the
  client's mark and item count, each client's items with the ones still without a code first
  (they need her, and lead the client's own list and Check codes too), then in the order of
  their codes (`JR999` before `JR1000`); then My own, with what is for sale first, newest
  first, and what sold under it. Each row
  shows the photo, code, title, price, and status. The server sorts: all the clients' items are
  one `listItems` read with `ownership=client` and `sort=client`
  ([sorting.md](sorting.md), which puts a client's uncoded items at the end of the ones for
  sale), cut into the clients' groups in the app, and the seller's own are
  a second read; so the page costs two lists however many clients there are. The iPad then
  lines each client's group up by code itself, so there a sold item stays in its code's place
  ([The order of a page](#the-order-of-a-page)); the web keeps the server's order. A client with no
  items has a group that says so. The lists are read whole, a page of 100 at a time, up to 2,000
  items, and say so when they stop there. Tapping a row opens the item sheet. Everyone's
  toolbar has **Add client**, and before the first client the page explains what a client is.
- **Adding and editing a client** (`ClientEditorView`, `ClientEditorModel`): the name; the code
  letters, suggested from the name as it is typed (`suggestClientCodeLetters`), with a warning
  under the field when another client has them; one of the ten colors; when they want updates;
  phone and email; and how they are paid. Changing the letters of a client with items warns
  that codes already given stay. A client with no items can be deleted there.
- **To sort** (`SortingView`) lists the items that are no one's yet, the ones for sale first,
  newest first, and the ones that sold under them. The seller
  ticks the ones that belong together and moves them to a client or to My own
  (`ItemMoveModel`, `setItemsOwner`, 200 items a call). Moved to a client, the items take the
  client's next codes in the order of the list, or wait for the codes the seller wrote down,
  which are then asked for one item after another (`ItemCodesModel`). The row leaves the side
  list once nothing waits.
- **Check codes** (`ClientCodesView`) lines one client's items up by code, sold or not, the
  ones still without a code first, since those need the seller, and says which code the next
  new item takes. Tapping an item opens the item sheet.
- **A code typed by hand** (`ItemCodeField`, `ItemCodeModel`) shows under the field how it will
  be stored (`jr 44` is `JR044`) or what is wrong with it, and the server's warning when another
  item already has it. An item without a code can take the client's next one instead.
- **Signed out**, the screens call nothing. A list that cannot be read says why, keeps what it
  had, and offers Try again; nothing shows as done before the server answered.

## How it works

- **Clients.** `createClient` gives the client the account's next number. The number never
  changes and is never given out again, even after the client is deleted (`client_sequence` only
  counts up). Lists call the client "Client 1"; the name shows on the client's own page.
- **Letters.** 2 to 4 capitals, usually the initials, unique in the account whatever their case
  as typed. `suggestClientCodeLetters` offers the name's initials, or the initials with one more
  letter of the name once another client has them (`JRO` for a second Jane Roe). Letters that
  are taken are `409 already_exists`, naming the client who has them; the seller adds a letter.
- **Color.** One of ten named shades (`KnownClientColor`): coral, tangerine, sunflower, lime,
  emerald, teal, sky, cobalt, violet, magenta. Only the name is stored and sent; each app's
  design system draws it in light and dark. Left out at creation, the server picks the shade the
  fewest clients have.
- **Contact and payout.** A phone number, an email address, when the client wants updates
  (`weekly` or `before_payday`), and how they are paid: a label such as Venmo and a short handle.
  It is a note for the seller, who pays by hand. No account, card, routing, tax, or ID number is
  ever stored.
- **Pickups.** `createClientPickup` records the day (the app fills in today). Items name the
  pickup they came in. The dates that follow from it ("finish listing by", "goes back on", days
  left) are the pickup clock's, in [pickups.md](pickups.md).
- **Whose an item is.** `ownership` is `own`, `client`, or `unsorted`. A new item says whose it
  is with `owner` on `createItem` or `addItemBatchItem`. One created without an owner, and every
  item from before clients, is `unsorted` and waits under "To sort" until the seller moves it
  with `setItemsOwner`; `listClients` counts what is left, so the app hides the section at 0.
  Nothing moves an item back to `unsorted`.
- **An imported item sorts itself.** An item an import makes from a marketplace listing is
  never `unsorted`: it is the client's whose code its listing carries, with that code, or the
  seller's own ([imports.md](imports.md#client-codes)). A code whose letters no client has
  makes the client: its letters stand in for its name, `needsDetails` says it still needs its
  details, and `salesCountFrom` and `salesNote` say from which day its sales count. Saving the
  client under a name of its own (`replaceClient`) ends `needsDetails`.

## The order of a page

A client's page, Everyone, My own, and To sort show what the seller can still sell before what
is done with:

1. **What is still for sale** (a draft, ready, or listed, and not given back), in the page's own
   order: a client's by code with the ones without a code after them, Everyone's by client and
   then the same, the seller's own and the unsorted newest added first.
2. **What sold** (sold, sold and still being taken down elsewhere, or shipped), the newest sale
   first. The day is the sale's (`sale.sold_at`) of the newest sale of the item that stands; a
   sale that was canceled, or returned by the buyer, is no sale, and its item is for sale again
   in its code's place. A sold item no sale is recorded for comes after the dated ones.
3. **What is neither**: given back to its client unsold ([pickups.md](pickups.md)), or archived,
   in the page's own order again.

The server decides it, in `itemListOrder` (`apps/api/src/items/sort.ts`): a `listItems` read
held to an owner (`ownership` or `clientId`) in one of the orders the pages ask for
(`client_code`, `client`, or `added_newest`, which is also no `sort`) is that owner's page.
Those are exactly the reads the apps make for these pages, so an app that shows a list as the
server sends it, as the installed iPad app does, has the order without a new build. The same
reads from the Inventory tab (its owner filter with "Recently added", "Client", or "Code") get
the same order. Every other read is as before: the whole inventory in any order, and an owner's
items in an order picked by name (price, name, date listed, stale first, profit). A cursor
continues only the list it was issued for ([sorting.md](sorting.md#paging)).

A sold item's card and row keep its code, and its `ItemSummary` carries `sale`: when it sold,
what this item sold for, and where (`itemSummarySales`, `apps/api/src/items/sold.ts`).

| Page                         | The read                                           | iPad build `a4e732bd` (installed)                                            | Web                                                        |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| A client's page              | `ownership=client`, `clientId`, `sort=client_code` | The server's order                                                           | The server's order, the ones for sale without a code first |
| My own                       | `ownership=own`, `sort=added_newest`               | The server's order                                                           | The server's order                                         |
| To sort                      | `ownership=unsorted`                               | The server's order                                                           | The server's order                                         |
| Everyone, a client's group   | `ownership=client`, `sort=client`                  | **Sorted on the device by code** (`ClientItemsModel.linedUp`): sold stay put | The server's order                                         |
| Everyone, My own             | `ownership=own`                                    | The server's order                                                           | The server's order                                         |
| Check codes                  | as a client's page                                 | By code on the device, sold or not, as meant                                 | By code, sold or not, as meant (`byCode`)                  |
| What a sold item's card says | `ItemSummary.sale`                                 | Its code, its list price, "Sold": it does not read `sale`                    | Its code, what it sold for, "Sold Dec 7"                   |

The iPad app installed on 2026-12-28 has both of the older build's differences put right:
Everyone's client groups keep the server's order (`EveryoneModel.groups` cuts the list without
`linedUp`, which stays for Check codes), and a sold card says what the item sold for and when
(`ItemCardTags`, `ItemSummary.shownPrice` and `soldLabel`, and `ClientItem.sale` read
`ItemSummary.sale`): "Sold Dec 7" with the sale's price, or "Sold" with the list price while no
sale is recorded. A row of the page's plain list says the same, and so does the website's
Inventory. A client's page also shows the server's sentence about the day its sales count from
(`Client.salesNote`), as the website's does.

**The counts.** A client's items read as two numbers, "8 for sale, 4 sold", under the client's
name on their page, beside the client in the side list, and over their group in Everyone. The
server counts them by the rules the page is ordered by (`clientItemCounts`: `isStock` for what
is still for sale, `SOLD_ITEM_STATUSES` for what sold), so they are the sizes of the page's
first two groups, and sends them as `Client.forSaleItemCount`, `Client.soldItemCount`, and the
words `Client.itemsNote`, which the apps show as given. An item given back unsold, or hidden,
is in neither number. The three fields are optional in the contract, though the server always
sends them: the app keeps a copy of the clients on the device, and a copy saved before they
existed must still read; without them a client's items read "12 items", as before.

"12 items" beside Everyone and My own, and `Client.itemCount`, is still every item the owner has
in Listora, sold and given back ones included (`ownItemCount`, `unsortedItemCount`): it is not a
count of stock, and it is also what says a client still has items and cannot be deleted. "Post
all of Client 1's ready items" counts only ready and listed items that were not given back (the
server's `status` filter), so nothing sold is ever offered or counted there.

## Codes

An item has two codes.

- **The system code** (`sku`, `AJ-000184`) is the one Listora has always given every item. It
  stays exactly as it was and the machines keep using it: sticker scans, pack check, import
  matching, the marketplaces' own SKU fields. The app no longer shows it.
- **The client code** (`clientCode`, `JR044`) is the only code the seller sees: the client's
  letters and a number of the client's own, three digits up to `JR999`, then `JR1000` and on, up
  to 999999. Unique in the account. Only a client's item has one; the seller's own items have
  none.

How an item gets its client code:

- **A new item of a client** takes the client's [next code](#the-next-code) in the transaction
  that creates it, so the items of a bag get consecutive codes in the order they are added.
- **An imported item of a client** keeps the code its listing shows, exactly as written there;
  the client's next code is then the one after the highest its items have. A listing whose code another item
  already has makes a client's item without a code, which leads the client's lists as one that
  needs the seller ([imports.md](imports.md#whose-the-item-is)).
- **An existing item moved to a client** has no code until the seller gives it one:
  `setItemClientCode` without a code takes the client's next one (or keeps the one the item
  has), and with a code stores the one the seller typed. `setItemsOwner` with `assignCodes` does the
  first for a whole selection, in the order the items are named.
- **An item whose own listing already carries a code takes that code**, not a new one, when it
  is given "the next code" either way: a listing of the item whose reference is a code in the
  client's letters that no item has (`listingCarriedCode`). The garment already goes by that
  code on the marketplace, so it is one code in Listora and on the shop. Two listings of the
  item that carry different such codes name none, and the item takes the client's next code.
- **A typed code** must be in the client's own letters. It is stored one way, so `jr 44`,
  `JR-044`, and `JR0044` are all `JR044`. A code another item has is `409 already_exists`. The
  client's next code then follows the highest number its items have: after typing `JR044` on
  the item with the highest code, the next code is `JR045`.
- **Moving an item** to the seller's own or to another client takes away the code, pickup, and
  returned date it had from its former client. Within its client it keeps them, and takes the
  named pickup when one is named.
- **Changing a client's letters** changes the codes given out from then on (`JRO045` after
  `JR044`). Codes already on items stay. If another client later takes the old letters, the
  allocator passes over any code an item still has.

### The next code

A client's next code ("Next code" on the client's page, `Client.nextCode`) is the client's
letters and **the number after the highest one on the client's items' codes**, whatever became
of those items: for sale, sold, shipped, archived, or given back all count, and so does a code
given under letters the client had before. A client whose items have no code starts at `001`.
The seller can also set it herself ([A next code the seller set](#a-next-code-the-seller-set)).

- **It is worked out from the items each time** (`nextClientCodes` in
  `packages/db/src/client-codes.ts`). So it cannot run ahead of the codes the seller has: a
  code that leaves its item is the next code again when it was the highest. That happens when
  the item is moved to the seller's own or to another client, when it is deleted, and when it
  is given another code. A code that leaves from the middle leaves a gap, which nothing fills.
- **A code typed ahead is followed while an item has it.** Typing `JR200` on an item makes the
  next code `JR201`; giving that item `JR068` instead makes it `JR069`. That holds while the
  seller has set no next code of her own.
- **A code already in use is never offered.** The next code passes over a code an item of the
  account has (typed under letters the client had before, or by a client who had these letters
  before), and a code a listing still carries as its reference
  ([The code in a listing](#the-code-in-a-listing)): a listing posted as `JR067` keeps that
  line on the marketplace after its item lost the code, and the scripts would take another
  item's `JR067` for it.
- **What the page shows is what the next new item takes.** `listClients`, `getClient`, and the
  allocator (`allocateClientCode`) all read `nextClientCodes`, so they never differ. (An item
  Listora already has takes the code its own listing carries first, see above.) The
  allocator locks the client's row until the transaction ends, so one client's codes are handed
  out one after another, and a code that never reaches an item (a rollback) is given out again.
  Every route that changes a client's codes takes that client's row lock first, then its items'
  locks in id order. The partial unique index on `(account_id, client_code)` has the last word
  when two requests race.
- **The page says why a code was passed over.** When the first code looked at was in use,
  `Client.nextCodeNote` is a sentence the app shows as given beside the next code
  (`nextCodeNote` in `apps/api/src/clients/views.ts`). When items have the codes: "JR015 to
  JR020 are already in use, so the next code is JR021." When no item has them and only listings
  still carry them: "JR015 to JR020 are not on any item, but listings in your shops still show
  them, so the next code is JR021. Change the code on those listings in the shop's app and they
  are free again." When it is some of each, the first sentence, then how many are only on
  listings. The website shows it. The installed iPad build (`a4e732bd`) does not: the one
  thing the server writes on its client page is the next code itself, which that build also
  uses as the code field's placeholder and to work out "Next codes: JR021 to JR023", so no
  words can ride on it. Its sentence comes with the next app install.

Until 2026-12-16 the next code was a number stored on the client (`client.next_code_number`)
that only counted up: every code given out or typed moved it on, and nothing moved it back. So
after 38 items took a client's next codes and were then moved to another client, the page
showed `JR106` as the next code while the client's highest code was `JR067`. Nothing reads or
writes that column now; it stays in the table until a later migration drops it, so the server
from before the change keeps working through a deploy.

### A next code the seller set

The seller can say where a client's codes go on from: **Next code** in the website's Edit
client, `setClientNextCode` in the API (`PUT /v1/clients/{clientId}/next-code`).

- **With a code** (`JR015`, `jr 15`, or the number alone, `15`), the number is kept on the
  client (`client.next_code_from`) and shown back as `Client.nextCodeSet`. The next code is then
  **the first code not in use at or after it**, and each code after that the first one not in
  use again. So with `JR001` to `JR014` and `JR020` on items and the next code set to `JR015`,
  the next items take `JR015` to `JR019`, then `JR021`. A code in use is never given out: set
  to a code an item has, the next code is the first free one after it, and `nextCodeNote` says
  so.
- **Without a code**, the number is taken away and the next code follows the highest code on
  the client's items again, as for every client whose next code was never set.
- **It stays until she changes it.** Saving the client's details (`replaceClient`, which the
  installed iPad build's Edit client sends) never touches it, and new letters keep the number
  (`JRO015`). While it is set, a code typed ahead on an item does not move the next code.
- **Nothing of an item changes.** Setting, reading, or taking away a next code writes one
  number on the client: no item is given, loses, or changes a code, and no listing changes
  (`next-code-gap.int.test.ts`, "changes nothing she has").
- A code in other letters, text that is no code, and a number outside 1 to 999999 are `422`
  with a sentence for the field.

The installed iPad build (`a4e732bd`) shows the next code and has no field to set it. The app's
Edit client has the field now (`ClientEditorModel.nextCode`, `ClientRules.nextCode`, saved by
`setClientNextCode` in a call of its own, after the details), with the same words under it as
the website's; it reaches her with the next app install. Until then the seller sets a number on
the iPad the way she always could: by typing a code on an item.

### Where a next code comes from

Reported on a live account on 2026-12-16: a client's Next code showed 21 while the highest code
the seller saw on that client's items for sale was 14. A next code above "the highest code she
sees, plus one" always has a holder. These are all the ways it comes about, each recreated
through the app's own calls in `apps/api/src/clients/next-code-gap.int.test.ts`:

| What holds the higher code                                                                                                                                                                                       | Is the number right?                                                                                                                         | Where she finds it                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| An item of the client that sold, is being taken down, or shipped                                                                                                                                                 | Right: a real garment has the code                                                                                                           | The client's page under what sold; **Check codes**, in the code's place                               |
| An item of the client she archived                                                                                                                                                                               | Right                                                                                                                                        | Check codes; last on the client's page                                                                |
| An item given back to the client                                                                                                                                                                                 | Right                                                                                                                                        | Check codes; last on the client's page                                                                |
| An item of the client with a code under letters the client had before                                                                                                                                            | Right: the number counts on                                                                                                                  | Check codes, under the old letters                                                                    |
| An item of another client with a code in these letters (the letters changed hands)                                                                                                                               | Right: passed over, since a code names one item                                                                                              | The other client's page                                                                               |
| **Listing text only**: a listing posted under the code that still carries it after its item was moved away or given another code                                                                                 | Right for the shop: the listing there still reads that code, and the scripts find it by that line. But no item in Listora shows the code     | Nowhere in the installed app. The website's page says the codes are in use; the operator's read below |
| **Listing text only**: the second copy of a garment, after a "same item" answer. The copy is archived and its code taken off; its listing, which carries the code, becomes a listing of the item the seller kept | **Wrong when the item she kept has no code**: giving it "the next code" gave it a new one, while its own listing showed another. Fixed below | After the fix, on the item itself                                                                     |
| A code she typed ahead on an item                                                                                                                                                                                | Right: it is followed while the item has it                                                                                                  | Check codes                                                                                           |
| The number stored on the client before 2026-12-16, which only counted up                                                                                                                                         | Wrong, and gone since that day                                                                                                               |                                                                                                       |

A code whose item was deleted, moved to another owner, or given another code, and that no
posted listing carries, is free again and is not passed over.

What was wrong, and what changed:

- **An item given "the next code" takes the code its own listing carries** (see
  [Codes](#codes)). Before, a garment whose shop listing read `JR005` and whose item had no code
  was given a new code, and `JR005` stayed a code nothing in Listora showed. Now Move with
  "Next codes" and the item sheet's next code give that item `JR005`.
- **The seller can set the next code** ([above](#a-next-code-the-seller-set)), and **the page
  says which codes in use were passed over** (`nextCodeNote`).
- A code held by a real item is found in the installed app without a new build: **Check codes**
  on the client's page reads every item of the client with no filter, so sold, archived, and
  given back items show there in their code's place.

A code that only a posted listing carries is still passed over for a new item. Giving it to
another garment would put two listings under one code on the shop, and the scripts, which find
a listing again by that line, could take one for the other.

**The operator's read.** Which of these it is on an account is read, not guessed:
`npm run admin -- client-codes --account <account id> --client 3` (or `--letters JR`; in
AWS, `scripts/admin-remote.sh <env> -- client-codes ...`; `apps/admin/src/client-codes.ts`,
`clientCodeHolders` in `packages/db/src/client-codes.ts`). It prints the highest number on the
client's items, the next number, and every code number by where it is held:

- **on the client's own items, by status**, the archived ones and the ones given back named as
  such, and a code under letters the client had before;
- **in the client's letters on items that are not the client's**, with the other client's number;
- **listing text only**: a code no item has and a listing still carries as its reference, with
  the marketplace, the listing's status, whether Listora has its id on the shop, whether its
  text showed the code at the last read Listora kept (not said for Depop, whose kept read
  leaves the line out), and what the listing's item is (this client's, another client's, the
  seller's own) and the number of the code it has now.

It is a read in a read-only transaction, and it prints kinds and numbers only: no title, text,
name, price, or letters.

### Listings whose stored code is not their item's

Found on the live account on 2026-12-16 with the read above: one client had codes 1 to 14 on
its items and a next code of 21. Codes 15 to 20 were on no item: each was the stored code of the
listings (one per shop) of six of the client's own items, which had 9 to 14. The stickers on
the garments read 9 to 14, so the items are right and the listings' stored codes are out of
date. Listings a re-read reaches correct themselves
([imports.md](imports.md#a-listing-she-changed-on-the-shop)); for the rest, and where the code
sits where no read shows it (Poshmark's own SKU field), two operator commands in
`apps/admin/src/client-codes.ts`:

- `npm run admin -- client-codes listings --account <account id> --client 2` (a read): for
  each listing of the client's items whose stored code is not its item's code, how the listing
  came to be and what was read of it: when its row was made and with how many others in the
  same second (a copy makes many at once), the changes Listora made on the shop for it and
  their outcome, the imports that named it, when it was last read, whether the stored text is
  what that read showed, whether the stored code is in either text, and what its item's history
  says of its code. Kinds, numbers, and times only.
- `npm run admin -- client-codes set-listing-codes --account <account id> --client 2 --actor
<name> --reason <text>` says what it would do and writes nothing (a read-only transaction).
  With `--confirm` it sets the stored code (`external_sku`) of each of those listings to its
  own item's code (`setListingCodeLines` in `packages/db/src/client-codes.ts`). Only that one
  column of those rows changes, each with a `listing.code_line_set` line in its item's history
  naming who asked and why. No item, no client, no other listing, no change on a shop.

**A stored code is corrected only on a listing proven to be its item's garment**
(`listingProof`), since the codes are printed on the garments. Each line of the plan says PASS
or FAIL and why, and `--confirm` changes only the rows that pass:

- **Depop**: the text the shop showed for the listing at the last read names the item's code.
- **Any other shop**: the shop's text names the item's code; or Listora posted the listing from
  this very item (a create or relist of it that succeeded); or the item's own history shows it
  had the code the listing stores, so the listing went up as this item.
- Never a listing whose id on the shop another listing row has too, one that stores a code
  another item has (it may be that item's), or one with a change under way.

A draft that was never posted is not one of these: it follows its item's code by itself.

### The code in a listing

The marketplace scripts write a reference line into each listing's text and look for it to find
the listing again, so that a post whose answer was lost is never posted twice
([depop-automation.md](depop-automation.md#finding-a-listing-again),
[mercari.md](mercari.md#finding-a-listing-again)). That reference is
`marketplace_listing.external_sku`.

- **A new draft listing** takes the item's code as its reference: the client code, or the system
  code of an item without one. So a client's listing reads `SKU: JR044` just above its hashtags,
  which the seller can match to their records, and one of the seller's own items carries the
  system code.
- **A listing that was never posted follows the item's code.** While it is a `draft` that no
  marketplace listing was ever named for and that has no operation but canceled ones,
  `followItemReferences` brings its reference in step whenever the item's code changes or the
  item changes hands.
- **A listing that was posted keeps the line the shop shows.** Listora never rewrites a
  listing's text on a shop because an item's code changed. Listings posted before client codes
  keep the reference they went up with (their Listora listing id) and still match.
- **The line follows the shop.** When the seller changes or takes out the code line in the
  shop's own app, the listing Listora holds takes the line the shop shows the next time her
  listings are read ([imports.md](imports.md#a-listing-she-changed-on-the-shop)). The old code
  is then no listing's, and free again.

### When an item's code changes

The seller types another code on an item, or the item loses its code with its owner
(`setItemClientCode`, `setItemsOwner`). The code Listora stores for the item's listings
follows where that stored code is Listora's own record, in the same transaction
(`followItemCodeChanges` in `packages/db/src/client-codes.ts`; only a listing that still stores
exactly the code the item had is looked at):

- **A listing that was never posted** follows, as ever.
- **A listing whose code only Listora's record names** follows at once: one on a shop whose
  text does not show the code (Poshmark, where Listora keeps it in the shop's own SKU field),
  one that is sold or ended, and one she posted by hand and confirmed, of which Listora has no
  id on the shop and no read. The old code is no listing's any more and is free for the
  client's next item.
- **A listing whose text on the shop shows the old code** keeps it, since Listora stores what
  the shop shows: a Depop listing with its id on the shop (`REFERENCE_IN_TEXT`), and any
  listing whose text ended with that code line at the last read. She gets **one task** for it,
  "Change the code on Depop", that says which code the description still shows, which code the
  item has now, and that Listora changes nothing on the shop (`CORRECT_CODE_LINE`, an
  `edit_manually` task with no change of Listora's behind it; worded in
  `apps/api/src/tasks/views.ts`). It is one task per listing however often the code changes.
  It closes by itself when a read of the listing shows another line or none
  (`closeCodeLineTasks`), when her item takes the code the shop shows, or on her Done. Until a
  read shows the change the old code stays in use, and the client's page says so
  (`nextCodeNote`).
- **A listing with a change under way** (an unfinished change, an id no read-back confirmed,
  or a posting that did not succeed and may have reached the shop) is left as it is: the
  scripts find it again by the line it was sent with.

This closes what happened on a live account on 2026-12-16: six items were created with the
next codes 15 to 20 and posted, then given 9 to 14 by hand. Their listings kept 15 to 20, so
the next code read 21. With this rule the same sequence ends at the right next code with no
operator step (`apps/api/src/clients/code-change-follows.int.test.ts`).

The listing's stored content (`ItemSnapshot.sku`, `content.ts`) carries the same code, `client_code
?? sku`. Only the dormant Depop API adapter reads it, to name a listing `JR044-D1`; see the open
item below.

### Where the seller sees a code

Every screen, sentence, and file that names an item to the seller names it by its client code,
or shows no code when the item has none. The system code is on none of them.

- **The payloads.** Next to `sku`, which stays for machine work, the views that name an item
  carry the optional `clientCode`: `Item`, `ItemSummary`, `SaleItem`, `PackItem`, `UserTaskItem`,
  `StorageLocationItem`, `DeadStockItem`, `PriceDropRule`, `PlannedPriceDrop`, and
  `ListingImportCandidate`. It is left out for an item without one.
- **The app.** Inventory rows and cards, the item screen and its title bar, bulk outcomes, price
  drops, sales, Mark as sold, dead stock, Pack check (orders, the packing session, bins, the
  label job), tasks, the import questions, the Share Extension, and the review and its saved
  screen show `clientCode` where they showed the SKU, and nothing for an item without one. An
  item with no title is called by its client code, then "Untitled item" (`ItemName` in `Core`);
  where the code already shows beside the title as the item's tag (a client's page, Everyone,
  To sort, the item sheet, Check codes), it is "Untitled item", so the code is not read twice.
  Search fields ask for "Code, title, or brand"; a search still finds an item by its system
  code, for a seller who scans an old sticker.
- **Searching by a code.** Inventory's search (`listItems` with `q`) finds an item by its code
  however she types it: `TO14`, `to 14`, and `TO-014` all find `TO014`. A text that is a code
  and nothing else (2 to 4 letters, an optional space or dash, a number with or without its
  leading zeros; `typedClientCode` in `packages/db/src/client-codes.ts`) also matches the item
  with exactly that code, next to everything the text matched before. A word, a number alone,
  and a code inside a sentence are searched as words. The server reads the text, so it works
  in the installed iPad build, which sends what she typed; no stored code changes
  (`apps/api/src/items/code-search.int.test.ts`).
- **Stickers and slips.** An item's sticker prints its client code in words, when it has one,
  with the bin and title; its QR code still holds the system code (`listora://item/<SKU>`, or
  `LISTORA:<SKU>` on one printed before that link), so every sticker already printed scans as
  before. The packing slip prints the client code under an item's title, or no code.
- **Sentences.** A refusal that named an item by its SKU names it by its client code, or says
  "This item": "JR044 already has a Depop listing.", "This item is sold, so it can't be
  listed.", "This Depop listing is already linked to an item." Pack check and the sale
  notifications call an item without a title "item JR044" or "an item", never by its SKU.
- **The CSV exports** ([reports.md](reports.md)) have a "Client" and a "Code" column where the
  "SKU" column was.
- **Tests' handles.** Element identifiers keep the system code (`inventory.row.AJ-000184`,
  `saved.item.AJ-000184`), which no seller reads; the UI tests find an item's elements by it
  (`systemCode(after:)` in `ListoraUITests/SystemCode.swift`).

Not changed here: Today's cards, which fall back to the SKU for an item without a title
(`itemLabel` in `packages/today`), the operator's activity timeline (`npm run admin -- activity`),
which keeps naming a deleted item by its SKU, and the listing line's `SKU:` label on the
marketplace.

## The signed agreement

A client's page can keep a picture of the paper the client signed: up to six pages, each a photo
or a PDF file. It is optional, and it is another person's signed paper, so it is held apart from
everything else in Listora.

**On the client's page.** Under the client's details, "Signed agreement" is a plain row, "Add
signed agreement", until one is kept. Then it says how many pages are kept, with View, Replace,
and Remove. The side list, Everyone, and the Clients list say nothing about it.

- **Add** opens a sheet. It says once, before any picture is taken, to cover or leave out any
  bank, card, or ID numbers on the paper: Listora keeps none of those anywhere. Pages come from
  the camera (the system's document camera, which finds the paper's edges and straightens each
  page), from Photos, or from Files (photos or a PDF). Each page shows small, with a button to
  take it out. Save sends the pages one at a time and then makes them the agreement.
- **View** shows the agreement full screen, a page at a time, each to pinch or double-tap
  larger. A PDF file shows as one screen per page of its own.
- **Replace** is Add over an agreement that is kept: the old one stays whole until Save has the
  new one, and is then deleted.
- **Remove** asks first, then deletes the pages.

**How a page is stored.** `addClientAgreementPage` takes one file, base64 in JSON, and stores
it. A page is part of the agreement only once `replaceClientAgreement` names it, in order; that
call also deletes every page of the client it does not name. So an agreement changes in one
step, and a save that fails half way leaves the old agreement as it was.

- **Type and size.** A page is a JPEG photo or a PDF, told from the file's own first bytes and
  not from a name. A photo is decoded and written again upright with none of its metadata (no
  location, no capture time, no camera), and may be up to 4096 x 4096 pixels. A PDF is kept as
  it is and must be whole. A page is at most 5 MiB; a larger upload is `413` or `422` with a
  sentence the seller can read. The app sends photos at 2048 pixels on the long side.
- **Where.** The file goes through the storage driver ([photos.md](photos.md)) under
  `photos/<account>/agreements/<client>/`, a private area of its own inside the account's
  prefix, under a random name. Nothing under `public/` ever holds one.
- **Who can read it.** Only `getClientAgreementPage`, a signed-in request of the client's own
  account, which answers the file in JSON with its size and SHA-256. There is no address for a
  page, public or signed: storage serves it to no one. Another account's client or page is
  `404`, a signed-out caller is `401`, and every answer is `Cache-Control: private, no-store`.
- **Pages never saved.** A page uploaded and not saved (the seller left the sheet) is deleted
  by the app on Cancel, and otherwise by the server: an unsaved page an hour old goes when a
  later page is uploaded anywhere in the account, and a client never holds more than six
  unsaved pages.
- **Deleting.** Removing the agreement, deleting the client, and deleting the account each
  delete the files. The first two delete everything under the client's area and read storage
  back before the change commits, so nothing shows as removed while a file is left. Account
  deletion purges the account's prefix (`storageKeys.accountPrefixes`), which the area is
  under, and checks that nothing is left ([privacy.md](privacy.md)).

**What never happens to it.** These are rules, held by the code's shape and by tests:

- It is never sent to the AI, to a marketplace, or to analytics. Nothing outside
  `apps/api/src/clients/agreement*.ts` and the full backup reads a page.
- It is never in a log or an error report: not the file, not its text, not its storage key. A
  log line holds at most a count. The upload routes have their own JSON parser so that a body
  that fails to parse is refused without being quoted.
- It is never read for text. The server only checks a file's type; the app draws a photo as an
  image and a PDF page as a bitmap, so no text of a page can be selected, copied, or recognized,
  and nothing runs text recognition on it.
- It is not part of client updates ([client-updates.md](client-updates.md)), of `Client`,
  `listClients`, or any item answer.
- It is not kept on the device. The app holds a page in memory while the sheet or the viewer is
  open and writes it nowhere. **The offline read cache ([offline.md](offline.md)) never takes
  in `getClientAgreement` or `getClientAgreementPage`: it refuses both by name, whatever read
  asks for them (`SavedAnswersMiddleware.neverKept`).**
- It is in a backup only when that backup is the full, password-locked one
  ([backups.md](backups.md#signed-agreements)). The small backup never names or holds a page.

The app's side is `ClientAgreementService` (the five calls), `ClientAgreementModel` (the row on
the page), `AgreementDraftModel` (the sheet), `AgreementViewerModel` and `AgreementRendering`
(the viewer), and `AgreementPagePreparation` (a picked photo made into a JPEG without metadata).

## The API

Clients: `listClients` (by number, with `unsortedItemCount` and `ownItemCount`), `createClient`,
`getClient`, `replaceClient` (the details as a whole; the number and a next code she set stay),
`deleteClient` (only a client with no items), `suggestClientCodeLetters`, `setClientNextCode`
(the code the client's codes go on from, or none to follow its items). `Client` carries
`nextCode`, with `nextCodeSet` when she set one and `nextCodeNote` when codes in use were
passed over, `needsDetails` for a
client the import made from a code ([imports.md](imports.md#client-codes)), and
`salesCountFrom` with `salesNote` for a client whose sales count from a day of its own
([consignment.md](consignment.md#from-when-a-clients-sales-count)). Pickups: `listClientPickups`,
`createClientPickup`, `replaceClientPickup`, `deleteClientPickup` (only one with no items).
Items: `setItemsOwner` (up to 200 items to a client or to the seller's own) and
`setItemClientCode`. The signed agreement: `getClientAgreement` (the pages, in order; none when
no agreement is kept), `addClientAgreementPage` (one file, with an `Idempotency-Key`),
`replaceClientAgreement` (the page ids that are the agreement now, 1 to 6, each named once),
`deleteClientAgreement`, and `getClientAgreementPage` (one page with its file). `Client` says
nothing about an agreement.

`Item` and `ItemSummary` gained `ownership`, `client` (id, number, name, letters, color),
`clientCode`, `pickup` (id and day), and `returnedOn`; `ItemSummary` also has `sale` (`soldAt`,
`salePrice`, `soldOn`) for an item that sold. They are optional in the contract so that
app builds from before clients still compile; the server always sends `ownership`. `listItems`
gained the `ownership`, `clientId`, and `pickupId` filters, and `q` also searches the client
code. Held to an owner, it answers that owner's page in [its order](#the-order-of-a-page). `createItem` and `addItemBatchItem` take `owner`.

Rules:

- **Tenancy.** Another account's client or pickup is `404`; named as an item's owner it is `422`
  with `owner.clientId` or `owner.pickupId`. A pickup must be one of the item's own client's,
  which the database also holds (`inventory_item_account_id_pickup_id_client_id_fkey`).
- **History.** A move adds `item.owner_changed` to the item's history and a code
  `item.code_changed`. They name a client by number only: names and contact details stay out of
  the history.
- **Limits.** 200 clients an account, 500 pickups a client, 200 items in one move, 6 pages in
  an agreement, 5 MiB a page.
- **Privacy.** A client's name, phone, and email are another person's details. They are never
  logged, and they go with the account when it is deleted (foreign-key cascade).

## Local development

Nothing to switch on. The e2e stack's control endpoint seeds two invented clients, Jane Roe
(`JR`, weekly updates, Venmo) and Sam Poe (`SP`, before payday), each with a pickup:
`POST /clients` (`seedClients` in `packages/e2e/src/seed.ts`), and `POST /items` takes an `owner`
so a seeded item is a client's and has its code.

## Tests

- `packages/db/src/client-codes.test.ts` and `client-codes.int.test.ts`: the code's format, codes
  `JR001` to `JR1001` without a gap, concurrent creates, a rollback returning its number, codes
  typed by hand, the highest code given out again once it left its item, a long run of codes
  in use and a listing's reference passed over, the last number, and the constraints (letters
  and codes unique in an account, another account's client and another client's pickup
  refused).
- `apps/api/src/clients/next-code.int.test.ts`, every call one the installed iPad app makes: 67
  items given the codes written down, 38 more given the next codes and then moved to another
  client, after which the next code is `JR068` and the next item takes it; one code taken back
  by a move to My own, a move to another client, a delete, and a lower code typed; a code on a
  sold, shipped, archived, or given-back item still counting; a code in use never offered; and
  an account whose stored number ran ahead reading right with no client or item rewritten.
- `apps/api/src/clients/letters.test.ts`: names, letters, phone and email checks, the suggested
  letters, a typed code stored one way.
- `apps/api/src/clients/clients.int.test.ts`: two clients with the same letters refused, numbers
  kept for good, pickups, new items taking the next code, sorting existing items, a typed code
  that clashes, `JR999` to `JR1001`, moves between clients, the list filters and search, a
  batch's consecutive codes, an item with no client code listing under its system code, a draft
  following the code and a posted listing keeping its line, and another account's client as
  `404`.
- `apps/api/src/clients/agreement.int.test.ts` (real Postgres, the local storage driver): a page
  kept out of the agreement until it is saved, a read answering exactly the stored file and
  uncached, a photo stored without its metadata, a repeated upload stored once, another account
  reading `404` and changing nothing, a signed-out caller refused, no address that serves a
  file, a wrong type and an oversize file refused, six pages at most, replacing and removing
  with the files deleted, the files deleted with the client and with the account, unsaved pages
  cleared, and nothing of a page in the log or in any other answer.
- `apps/api/src/items/sort-owner-pages.int.test.ts`: each page's read exactly as the installed
  iPad app sends it (a client's page, My own, To sort, Everyone's two lists), whole and two
  items a page: for sale, then sold with the newest sale first, then given back and archived; a
  canceled sale's item back among the ones for sale; a sold item's summary with its code, its
  sale price, day, and marketplace; the whole inventory and the orders picked by name left as
  they were; and a cursor refused for the other list.
- `packages/e2e/src/stack.int.test.ts`: the seed's two clients, once, and a seeded client item's
  code.
- `apps/ios/Packages/Features/Tests/ClientsFeatureTests`: the screens' models against an
  in-memory clients API that behaves as the server does (`FakeClientsService`): the side list
  and its counts, the editor and its letters warning, moves and codes, a client's items in code
  order, and Everyone as two lists the server sorts, with a group for a client with no items.
  `InventoryFeatureTests/ClientInventoryTests.swift` holds the card's choice between the item
  sheet and the item screen. The signed agreement has `ClientAgreementModelTests`,
  `AgreementDraftModelTests` (the limits, a save that sends each page once, a retry, a
  replacement, leaving without saving), `AgreementPagePreparationTests` (no metadata, upright,
  2048 pixels, a PDF kept byte for byte), and `AgreementViewerModelTests` (the sheets, a PDF
  page drawn, a file checked against its SHA-256), against `FakeAgreementService`.
- `apps/web/src/features/clients/clients.test.tsx` and `items.test.ts`, and
  `apps/web/e2e/clients.spec.ts` in the browsers against the local stack: a client's page, My
  own, To sort, and Everyone with what sold under what is for sale, Check codes by code all the
  same, and a sold item's card and row with its code, what it sold for, and the day.
- `apps/ios/ListoraUITests/ClientsUITests.swift` and `ClientsUITests+ItemSheet.swift`, against
  the local stack on an iPad and an iPhone: adding a client and the letters warning, changing
  the color, To sort with the next codes and a typed code that clashes, Everyone lined up by
  code, a card opening the item sheet, an item moved to My own leaving the client's page, and
  the page pulled down showing an item given to the client elsewhere.
  `ClientsUITests+Agreement.swift` adds a signed agreement of two pages, looks at it, replaces
  it with one page, and removes it.
- `apps/api/src/clients/code-on-screens.int.test.ts`: the client code on a sale, an order to
  pack, a bin's items, a task's item, dead stock, and a price drop rule, and no code for the
  seller's own item. The sentences are in `apps/api/src/listings/listings.int.test.ts`, the CSV
  columns in `apps/api/src/reports/reports.int.test.ts`, and the app's naming rule in
  `CoreTests/ItemNameTests.swift`.

## Data

Migrations `20261214013633_clients`, `20261214060809_client_agreement`, and
`20261216224308_listing_reference_index` (an index for looking up a listing's reference; no row
changes).

- `client_sequence`: the number an account's next client takes (`allocateClientNumber`); a row
  appears with the account's first client.
- `client`: `number` (unique in the account), `name`, `code_letters` (2 to 4 capitals, unique in
  the account), `next_code_number` (no longer read or written, see [The next code](#the-next-code)), `color` (one of
  `CLIENT_COLORS`), `phone`, `email`, `update_cadence` (`CLIENT_UPDATE_CADENCES`), `payout_label`,
  and `payout_handle` (only with a label). `details_needed` is set for a client the import
  made, and `sales_count_from` with `sales_count_from_day` for a client whose sales count from
  a day of its own (migration `20261216053717_imported_client_codes`,
  [consignment.md](consignment.md#from-when-a-clients-sales-count)); `created_at` is when the
  client was added.
- `client_pickup`: `client_id` and `picked_up_on`. Deleting a client deletes its pickups.
- `inventory_item` gained `ownership` (`ITEM_OWNERSHIPS`, `unsorted` by default, so every
  existing item is unsorted), `client_id` (set exactly when the item is a client's), `client_code`
  (unique in the account), `pickup_id` (a pickup of that client), and `returned_on`. Only a
  client's item can have a code, a pickup, or a returned date. A client with items, and a pickup
  with items, cannot be deleted.
- `client_agreement_page`: one page of a client's signed agreement. `position` (1 to 6, unique
  in the client's agreement; null for a page uploaded and not saved yet), `content_type`
  (`CLIENT_AGREEMENT_CONTENT_TYPES`), `byte_size`, `sha256`, and `storage_key` (never under
  `public/`). Deleting the client or the account deletes the rows; the API deletes the files.

## Slots for the later pieces

The consignment build is made of pieces written side by side, and a few files list every
feature (the table below). So that two pieces never edit touching lines there, each piece has a
labelled slot in each of these files, a `Slot: <piece>` comment line followed by its
`(end of the <piece> slot)` line. A piece adds its lines between its own two comment lines and
edits nothing outside them.

| File                                               | What goes in a piece's slot                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `packages/db/src/schema.ts`                        | Its value type imports, its table interfaces, its `Database` entries (three slots) |
| `packages/db/src/values.ts`                        | Its value lists                                                                    |
| `packages/db/src/schema.int.test.ts`               | Its tables' columns and its checked values (two slots)                             |
| `packages/api-contract/openapi.yaml`               | Its tag, its paths, its parameters, its schemas (four slots)                       |
| `packages/api-contract/components/parameters.yaml` | Its path parameters (`ClientId` and `PickupId` exist)                              |
| `apps/api/src/features.test.ts`                    | Its API folder's name, on the line below its slot                                  |
| `packages/e2e/src/control.ts`, `seed.ts`           | Its control routes and seeds for UI tests                                          |

The pieces with a slot are pickups (P2), money (P5a), backups (P6), and client updates (P7).
Everything else a piece adds is a file of its own: its API folder, its worker file, its contract
`paths/` and `schemas/` files, its migration, its doc. Their docs and their rows in
[architecture.md](../architecture.md) are already there, so a piece fills in its own doc and
does not edit the overview. `packages/consignment`, registered here as an empty workspace (the
root `tsconfig.json`, the API's dependencies, the lockfile), now holds the money piece's rules
([consignment.md](consignment.md)).

After a rebase onto a `main` that changed the contract, run `npm run contract:generate` and
commit the result; never merge generated files by hand.

## Open items

- **The iPad's Everyone and sold cards.** Until the next app install, Everyone on the iPad
  keeps a sold item in its code's place within its client's group, and a sold card shows the
  list price and "Sold" without the sale's price and day
  ([The order of a page](#the-order-of-a-page) says what the app needs).
- **The unused column.** `client.next_code_number` is no longer read or written
  ([The next code](#the-next-code)). Drop it in a migration of its own once no server from
  before 2026-12-16 can still be running.
- **The apps' test fakes.** `FakeClientsService` (iPad) and `fake-server.ts` (web) still count a
  client's next code up and never back. No test of theirs takes a code back, so they pass;
  bring them in line with the server when either app is next changed.
- **The iPad's next code field.** The installed build shows a client's next code and cannot
  set it. With the next app install: a Next code field in `ClientEditorView` that calls
  `setClientNextCode`, and `nextCodeNote` under the next code on the client's page
  ([A next code the seller set](#a-next-code-the-seller-set)).
- **A second copy's code at the answer.** After a "same item" answer the code is in the
  listing's text until the seller gives the item she kept its code
  ([Where a next code comes from](#where-a-next-code-comes-from)). The import could give an
  item still under "To sort" that code at the answer (`joinSecondCopy` in `@listora/imports`).
- **Backups** do not carry a next code the seller set (`client.next_code_from`); after a
  restore the next code follows the items.

- **The Depop API adapter** (dormant until Depop grants access) names a listing after the code in
  its content, and Depop never takes a name twice. A client code can be typed again after its
  item was deleted, where a system code is never reused. Before that adapter goes live, name its
  listings after the system code.
- **Moving a sold item** changes whose sale it is: its unpaid line follows it to the new
  client's statement when that client was added before it sold, and otherwise the sale becomes
  the seller's own ([consignment.md](consignment.md#statements)). An item with a sale already
  paid out stays its client's until that payout is undone
  ([consignment.md](consignment.md#an-item-with-a-paid-out-sale-stays-its-clients)).
- **A client who leaves.** There is no archived state; a client with items stays in the list.
- **Privacy docs.** [privacy.md](privacy.md) and the legal drafts do not mention clients'
  contact details or their signed agreements yet.
- **The camera's reason.** `NSCameraUsageDescription` in `apps/ios/project.yml` names item
  photos and label scans; it should also name a client's signed agreement before the App Store
  build.
