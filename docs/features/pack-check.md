# Pack check

An optional mode, off until the seller turns it on in Settings > Pack check, that checks each
package's shipping label before it ships. It answers the problem the product owner raised: a
printer that prints a label twice, and a label stuck on the wrong package, so one buyer gets two
packages and another none. Pack check only ever **reads** the marketplaces; it never changes a
listing or an order.

Code: `packages/pack-check` (the scan rules, the to-ship list, packing, label reads' records,
label prints, the setting, and pulling in `pulls.ts`), `packages/automation/src/label-reads` and each marketplace's
`labels` script (the reads themselves), `apps/api/src/pack-check`, the activity timeline's
`package` entries (`packages/activity`), and the iPhone's `PackCheckFeature` (with the "Print
sticker" button in `InventoryFeature`, "Pack orders" and the sale screen's "Pack this order" in
`SalesFeature`, and the package photo in the sale's "How Listora found it").

## How it works, for the seller

Settings > Pack check and the first opening of Pack orders (then its "How it works" button) show
the same four steps (`PackCheckExplainer`):

1. **A sticker for each item**, printed from the item's screen when it is listed and stuck on its
   bag; its QR code holds the item's system code.
2. **The label and its stickers, together**: when it sells, Pack orders prints the marketplace's
   shipping label with that order's stickers in one job, so they always match; where Listora
   can't get a marketplace's label, Open label takes the seller to the order there.
3. **Scan when you want to check**: any order can be packed with one tap, without scanning. When
   she isn't sure, green is this order's package; a red stop is another order's label or one
   already used.
4. **A second copy is caught**: Listora asks before printing a label again, and a copy scanned
   on another package is stopped.

Before October 30, 2026 the only way to print a sticker was the item screen's "Print sticker",
below its marketplace cards and Money (off the first screen on a phone), and the after-listing
offer; Pack orders offered no printing at all, so sellers couldn't find it.

## The to-ship list

`listPackOrders` lists every package to pack (`isPackOrder`), newest first, at most 200: a sale
that still stands and is not shipped (`detected` or `confirmed`, sold in the last 60 days) whose
marketplace's order page doesn't say it shipped or was canceled there (a refunded Depop order
never shows, whatever its parcel says). A sale from the seller's sales history is recorded only,
except one its order page says still waits to ship: an order sold before Listora watched the
marketplace and not shipped yet is a package all the same. Each comes with its items (title, client
code when it has one, shelf code, photo), the buyer's first name, the label, and whether it is packed. A packed order
stays on the list for a day, so a packing session shows what it packed. `labelStatus` and
`packStatus` are the server's words ("USPS •••• 8490 (from Depop)", "Packed 12 minutes ago
(label and sticker matched)"); the app shows them as given. The app opens it from Sales >
Pack orders (shown while Pack check is on) and from Settings > Pack check.

## On the sale's screen

A sale's own screen (from Sales or from the item) leads with its order's next step, whether Pack
check is on or off ([today.md](today.md#sold-items)):

- **To pack**: Pack is the main step, with one tap, and Already Shipped is below it. While Pack check
  is on, "Scan to check" is there too: it opens the same packing flow as Pack orders, for this
  order alone, with the order's "Print label and stickers" (or Print sticker, or Open label) above
  the scan.
- **Packed**: Already Shipped is the main step, with "Undo packed" below it. While Pack check is on
  a Package section says when and how, in the server's words ("Packed 12 minutes ago", with "(label
  and sticker matched)" for a scanned one, or "Check this package" when the marketplace shows
  another label), with its label and whether a package photo is kept. "Open package" opens the flow
  on its package (the photo, the packing slip, unpack).
- **Shipped**: "Undo shipped", when she said so herself.

The Package section and the scan come from `getPackOrder`, any of the account's sales, packed or
not, also after its day on the to-ship list. While it loads, or when it couldn't, Scan to check is
still offered, which reads it again first and says why when it still can't (`SaleSteps`,
`SalePackModel`). The app reaches the flow through `SalePackEntry` in `SalesFeature`, which
`AppDependencies` builds from `PackCheckEnvironment`.

## Reading labels

A label's tracking number and the buyer's first name come from the marketplace's own order page,
read through the seller's session where the connection's automated steps run: on the seller's
iPhone for Depop, Poshmark, Mercari, and Vinted ([phone-execution.md](phone-execution.md);
Vinted's only in Test mode until its live test, [vinted.md](vinted.md#shipping-labels-and-pack-check-m8)). A read is
`phone_work` with purpose `label_read`, one per connection; the phone's claim picks up to 10
orders that need one (`ordersToRead`): unshipped, not packed, sold in the last 30 days, with no
label yet, and not read again sooner than 30 minutes after a read that found no label, 15 after
a failed read, or 6 hours after one that didn't find the order. A sale from the sales history is
read once, for whether it still waits to ship, and again only if it does. The result is a
`sale_label` row per order: the label, and how the order stands on the marketplace when the page
says (`order_state`: `to_ship`, or `shipped` or `canceled`, delivered and refunded included). The
date it must ship by becomes the sale's `ship_by`, and an order the page says shipped is marked
shipped, as a sale check records it. Reads are asked for when a sale check records a new sale
(with Pack check on), when Pack check is turned on, and each time the to-ship list opens
(`refreshPackLabels`); the app then runs the phone's work and lists the orders again a few
times. A connection whose steps
run in the cloud is not read (no marketplace with a label read may run there today); its labels
are scanned instead.

What each marketplace's page gives, as read on the owner's accounts (2026-10-27):

| Marketplace | Where                                                                                                                                                 | Verified                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mercari     | The order page, `/transaction/order_status/<item id>/` (the sold tab's "View order")                                                                  | Read-only on the one real sale (delivered): the order was found and the buyer's first name read. Neither that page nor the help center's tracking page shows a tracking number for a delivered order, so it read as "no label". An open order's "Tracking" line is read where the shipping block shows one; not seen on a real order yet. |
| Depop       | The receipts Depop's sold items page loads, `webapi.depop.com/presentation/api/v1/receipts/?role=seller`, page after page (`&after=<page_info.last>`) | Read-only on a seller's shop with sales (2026-10-28): see "Depop's receipts" below. A receipt that isn't in this shape fails the read visibly (`element_missing` evidence).                                                                                                                                                               |
| Poshmark    | `/order/sales` (the Seller Hub's sales), `$_order_list.userSales.data.sales_summary`, then an order's own page                                        | The empty list ("You have not sold anything yet.") is real; the account never sold. Orders are read by field names (`adapter/label-fields.ts`).                                                                                                                                                                                           |

Vinted's is read from each order's web API record (its `shipment`), modeled until Vinted's pages
are mapped: the carrier (USPS, FedEx, or SpeedX), a label or a QR code shown at the counter
(`label_format`), and the ship-by date, else 5 business days after the purchase
([vinted.md](vinted.md#shipping-labels-and-pack-check-m8)). A Vinted order also carries the
server's `shippingNote`: the days to ship and the extension the seller can ask the buyer for, as
information.

A read never guesses: a value counts only under a field that names it, and a number must be a
tracking number (`canonicalTracking`). A failed read leaves the order to be scanned.

### Depop's receipts

One receipt per purchase (`depop/pages/receipts.ts`):

- **The order.** Its `purchase_id`, the id Listora names a Depop sale by. A sale Listora named
  otherwise is found by its items: a receipt names them only by numeric `line_items[].product_id`,
  so the seller's sold listings give each product's slug, Listora's listing id.
- **Whether it is to ship.** The receipt's `status` only: `shipping_pending` is to ship;
  `shipped`, `delivered`, and `delivered_pending_feedback` are shipped; `refunded` is canceled.
  Never the parcel's `parcel_status`: a refunded order's parcel can still say
  `AWAITING_SHIPPING`.
- **The label.** Its parcel's `tracking.reference`, by `shipping_provider` (`USPS`), with the
  parcel's `shipping_deadline` (the sale's ship-by date), `label_expires_at`, and the label's
  file where the parcel names one on Depop's site ([Printing the label](#printing-the-label)). A bundle is one
  purchase with several items and one parcel: one package with one label, so the bundle's one
  sale is packed once, and the duplicate-print guard stops a second print of its label. A
  purchase whose parcels show several tracking numbers is not one package, so it reads as having
  no label, and the seller scans the one on the package.
- **The buyer.** `buyer.first_name` only; the receipts' name, address, and username are never
  read.

Verified read-only on the seller's shop with sales (2026-10-28 11:10Z, through the machine-wide
Depop pacing, Listora's own scripts in the phone runtime's page backend): the sales history read
found 53 sales, 4 not shipped (one a bundle of 4 items); the label read found all 4 to ship, each
with its USPS label, deadline, and label expiry, and the bundle's one label for its 4 items. Fed
into Pack check, the to-ship list showed those 4 orders (3 of them from before the shop was
linked), each "USPS •••• NNNN (from Depop)" with its ship-by date. Before this, it showed
none: the read failed on the receipts' shape, and the 3 older orders were left out as sales
history.

## Scanning

The camera (VisionKit's `DataScannerViewController`: Code 128, QR, Data Matrix, PDF417, Code 39,
EAN-13) reads the label's barcode; the seller can also type the number. `checkPackScan` (only
reads) says what the scan means for the order being packed, or, with no order chosen, which order
the label is for:

- **The label's number** (`tracking.ts`): a USPS IMpb barcode is `420`, the ZIP, then the
  tracking number, often with a `]C1` symbology identifier or an FNC1 separator; those go
  (`canonicalTracking`). A scan matches a known number when it is that number or a longer barcode
  ending with it (FedEx), never a number shorter than 10 characters.
- **Verdicts** (`verdict.ts`): `match` (green: "This label is for the black Shaka Wear tee, 2XL";
  only this lets the app offer Packed), `wrong_order` (a red stop: "This label is for the Free
  People dress. Do not use it on this package."), `already_packed` (the label went on a package
  already: when, and on which order's), `sticker_mismatch`, `unknown_label` (Listora has no
  label for the order: the photo check), `sticker_scanned`, `not_a_label`, and `found`.
- **Item stickers**: scanning the item's sticker with the label makes the match exact (the item
  in the box is the order's); without one, the item's photo, shown large with every answer, is
  the seller's check.

## Packing

### With one tap

Scanning is a check, never a step she has to take. `markSalePacked` (Pack on Today, on the sale, and on
the item; "Pack without scanning" in a packing session) records the package with `matched_by`
`hand` and no label number: which label went on it is not known, so none is claimed, and a label
scanned later still names its own order. It works while Pack check is off, too. The order leaves To
pull and shows as packed everywhere, as a scanned one does. The contract requires a package's
`trackingNumber`, so an app from before this reads an empty one, which it never shows.

### With a scan

`packOrder` records which label went on the package, after checking the scan again inside the
transaction under a lock on the sale, so a stale screen or a second phone can't pack the wrong
label. The **duplicate-print guard** is the database's: `sale_pack` is unique per order and per
tracking number, so a label is packed once; a second print of it scanned on another package is
`already_packed` ("It went on the package for the black Shaka Wear tee, 2XL 12 minutes ago. If
your printer printed it twice, throw this copy away."). A label Listora doesn't know is packed
only with `photoCheck` (the seller compared the item with the order's photo): the scan becomes
the order's label (`source` `scan`), and a later marketplace read that shows another label
marks the package to check again (`labelMismatch`). `unpackOrder` takes it off to pack again.

The app packs one order (a card, or the sale's "Pack this order") or a batch (Pack all) in turn;
ending a session names the orders still not packed, so none is forgotten. A session of an order
already packed opens on its package. Before each scan, the order's stickers and label print from
the session too ([Printing the label](#printing-the-label)).

## Pulling

A stage before packing, asked for by the product owner (2026-12-16): gather what sold from the
shelves in one trip, then pack with the shipping label alone. Until then the only place an
item's sticker was scanned was the packing table. It works while Pack check is on.

### At the shelf

`pullItem` takes what the camera read from an item's sticker, or the item's code as the seller
typed it, and answers at once in the server's words (`PullScan`: a large `headline`, a smaller
`detail`, a `tone` for the color and the sound). `readPullCode` reads the code: the sticker's
`LISTORA:<SKU>`, the system code alone, or the code she reads on the sticker however she types
it (`JR14`, `jr 14`, and `JR-014` are all `JR014`; `typedClientCode` in `@listora/db`). Only the
first answer below changes anything:

| The item                                                           | Verdict          | Tone            | Headline                                                                                           |
| ------------------------------------------------------------------ | ---------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| Sold, its order waits to ship                                      | `pulled`         | `success`       | "Sold on Depop on Dec 15. Ready to pack." ("... 1 of 3 items of this order pulled." until all are) |
| Not sold                                                           | `not_sold`       | `failed`        | "This one has not sold. Leave it on the shelf."                                                    |
| Pulled before                                                      | `already_pulled` | `neutral`       | "This one was already pulled 5 minutes ago."                                                       |
| Its order is packed                                                | `packed`         | `neutral`       | "This one is already packed."                                                                      |
| Its order shipped                                                  | `shipped`        | `neutral`       | "This one already shipped."                                                                        |
| Its sale was canceled, refunded, or returned                       | `canceled`       | `failed`        | "Its sale on Depop was canceled or refunded. Leave it on the shelf."                               |
| Sold, with no order Listora knows waits to ship                    | `not_waiting`    | `neutral`       | "Listora has no order waiting to ship for this one."                                               |
| A bin's sticker                                                    | `bin_sticker`    | `action_needed` | "That is a bin's sticker."                                                                         |
| A code no item of the account has (a label, another seller's code) | `unknown_code`   | `action_needed` | "That is not a Listora sticker.", or "Listora has no item with the code JR999." for a typed code   |
| Pack check is off                                                  | `off`            | `action_needed` | "Pack check is off." with "Turn it on in Settings, under Pack check, to pull your sold items."     |

The day is the seller's own: the app sends its time zone (`timeZone`); without one, the zone the
morning summary's setting keeps, else UTC. An order waits to ship by the to-ship list's own rule
(`isPackOrder`), so a refunded Depop order is never one to pull. An item whose sale was canceled
and that is for sale again is simply not sold. `checkPull` answers the same without recording
anything (`to_pull` where a scan would pull), for a screen that shows one item and offers to
mark it ready.

### What a pull is

One `sale_item_pull` row: the item is off the shelf for that order, who took it, and when.
Nothing else: a pull never changes the item, its code, its bin, its listing, its price, the
sale, or anything on a shop, and it starts no read and no task
(`pulls.int.test.ts`, "changes nothing she set up", compares every row of the seller's items,
listings, clients, bins, sales, labels, history, tasks, and marketplace work before and after
the whole stage). An item sells in one order at a time, so it is pulled for exactly that order.
A pull, "Put it back", and packing all take the sale's row lock: three devices scanning one
sticker at the same moment pull it once.

**Put it back** (`putBackItem`) ends the pull: the item is to pull again and its order is no
longer ready. The record stays (`put_back_at`), so the activity keeps both. Once the order is
packed it is `409` until the order is unpacked; an unpacked order whose items are still pulled
is ready again.

### To pull

`listPullItems` is the items of the to-ship list's orders that are still on the shelf, grouped
by bin in walking order: the bins by their code as people read it (`B-2` before `B-12`), the
items in no bin last ("Not in a bin"), and each bin's items by the code on their sticker. Each
comes with its bin, its code, its photo, "Sold on Depop on Dec 15", and how many of its order's
items are pulled. `toPull`, `pulled`, and `readyOrders` count down as she scans, and `summary`
says it in words ("3 items to pull from 2 bins. 2 pulled so far.", "Everything is pulled. 2
orders are ready to pack."). While Pack check is off the list is empty and `summary` says how to
turn it on.

The same answer lists what is already off the shelf: `pulledItems`, the items pulled for orders
that are not packed yet, the one pulled last first, each with the same photo, code, sold day,
and order counts as a row to pull (`item.pulledAt` says when). `pulledSummary` is the line over
them ("2 items are off the shelf for their orders. Put one back if it should stay on the
shelf."). Any of them can be put back (`putBackItem`), not only the last pull. An item leaves
the list when its order is packed (what is in a package is put back only after Unpack), and the
list is empty while Pack check is off.

### Ready to pack

A `PackOrder` whose items are all pulled has `pulls.ready`, and its `packStatus` reads "Ready to
pack"; one with some pulled reads "1 of 3 pulled". An order nobody pulled reads exactly as before
pulls: `pulls` and each item's `pulledAt` are absent and `packStatus` is "Not packed". The
clients sort or filter the list by `pulls.ready` (it is one answer of at most 200 orders).

### Packing a pulled order

A client that packs pulled orders with the label alone says so on each call (`usePulls` on
`checkPackScan` and `packOrder`). For an order whose items are all pulled, its label is then a
match by the pull ("The label matches this order, and you pulled its item from the shelf for it.
Tap Packed."), recorded as `matchedBy` `pull`, with no sticker asked for. The label is checked
exactly as without it: another order's label, a second copy of a label already on a package, and
a label Listora doesn't know are answered and refused as ever. An order with an item still on
the shelf is packed as before: by its label, with the item's sticker for an exact match. Under
the sale's lock, an item put back a moment before never counts.

**The installed app** (the build at commit a4e732bd) sends no `usePulls`, so every answer it gets
is the one it got before pulls existed: `installed-app-packing.int.test.ts` runs its whole
packing flow (two Depop sales and their labels read through the phone runtime, both orders
packed, a second copy stopped, the sale's screen, unpack) and holds every answer to
`installed-app-packing.golden.json`, recorded from the server before this stage. The only words
that build can newly show are a pulled order's "Ready to pack" or "1 of 3 pulled" in place of
"Not packed", once something was pulled from the website or a newer app.

### On the website

To pull is a page of the website (`apps/web/src/features/pulls`, "To pull" under Sales in the
side list): the same list by bin, with each item's code, photo, and "Sold on Depop on Dec 15",
and the server's one line above it. With no camera there, she types the code on the sticker
("Code on the sticker", then Mark as pulled) or presses a row's own "I pulled it", which sends
that item's sticker code. The answer shows as the server sent it, green for one to take and red
for one to leave, with "Put it back" under a pull just made. Under the bins, "Pulled" lists the
items already off the shelf in the server's order under the server's line, each with its own
"Put it back"; with nothing pulled the page has no such list. While Pack check is off the page
says so in the server's words and offers "Turn Pack check on". The page words, counts, and
dates nothing itself.

### In the activity

Each pull and each put back is a `package` entry on the item's timeline and on the sale's
(`packages/activity`, from `sale_item_pull`): "Pulled for its Depop order" with "Robin took
JR014 (Shaka Wear tee) from bin B-12.", and "Put back". The person is named by their name in
Listora, or "You" without one. A package matched by the pull says so.

### In the app

Sales > Pack orders has "Pull items" above the orders (`PullItemsView`, `PullItemsModel`, in
`PackCheckFeature/Pulls`). The camera stays open on the shelf and every sticker it reads is sent
as one scan (`PullCamera`, the app's one scanner, `ScannerPane`, kept reading; the scripted
codes stand in for it in UI tests), in either form a sticker holds; a sticker held in front of
it is not sent again for 3 seconds. The answer is the server's, large and in its tone's
color, with the item's photo, code, and bin, and it is heard and felt without looking
(`PullFeedback`: two rising notes and a success tap for an item to take, one low note and a
failure tap for one to leave, one short note for the rest; the sounds are made in the app and
respect the silent setting). Under a pull, "Put it back" undoes it with one tap. A code can be
typed instead. The To pull list sits under the camera, bin by bin in the server's order, and is
read again after every scan, so it counts down. Under it, "Pulled" (`PulledListSection`) lists
the items already off the shelf in the server's order under the server's line, each with its
own "Put it back" (`PullItemsModel.putBack(_:)`): any pulled item goes back with one tap, not
only the last one, and the lists are read again. Put it back asks for no typed word: it deletes
nothing, and one more scan pulls the item again. A scan that did not reach the server says so,
and Try again is the same scan (the same `Idempotency-Key`). With Pack check off the screen
shows the server's sentence and opens Settings > Pack check.

The item a scan named, and each row of To pull and of Pulled, opens the item's own screen
(`PackCheckEnvironment.itemScreen`, which the app sets to Inventory's), so a sticker scanned
here leads to the item as one scanned with Scan a sticker does. While an item's screen is open
over Pull items the camera is off, so a sticker left in its view pulls nothing; back on Pull
items the lists are read again.

On Pack orders an order shows the server's "Ready to pack" or "1 of 3 pulled", and once any
order is ready a switch shows all the orders or only the ready ones, which "Pack N ready orders"
then packs in turn. The packing session of a ready order says its items were pulled and offers
only "Scan the label"; any other order's session is as before. This build sends `usePulls` with
every scan and pack.

**On the item's own screen.** `PackCheckEnvironment.itemPull(sku:)` is the same stage for one
item (`ItemPullModel`): nothing unless the item sold and waits to ship, then the server's
sentence ("Sold on Depop on Dec 15. It needs to ship." with "Pull it from bin B-12 to get its
order ready to pack.") and "I pulled it", and once pulled "Put it back". Pulling first is an aid: Pack
works without it. The item's screen
keeps one for a sold item while it shows (`InventoryEnvironment.pulling`, an `ItemPulling`),
reads it once the item is known and again on a pull to refresh (`checkPull`, which records
nothing), and draws its row under the sale (`ItemSaleBanners`); the row takes no room for an
item that shipped or while Pack check is off. The screen reads it itself because a row that
shows nothing cannot start its own read. So Scan a sticker (Today, Inventory, the iPad's
Camera) on a sold item's sticker opens the item with "Ready to pack" on it: the item is marked
from there ("I pulled it"), without opening Pull items.

## Item stickers

A QR code holding the link `listora://item/<SKU>` (the system code, which only a scanner
reads), the item's
client code when it has one ([clients.md](clients.md#where-the-seller-sees-a-code)), its bin
("Bin B-12"), and the title, printed through
AirPrint on a 2.25 × 1.25 in or 2.125 × 1 in label roll (Dymo, Rollo, Zebra, Munbyn, Brother) or
a letter sheet of 30 (Avery 5160). Every item has a SKU (`inventory_item.sku` is required, and
an import makes one like any new item), so every item has a sticker. It prints from:

- **The item's screen**: "Print sticker", right under the item's name while Pack check is on
  (below Money while it is off), and offered once just after listing while Pack check is on.
- **Pack orders**: "Print sticker" (or "Print 3 stickers") under each order, for its items, and
  in its packing session.
- **With the order's label** ([Printing the label](#printing-the-label)).

It is also saved as a file from a list, without printing
([Saving a sticker as a file](#saving-a-sticker-as-a-file)).

Bins print their own stickers on the same sheet (`LISTORA-BIN:<code>`), and the to-ship cards and
the packing session say where each item is kept, "Find it: bin B-12"
([storage-bins.md](storage-bins.md)).

The Print sticker screen says what an item's sticker is for, in two sentences: "The sticker goes
on the item's bag. Scanning it opens the item in Listora, and when you pack, scanning it with
the shipping label makes sure the right item goes in the right package."

**Two forms, one item.** Stickers printed before Scan a sticker hold `LISTORA:<SKU>`; the ones
printed since hold the link, so the iPad's own Camera opens the item in the Listora app too.
Every reader takes both (`StickerScan` in `Core`, `stickerSku` in `@listora/pack-check`), so a
sticker already on a bag keeps scanning. The packing table's scanner hands the server the older
form whichever it read, so a server from before the link reads a new sticker; and the server
reads the link as it is, so an app from before the link packs with a new sticker.

### The sticker size

One label size for the account (`sticker_setting.format`, `getStickerSettings` and
`replaceStickerSettings`), which every sticker is made in, by the app and by the website. She
chooses it on the Print sticker screen, in Settings > Stickers, or on the website's Inventory,
and it is the same in all of them. It has nothing to do with whether Pack check is on. Until she
chooses, it is the 2.25 × 1.25 in roll and the answer says `chosen: false`.

The app keeps the last size it knew (`StickerSizeModel`), so a sticker prints and saves with no
connection, and follows the server when the app comes to the front and when a screen that shows
the size opens. A size chosen with no connection is used at once and sent the next time. The
size she had chosen on the iPad before the server kept one stays hers: it goes up the first time
the app asks, unless one was chosen elsewhere since. The website reads the size before it makes
a sticker, and makes none when it cannot be read. Only the choice is kept there: what each size
measures is stated once, in `packages/shared/fixtures/stickers.json`
([the website's sticker](#the-websites-sticker)).

## Saving a sticker as a file

Asked for by the seller (2026-12-22): she keeps each item's sticker as a PDF named by the number
of its code, and before this the only way to a file was the print sheet's own share button, with
the name typed by hand each time.

**Save sticker** is a button on every item's card and row in Inventory and on a client's page,
without opening the item ("Print sticker" stays on the item's screen). One tap:

1. reads the item (`getItem`; a list's row has no bin, which the sticker prints). It only reads:
   no item, code, or listing changes;
2. makes the PDF with `StickerSheet.pdf`, the one place a sticker is made, in
   [the sticker size](#the-sticker-size) she chose. The file is the bytes that call
   gave, so it holds what "Print sticker" prints: the same QR code, the whole client code, the
   same layout. Two PDFs of one sticker differ only in the second each was made at and the id
   the system gives each PDF;
3. writes it into her sticker folder and says where: "Saved to Listora Stickers/JR/8.pdf", with
   Show, which opens Files at that folder.

**The file's place** (`StickerFilePlace`, in `Core`): one folder named "Listora Stickers"; in it a
folder per client, named by the letters of the client's codes; in that the code's number without
its leading zeros. `JR008` is `Listora Stickers/JR/8.pdf`, `JR010` is `.../JR/10.pdf`, `TW025` is
`.../TW/25.pdf`, so the same number of two clients never meets. An item with no client code (her
own stock) is `Listora Stickers/My stock/<its own Listora code>.pdf`. Only the file's name is
short: the sticker in it prints the whole code.

**Never over another item's file.** Saving an item again replaces that item's own file. A file
of the same name that is not this item's sticker is left as it is, and this one is saved beside
it as `8 (2).pdf`, which an alert says. Whose a file is comes from the file itself: the system
code in the QR code on its first page (`StickerFiles.itemCode`), so it holds for a file Listora
saved before a reinstall or on another device.

**The folder.** iPadOS lets an app write into Files only where the seller pointed: the first
save asks "Where should Listora save stickers?", she picks a folder once in the system's folder
picker, and Listora keeps the permission as a bookmark in its settings (`BookmarkedStickerFolder`)
and saves there from then on with no question. "Listora Stickers" is made inside the folder she
picked (a picked folder already of that name is used as it is). Settings > Stickers shows the
folder, opens it in Files, and changes it. When the folder cannot be opened later (moved,
deleted, permission lost) or refuses the file, an alert says so and offers the two ways on:
"Save 8.pdf yourself", the system's save menu with the name filled in, and "Choose the folder
again", after which the sticker is saved there. Nothing fails silently.

The PDF is made and the file written off the main thread (`StickerSaver`).

## Saving many stickers

With items chosen in Inventory (Select), the selection bar has **Stickers** ("Save stickers").
A client's page, and My own, has **Save stickers for what's for sale**: every item there that is
a draft, ready, or listed, however far the page is scrolled; what sold or went back needs none.
One action saves them all (`StickerBulkSaveModel`). She chooses once per action:

- **A file for each sticker** (the default): each goes to its place by the rule above, so a
  client's are in the client's folder.
- **One PDF to print**: all of them in one file, in her label size, in code order, client by
  client (`StickerFilePlace.inCodeOrder`: the clients by their letters, each client's by number,
  her own stock last). On a roll it is a page for each sticker; on the letter sheet it fills
  pages of 30. It is saved in "Listora Stickers" itself, named for what it holds and the day,
  `42 stickers - JR, TW - 2026-12-22.pdf` (`StickerBatchSummary.fileName`), and never over a
  file already there (a second one that day is `... (2).pdf`). Its summary has **Print**, which
  hands that same file to the system's print sheet.

While it runs there is one line of progress ("Saving 12 of 42 stickers") and Stop, which keeps
what is saved and starts no other. At the end there is one summary: "Saved 42 stickers: 30 in
JR, 12 in TW.", then each sticker that was saved beside another item's file of the same name,
and each that was not saved with why (the item could not be read, in the server's words), with
Try again for those alone. A folder that cannot be opened stops the run with the one alert of a
single save, not a failure for every sticker; choosing the folder again saves the rest.

Four items are read at once, and every PDF is made and every file written off the main thread.
The QR codes are drawn with one shared drawing context (making one for each code was most of a
sticker's cost), which draws the same pixels. Each item is read (`getItem`) and never written.

## The website's sticker

The website saves the same sticker: **Save sticker** on each item of the inventory (a row of the
list, a card of the photo wall) hands the browser's Downloads a PDF under the app's file name
(`8.pdf` for `JR008`), and with items ticked (Select) **Save stickers** hands it one zip with
the app's folders (`Listora Stickers/JR/8.pdf`), or one PDF of them all in code order. A browser
saves into its one Downloads folder, so the folders are in the zip and in the words the page
says ("In the app it is Listora Stickers/JR/8.pdf"). A client's page and My own have **Save
stickers for what's for sale**, as in the app. The size is the account's
([the sticker size](#the-sticker-size)). There is no Print button: the page's security policy
lets it show no PDF of its own, so the one PDF is printed from Downloads. Each item is read
(`getItem`) and never written.

**One label, two makers.** The app draws its sticker with the iPad's own drawing
(`StickerSheet`), which works with no connection; a browser cannot run that, so the website has
a maker of its own in `apps/web/src/features/items/stickers/` (the QR code, the PDF, and the
file rule, with no new dependency). What keeps them one label:

- `packages/shared/fixtures/stickers.json` is the single statement of the label: the label
  sizes (and the letter sheet's rows), what the QR code holds, the words, the file names, and
  the folder rule. The app's tests (`StickerFixtureTests` in `Core`, `WebStickerTests` in
  `PackCheckFeatureTests`) and the website's (`stickers.test.ts`) each hold their maker to it.
- The website's maker always gives the same bytes, and the PDFs it makes of the statement's
  stickers are kept beside it (`fixtures/stickers/web-*.pdf`; the website's test fails when its
  maker no longer makes them). `WebStickerTests` reads them with the app's own reader
  (`StickerFiles.itemCode`, the one that says whose a saved file is): each scans to its item,
  has the statement's words, and has its QR code and each word where the app's sticker has them.

**What differs, and cannot be otherwise: the typeface.** The app prints in the iPad's system
font, which cannot be shipped on the web; the website's PDF names the fonts every PDF reader
has built in (Courier Bold for the code, Helvetica Bold for the bin, Helvetica for the title).
Its QR code is drawn as squares, not as a picture.

## Scan a sticker

"Scan a sticker" is at the top of Today and of Inventory (beside its search). The camera, which
is Pack check's scanner, reads one code:

- **An item's sticker** opens the item's screen, with its listings (`getItemBySku` finds the
  item by the system code). Back is the scanner again, for the next sticker.
- **A bin's sticker** opens the bin, with what is in it.
- **Anything else** (a shipping label, another app's code) says "That is not a Listora sticker"
  and what it read. A sticker whose item or bin Listora does not have says so, and a lookup that
  failed says why; each has "Scan another sticker".

It only reads: nothing about the item, the bin, or a listing changes. The first time it opens it
says what an item's sticker is for (the Print sticker screen's two sentences), until "Got it".
Where the camera can't be used it says so, and that the code printed on the sticker can be typed
into Inventory's search instead.

The link on a newly printed sticker (`listora://item/<SKU>`) opens the same screen on the item
when the iPad's own Camera reads it: iOS offers "Open in Listora", and the app opens the item
(signed out, it shows the sign-in and nothing else). The link names the item by its system code
only; it holds nothing about the item, and it opens nothing without a signed-in Listora account
that owns the item.

## Printing the label

Under each order in Pack orders, and in its packing session, "Print label and stickers" prints the order's shipping label
and a sticker for each of its items in one AirPrint job: the label's own pages, then the
stickers (2.25 × 1.25 in, up to four, with cut lines) on pages of the label's size, so a label
printer prints both on the same roll (`LabelPrintJob`). The label and the stickers that come out
together are always the same order's.

- **Where the label comes from.** The marketplace's own file, which the label read records when
  the order's page names it (`sale_label.label_file_url`, `PackLabel.fileUrl`). The phone
  downloads it through the seller's session there (`SessionLabelFiles`: a plain GET with the
  session's cookies for that host, and Depop's web API bearer token, as the marketplace's own
  page would), only over https to a host the session is for (plain http only to a local
  stand-in in a Dev build), following no redirect elsewhere, at most 10 MB, and only a PDF. It
  only reads a label that already exists: it never buys, makes, or changes one. The file shows
  the buyer's name and address, so it never goes through Listora's server: the server never
  fetches or keeps it, and a phone run's answers (which go to the server) never carry it, which
  is why this download is the app's and not a phone runtime script.
- **The duplicate-print guard.** After a print, the app records it (`recordLabelPrint`, with the
  tracking number it printed, under a lock on the label, refused when the label changed since:
  `409`); the order then shows `PackLabel.printed` ("Label printed 12 minutes ago"), and printing
  the same label again asks first ("a second copy on another package ships one buyer two
  packages"). A new label from the marketplace starts over. A print canceled in the print sheet
  records nothing; one that printed but couldn't be recorded says so, with Try again (the same
  idempotency key, so it counts once). A copy scanned on a second package is still stopped at
  packing.
- **Where Listora can't print it**, the order offers "Open label on Depop" instead: a plain link
  to the order's page on the marketplace (`PackOrder.labelPageUrl`, `labelPageUrl`), where the
  seller prints it there. So does a failed download (not linked on this iPhone, signed out, not a
  PDF).

Per marketplace (2026-10-30, not live-tested yet; the owner tests it on the test shops):

| Marketplace | Prints in Listora                                                                                                                                                                                                                                                                                                 | Otherwise opens                                   |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Depop       | When the receipt's parcel names the label's file on Depop's own site (`label_url`, `shipping_label_url`, `label_pdf_url`, or a `label` / `shipping_label` object's `url`). No real receipt has shown which field Depop uses yet: until the live test confirms one, a receipt that names none opens Depop instead. | `depop.com/sellinghub/sold-items/`                |
| Poshmark    | No: its label read is mapped from an empty sales page only, so where it offers the file is not known.                                                                                                                                                                                                             | The order, `poshmark.com/order/sales/<id>`        |
| Mercari     | No: its order page makes the label when it is printed (`shippingLabelCreation`), so getting the file may not be only a read.                                                                                                                                                                                      | `mercari.com/transaction/order_status/<item id>/` |
| eBay        | No: eBay sells its labels; buying one is not a read.                                                                                                                                                                                                                                                              | `ebay.com/sh/ord/details?orderid=<id>`            |
| Vinted      | When the order's shipment names the label's file on Vinted's own site; never for a QR code, which the carrier's counter prints from. Modeled until M2 maps the order page.                                                                                                                                        | `vinted.com/inbox`                                |

## Package photo

One optional photo of the open package with its label visible, for a claim: the app re-encodes
it without metadata (at most 1600 px) and uploads it through an upload session; `addPackPhoto`
decodes and re-encodes it again (`processImage`'s `listing` image: upright, no EXIF, no
location), stores it, and deletes the upload. It shows in the sale's "How Listora found it" (the
activity's `package` entries) and in the packing screen; `removePackPhoto` deletes it, to take
another.

It shows the buyer's name and address on the label, so it is private
(`packages/pack-check/src/photos.ts`):

- **Stored privately**, under `pack/<random>/package.jpg` (never `public/`, so the CDN cannot
  serve it), with `Cache-Control: private, no-store`.
- **Read through a signed URL.** Every answer that shows it (`PackOrder.pack.photoUrl`, the
  activity's `photoUrl`) carries a URL signed for that request that lasts an hour
  (`PACK_PHOTO_URL_SECONDS`, `ObjectStorage.signedReadUrl`): an S3 presigned GET in production,
  never through CloudFront, answered `private, no-store`; the API's signed `/storage/` GET
  locally. A leaked URL stops working within the hour, and no shared cache keeps the photo.
- **Deleted 60 days after the sale shipped** (`PACK_PHOTO_RETENTION_DAYS`; after it was packed,
  for a sale never marked shipped), past the marketplaces' claim windows, by the worker's hourly
  `pack_photos` job (`expirePackPhotos`), which deletes the object and then clears the record. A
  storage lifecycle rule deletes any `pack/` object after 180 days as a backstop.
- **The photos taken before were public** (`public/<random>/package.jpg`, served by CloudFront
  with a year's cache). The same job, which the worker also queues at every start so it runs
  right after a deploy, moves each one (`movePublicPackPhotos`): it copies the photo to its
  private key, deletes the public object, asks CloudFront to drop that path
  (`ObjectStorage.invalidatePublic`; only the worker may, `STORAGE_CDN_DISTRIBUTION_ID`), and
  then names the private key in the record. Each step is safe to repeat, so a failure leaves the
  rest to the next run; a photo an older API process saved during the deploy is moved within the
  hour.

## Packing slip

An optional slip for inside the package, printed through AirPrint on a 4 × 6 in label or a letter
page: "Thank you, Sarah!", the marketplace's order number, and each item's photo, title, and client
code (when it has one).

## Permissions and wording

The camera is asked for with plain words first ("Listora reads the barcode with your camera. It
doesn't take or keep a picture."), then iOS's prompt (`NSCameraUsageDescription` names packing).
A camera turned off offers Settings and the typed number. Printing uses the system's AirPrint
sheet, which needs no permission; the sticker screen says it shows the printers on the Wi-Fi.

## Local development

Nothing needs a credential. The fake Depop site serves the receipts API in Depop's shape, with
each purchase's one parcel and its label (`FakeDepopSite.sell(slug, soldAt, { trackingNumber,
buyerFirstName, labelFile }, { status })`, `sellBundle(lines, soldAt, shipping)`); with
`labelFile` the parcel names its label's file (`label_url`), which the fake's web API serves as a
4 × 6 in PDF to the seller's session. UI tests set `LISTORA_SCRIPTED_PRINTING=1`: the label is a
test PDF and every print "prints" at once, with no print sheet, and the sticker folder is one
in the app's temporary files, handed over with no folder picker. The local stack's control
endpoint seeds two orders to pack (`POST /pack/orders`), each call with labels of its own in the
double-print fixtures' shape (`packLabels`), so a label one UI test packs is never already used
in the next test or in a retry; the tests scan the seeded numbers. The app's scanner reads
`LISTORA_SCANNED_CODES` (codes separated by `|`) in UI tests. The scanned-label fixtures of the
server tests are in `@listora/pack-check/testing`.

## Tests

- `packages/pack-check`: the barcode layouts (USPS IMpb with and without separators, ZIP+4, typed,
  UPS, FedEx), every verdict and its words, the double print, stickers, and naming.
- `apps/api/src/pack-check/pack-check.int.test.ts`: the list, green and red, the double print with
  when and which order, stickers, the photo check, the package photo in the sale's activity,
  unpacking, label reads asked of the phone, and tenancy.
- `packages/automation`: the label read run on the phone runtime against the fake Depop site and
  recorded, and a receipt that says shipped marking the sale shipped (`phone/work.int.test.ts`);
  Depop's label read across receipt pages, by purchase id or by product, refunded and delivered
  (`depop/adapter.int.test.ts`); and the pages' parsers, Depop's from invented receipts in the
  real shape: a bundle, a refunded order whose parcel waits, several parcels, no label yet
  (`label-reads/parsers.test.ts`).
- `apps/api/src/pack-check/pack-check.int.test.ts` also: one sale's order (`getPackOrder`) not
  packed, packed, and still after its day on the list, and another account's `404`; a history order listed only once its
  page says it waits to ship, refunded and shipped orders never listed, and a bundle packed once.
- iPhone: `SalePackTests` (the sale screen's steps with Pack check off, an order to pack, packed,
  loading or failed, none, and shipped; the package loading and keeping what it shows on a failed
  refresh) and `SalePackingTests` (one sale's order, a packed order opening on its package, a
  print in the session), `PackCheckFeatureTests` (sessions, the double print, the end-of-session summary, retries,
  settings, stickers, slips, the photo's metadata; and `LabelPrintTests`: the label and the
  order's stickers in one job, asking before a second print, a failed download, a canceled
  print, a print recorded once on a retry, the download's session, hosts, and answers) and
  `PackCheckUITests` (the whole flow on the local stack with scanned-label fixtures; how it works,
  each order's print actions, the label printed then asked about again, the item screen's
  sticker on its first screen, and a sale packed from its own screen: Pack this order over Mark
  shipped, then its packed state).
- The app's pulling screens: `PackCheckFeatureTests` `PullItemsTests` (a scan that pulls and the
  list counting down, an item not sold, scan after scan, a sticker the camera still sees, Put it
  back and a refusal, the pulled items listed with the last pull first, any of them put back
  from the list while the rest stay pulled, a put back from the list that is refused, a failed
  scan tried again as the same scan, Pack check off, a list that could not be read, signed out),
  `ItemPullTests` (an item's own screen: a sold item waiting to ship only read until she taps,
  Ready to pack once and Put it back, a failed tap tried again as the same pull, nothing for an
  item not sold or with Pack check off) and `PullToneTests` (which sound a tone is, and that
  each is a playable file); `PullItemsUITests` (on the simulator against the local stack: Pull
  items from Pack orders, a scanned sticker, a bin's sticker, Put it back, typed codes, the
  order ready on Pack orders, and its session packing with the label alone; and a sold item
  opened with Scan a sticker marked Ready to pack on its own screen, then listed under Pulled,
  put back from its row while a later pull stays, and opened again from its To pull row).
- Scan a sticker: `StickerScanTests` in `Core` (an item's sticker in both forms, a bin's, what is
  neither, the Camera's link), `StickerLookupTests` (an item's or a bin's sticker opening it and
  changing nothing, what is not a sticker told with what it read, an item or a bin Listora does
  not have, a failed lookup and the next scan, signed out, what the sticker is for shown once),
  `StickerItemTests` in the inventory's tests (the item a system code names), `StickerScanUITests`
  (the button on Today and Inventory, a shipping label told apart, both sticker forms opening
  the item, and the link opening it from outside the app), and on the server `verdict.test.ts`
  (the link read as the sticker it is).
- Pulling: `packages/pack-check` `pulls.test.ts` (the codes as scanned and as typed, every
  verdict's words, the day on the seller's calendar) and `verdict.test.ts` (a match by the pull
  only for a client that says so, only when every item is pulled, never for a wrong or used
  label); `apps/api/src/pack-check/pulls.int.test.ts` (a scan that pulls, each scan that changes
  nothing and why, typed codes, an order of several items, the To pull list by bin and its
  counts, the pulled items with the last pull first and any of them put back, Put it back,
  packing by the pull and as before, one pull for three scans at once, a
  repeated call, the time zone, Pack check off, the activity, another account, and that nothing
  the seller set up changes); and `installed-app-packing.int.test.ts` (above).
- The website's To pull page: `apps/web/src/features/pulls/pulls.test.tsx` (the bins in the
  server's order and words, a typed code sent as typed with its key and time zone, Put it back,
  the Pulled list in the server's order and words with any of its items put back, no such list
  with nothing pulled, an item not sold, a row's own button, a failed call tried again with the
  same key, Pack check
  off and turned on, the empty states) and `apps/web/e2e/pulls.spec.ts` (the page against the
  local stack's real API in a browser: the list, a code typed with small letters and a space,
  already pulled, Put it back, a code no item has, each row's button, the accessibility scan,
  and a phone's width in the dark); the web pass looks at the screen with the others
  (`e2e/pass/world.ts`).
- Saving a sticker as a file: `StickerFilePlaceTests` in `Core` (the name and folder of every
  kind of code); `StickerSaveTests` in `PackCheckFeatureTests` (the file is byte for byte the
  maker's PDF, in each label size; the folders; an item's own file replaced and another's never;
  the first save's question; a folder that cannot be opened or refuses the file; Show; made off
  the main thread) and `BookmarkedStickerFolderTests` (the bookmark across launches, a deleted
  folder); `StickerSavingTests` in `InventoryFeatureTests` (the sticker a row saves is the one
  the item's screen prints, and saving only reads the item); and `StickerSaveUITests` (the
  button on a card and a row against the local stack, the note, Settings > Stickers, and the
  item on the server the same before and after).
- Saving many stickers: `StickerBatchTests` in `Core` (code order, the sentence, a combined
  PDF's name); `StickerBulkSaveTests` (every sticker in its client's folder and the sentence, a
  sticker that could not be read and Try again, another item's file kept, the first save's
  question, a folder that cannot be opened, Stop, 300 stickers off the main thread with the time
  it takes, and the shared drawing context) and `StickerOnePDFTests` (code order, a page each on
  a roll and pages of 30 on the sheet, its name, a second one that day, items that could not be
  read, a folder that cannot take it, Print) in `PackCheckFeatureTests`; and
  `StickerSavingTests` (the selection bar hands over the chosen items, and a client's page what
  is for sale, read and never written).
- The sticker size: `pack-check.int.test.ts` (one for the account, no item changed),
  `StickerSizeTests` in `PackCheckFeatureTests` (the iPad's own choice kept and sent, the
  website's followed, one made with no connection), and `StickerSaving.test.tsx`.
- The website's sticker: `apps/web/src/features/items/stickers/stickers.test.ts` (the maker
  against the shared statement, the kept PDFs, a page each on a roll and 30 on the sheet, a long
  title, the QR code's fixed patterns), `StickerSaving.test.tsx` (the button on a row and a
  card, the file's name and bytes, the account's sticker size read and chosen, an item that cannot be
  read, the zip's folders, one PDF, and that nothing is written), `apps/web/e2e/stickers.spec.ts`
  (a row's sticker and a ticked item's zip against the local stack's real API in a browser, the
  accessibility scan, and the item the same before and after); and in the app,
  `StickerFixtureTests` and `WebStickerTests` (above).
- Label printing on the server: `pack-check.int.test.ts` (the label's file and the order's page,
  prints counted, a new label starting over, a stale or closed order refused, tenancy),
  `label-reads/parsers.test.ts` (which parcel fields name the file, only on Depop's site), and
  the Depop adapter and phone work tests (the read records the file and never downloads it).

## Data

Migration `20261027234658_pack_check`:

- `pack_check_setting`: one per account, `enabled` (false by default).
- `sale_label`: one per sale: `tracking_number` (canonical), `carrier`, `source` (`marketplace` or
  `scan`), `buyer_first_name` (the first name only; never the buyer's full name or address), and
  the last read's `read_status`, `read_error`, and `read_at`.
- `sale_pack`: one per sale and per tracking number: `matched_by` (`sticker`, `label`, `photo`),
  `sticker_sku`, `packed_by_user_id`, `packed_at`, and the package photo's `photo_key` and
  `photo_added_at`.
- `phone_work.purpose` and `automation_run.purpose` gain `label_read`.

Migration `20261231210000_sticker_setting`: `sticker_setting`, one per account once a size was
chosen: `format` (`roll225x125`, `roll2125x1`, `sheet30`).

Migration `20261028105844_pack_check_order_state`: `sale_label.order_state` (`to_ship`,
`shipped`, `canceled`; null when the page doesn't say) and `label_expires_at`.

Migration `20261030182456_pack_label_print`: `sale_label.label_file_url` (the label's file on
the marketplace's site), and Listora's last print of the label: `printed_tracking_number`,
`printed_at`, `print_count`.

Migration `20261105205205_vinted_labels`: `sale_label.carrier` gains `speedx`, and
`sale_label.label_format` (`label`, `qr_code`; null when the page doesn't say).

Migration `20261217054000_item_pulls`: `sale_item_pull`, one row per time an item was pulled for
an order (`pulled_by_user_id`, `pulled_at`, and `put_back_by_user_id`, `put_back_at` once it was
put back), at most one current pull per item of an order; it holds no buyer data and goes with
its sale. `sale_pack.matched_by` gains `pull`.

All of it is deleted with the account (the package photos with it); the photos also go when the
seller removes them or unpacks the order, and 60 days after the sale shipped
([Package photo](#package-photo)). With buyer data retention on (`BUYER_DATA_RETENTION`, off by
default), the buyer's first name and the tracking numbers go at the same age: 60 days after the
sale is done (shipped, canceled, or returned), the retention job clears
them from the label and the package; the package record stays, and Pack check no longer shows
the order ([privacy.md](privacy.md#retention)).

## Open items

- Poshmark's label read is mapped from its empty page only; map it against a real sale's order
  page when one exists (the read fails visibly until then if the shape differs). The same for an
  open Mercari order's tracking line.
- An order refunded after Listora recorded it leaves the to-ship list, but its sale stays open
  until the seller cancels it; canceling it from the marketplace's word (with the relist question
  that follows) is not done yet.
- An order whose label was read is not read again, so one shipped outside Pack check stays on the
  list until the seller packs or ships it in Listora.
- The label's expiry is recorded but not shown yet ("label expires Nov 24").
- eBay's labels (its Fulfillment API) are not read; eBay orders are packed with the photo check.
- Label printing is live-tested on the owner's test shops next: which receipt field holds
  Depop's label file (a file on another host, such as a storage link, is not taken now), and
  whether Poshmark's order page offers its file as a plain read.
