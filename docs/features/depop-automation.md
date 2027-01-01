# Depop automation

Depop's Selling API is private, and Listora's partner access is not granted yet (gate G-Depop,
[depop.md](depop.md)). Depop permitted the product owner to automate their own account (decision
D1, revised 2026-10-24). So until the API is granted, Listora acts on Depop through the seller's
own browser session, on the seller's iPhone ([phone-execution.md](phone-execution.md); Depop
refuses Listora's cloud browser runner, [automation.md](automation.md)). The code is in
`packages/automation/src/depop/`. The runner's safety rules apply to every step:

- Every action is human-paced: 0.3 seconds before each one, the floor (`DEPOP_PACING`, the
  product owner's call 2026-10-28; 0.3 to 0.8 before), and 0.3 to 0.8 on a read-only shop
  (`DEPOP_READ_ONLY_PACING`, [read-only.md](read-only.md)). Each seller's account gets a limited
  number of runs.
- The first CAPTCHA, bot check, login page, or login-code step stops the run. Listora never tries
  to get past one. The step becomes the user's assisted task, and the connection waits until the
  seller logs in again in the app.
- Passwords are never stored, only the session cookies, encrypted.
- Every change is confirmed by a read-back of the product, as Depop's own pages read it.

## The API comes first

A seller has one Depop connection, and its mode decides which adapter serves it
(`ConnectionAwareAdapter`, [marketplaces.md](marketplaces.md#adapter-model)):

- An `api` connection always gets the Depop API adapter ([depop.md](depop.md)), whatever its
  status (or the assisted adapter while no API adapter is configured). A Depop API connection
  that needs reconnecting is never automated in the meantime.
- An `automation` connection with a working session (`connected` or `degraded`) gets this
  adapter. Without a session, it gets the assisted adapter.
- Linking a browser session to an account whose Depop connection uses the API is refused
  (`ConnectionModeConflictError`).
- An account has at most one connection per marketplace, and the OAuth connect flow
  (`completeAuthorization`, [connections.md](connections.md)) stores a grant on the account's
  existing connection with the mode `api`. So once Depop's connect is wired to that flow (a
  later task), connecting the API over an automation connection makes it an `api` one: the API
  takes over, and its sale checks stop (they run only for automation connections).

Both modes address the same products. A listing posted through the browser is known by its
product slug, and the API adapter addresses a slug through Depop's `by-slug` endpoints. So the
switch needs no data migration ([depop.md](depop.md), "SKUs are listing ids").

## What it does

| Operation  | How                                                                                                                                                                                                                         | Confirmed by                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Create     | Adds the photos to the sell form (`/products/create/`), fills it once Depop's own fill from them is in, reads every field back, then clicks Post. Only that click can change anything.                                      | One read: status, text, price, and change time                |
| Revise     | Fills the edit form (`/products/edit/<slug>/`) with every detail except photos, then clicks Save                                                                                                                            | The same                                                      |
| Price      | Fills only the price on the edit form, then clicks Save                                                                                                                                                                     | The same                                                      |
| End        | **Delete listing** on the seller's own product page, confirmed in Depop's dialog                                                                                                                                            | The product page answers 410 Gone                             |
| Relist     | Posts a **new listing** from the listing's content, under a new slug. A listing still on sale is left as it is.                                                                                                             | The new product reads for sale (`active`)                     |
| Refresh    | A relist ([listing-refresh.md](listing-refresh.md)): posts a **fresh copy** from the listing's content, reads it on sale, then deletes the old listing and reads it gone. A retry finds a copy it already posted by its SKU | The copy reads for sale, changed after the refresh was queued |
| Mark sold  | Not automated: after a sale elsewhere, the auto-delist ends the Depop listing                                                                                                                                               |                                                               |
| Read       | The product's page (for its 410), then the seller's own product from Depop's web API, as the edit page loads it                                                                                                             |                                                               |
| Sale check | The seller's receipts (what the sold items page loads), each sale's listing from the seller's sold listings                                                                                                                 |                                                               |
| Listings   | The seller's listings for sale from Depop's web API, as the selling hub loads them, 24 at a time, up to 25 pages                                                                                                            |                                                               |
| Health     | The selling hub (`/sellinghub/`)                                                                                                                                                                                            |                                                               |

- **Ending is a deletion.** Depop has no way to take a listing off sale and put it back later,
  so Listora ends a Depop listing by deleting it, and a relist is a new product, as with Depop's
  API. A deleted product's page answers 410 Gone, a definitive absence, so the read-back confirms
  the end (and clears the listing's id, so a later relist posts a new listing). A listing that
  is already sold or deleted is not touched.
- **An end is made only when a read says so.** The script clicks Delete listing on the seller's
  own product page (now at `/products/<slug>/manage/`), then the dialog's own Delete listing,
  once, and nothing else; it then reads the listing (up to 4 reads, 3 seconds apart) and calls
  it ended only when Depop no longer shows it for sale. Depop's dialog says nothing either way
  (its own sell pages, 2026-12-19): after a delete Depop leaves the listing for the seller's
  shop page, which can show a dialog of its own ("Protect your account", with Close, Enable it
  now, and Remind me later: the seller's to answer, and Listora never clicks in it), and Listora,
  which waited for no dialog at all on the page, reported a listing that was deleted as "Depop's
  product page kept its Delete listing dialog open"; and a click 31 seconds after a listing was
  posted deleted nothing, with the dialog left as it was. A listing Depop still shows for sale
  after the click is said to be so: "Depop did not end this listing when Listora asked: it is
  still for sale on Depop." The first attempt tries again on its own; a later one fails with a
  Retry (`still_listed`). A refresh's old listing is deleted and read the same way.
- A sold or deleted listing cannot be edited. Listora refuses those steps and tells the user to
  relist the item as a new listing.
- `listListings` reports each listing exactly as a read by its slug would, with its revision.
  Sold and deleted listings are not among those for sale. It reports `complete: false` when the
  page limit is reached.
- A sale check reports each purchase as one order, named by Depop's purchase id (a bundle is one
  order with each item at what it sold for), as its receipt shows it (`sales.ts`,
  `pages/receipts.ts`): the sale time, what the buyer paid (an accepted offer is less than the
  listing's price), Depop's fees (what it paid less what the seller is paid, `seller_amount`),
  and whether it shipped. A refunded or canceled purchase is no sale, and a
  listing the seller marked as sold has no receipt: it sold somewhere else. Each line's listing
  (its slug, text, photos, and size) comes from the seller's sold listings, for the sold item
  Listora makes of a sale it had no listing for ([sales.md](sales.md#sales-history)).
- Once per connection a sale check also returns the listings the seller marked as sold by hand
  (`readSold` in `sales.ts`, the `sold` script, [sales.md](sales.md#sold-outside-the-marketplace)):
  the same pass over her sold listings, read to its end instead of stopping at the receipts'
  products, takes each one whose status is `MARKED_AS_SOLD` and that no receipt of the read
  names, as the list shows it, with Depop's last change time as when she marked it. Nothing of
  a sale comes with it: Depop has none.
- **Boost is never turned on.** The sell form's "Boost your listing" adds a 12% fee when the item
  sells. Listora turns it off if Depop drew it on (a test listing on the owner's account once
  came out boosted), and checks it is off before posting.

## Reads: Depop's own web API

Depop's pages load their data from Depop's web API (`webapi.depop.com`), sending the session's
token (the `access_token` cookie) as a bearer token. Listora reads the same way, in the page,
through `PageDriver.apiGet` ([automation.md](automation.md#how-it-works)), only ever with a GET
(`pages/api.ts`; every change still goes through Depop's pages):

- **One product**: `GET /presentation/api/v1/products/by-slug/<slug>/edit-listing/`, what the
  edit page loads: the product's `status` (`STATUS_ONSALE` is `active`, `STATUS_SOLD` and
  `STATUS_MARKED_AS_SOLD` are `sold`, `STATUS_DELETED` and `STATUS_BANNED` are `ended`), its whole
  `description`, its `pricing` (the price a buyer pays now, `final_price_key`), and its
  `updated_at`. Only its seller gets it; Depop answers 404 for a product it deleted.
- **The seller's listings**: `GET /api/v1/shop/products/?statusFilter=selling` (and `sold`), what
  the selling hub loads: newest first, 24 at a time with a cursor, each with its `id`, `status`,
  `description`, `price`, `sizes`, `pictures`, and `dateUpdated`. A sold listing's status is
  `PURCHASED` (a buyer bought it; `STATUS_PURCHASED` in its edit data) or `MARKED_AS_SOLD`.
- **The seller's receipts**: `GET /presentation/api/v1/receipts/?role=seller&limit=24`, what the
  sold items page loads, newest first, the next page `&after=<page_info.last>`: each purchase's
  `purchase_id`, `status` (`shipping_pending`, `shipped`, `delivered_pending_feedback`,
  `delivered`, `refunded`), `sold_timestamp`, `items_amount`, `seller_amount`, `is_bundle`, and
  `line_items`
  (each its `product_id`, text, and photo); one receipt
  (`/presentation/api/v1/receipts/<purchase id>/`) gives a bundle's `lines` with each one's
  `slug` and `product_amount`. Each receipt's `parcels` (one for a bundle's items too) give its
  label: `tracking.reference`, `shipping_provider`, `shipping_deadline`, and `label_expires_at`.
  Receipts also name the buyer and where it ships; Listora reads only the buyer's first name and
  the parcel, for Pack check ([pack-check.md](pack-check.md), "Depop's receipts").

A read opens the product's page first: a 410 Gone there is the definitive absence the end is
confirmed by, and a 404 never counts (it could be a listing not visible yet, as Depop says of its
API: "A newly created listing can take a short time to become retrievable"). For a product the
API doesn't give its seller, the page's own data is read instead (`product-page.ts`, its App
Router rows and schema.org price), without a change time.

**Freshness.** Each read carries Depop's last change time as its revision
(`readFreshness: 'revision'`, [operations.md](operations.md)), so one matching read confirms a
change. Before 2026-10-27 the pages showed no change time, and every change was confirmed by two
matching reads 15 seconds apart.

## Finding a listing again

Depop's sell form has a SKU field, but Depop takes a SKU only once, even after the listing is
deleted (a relist under the same SKU is refused, "There was a problem listing your product",
2026-10-27). So the field stays empty, and the scripts put a line that names the listing's SKU
into the listing text, after the copy and before the hashtags (adapter/sku-line.ts, shared with
Mercari, [mercari.md](mercari.md#finding-a-listing-again)):

```text
Classic trucker jacket in medium wash.

SKU: AJ-000184

#vintage #denim
```

Reads remove the line and the hashtags again, so the description Listora checks is the listing's
own copy. After a Post, Depop's Done page doesn't name the new listing, so the same run looks for
the line among the seller's newest 24 listings for sale (one API read). A create whose answer was
lost, and every later attempt of a create or relist after one that may have posted
(`mayHaveApplied`, [operations.md](operations.md)), first looks for it the same way, and reports
that listing instead of posting a second one. The line counts against Depop's 1,000-character
limit, so validation keeps 71 characters free for it: the copy and hashtags can be at most 929
characters.

## The taxonomy

Depop's whole category tree and the sell form's fields for each kind of category are versioned
data in the repository, `taxonomy/taxonomy.json`, read from Depop itself:

- every department (Men, Women, Kids, Everything else), its categories (Tops, Footwear, Home,
  Beauty, Art, Toys, ...), and each one's product types: 281 in all (2026-10-27);
- for each product type in each department, its US size list (13 lists: men's tops, bottoms with
  waists in inches, `32"`, shoes in halves, `US 9.5`, women's numeric `00` to `36`, bras, kids'
  ages and shoe ranges, ...), with every label exactly as the form offers it, or none;
- the item specifics the form offers for it (material, occasion, fit, bag type, ...), and every
  attribute's values with how many the form takes (colours: 2, materials: 4, styles: 3, ...);
- the hashtags Depop's form refuses.

`npm run depop:taxonomy --workspace @listora/automation` refreshes it (`taxonomy/refresh.ts`): in
a background tab of a Chrome where a seller is signed in to Depop (`DEPOP_TAXONOMY_CDP_URL`,
`.env.example`), it reads what the sell form loads (`/presentation/api/v2/search/filters/category/`,
`/presentation/api/v1/attributes/`, `/presentation/api/v1/attributes/categories/size-mapping/`,
`/presentation/api/v1/listing/banned-hashtags/`), the way the form reads it, and writes the US
names and sizes. It only reads. Refresh it when a listing stops with "has no category group" or
"offers no size", review the diff, and commit it with the mapping changes `mapping.test.ts`
then asks for.

The sell form follows the same data: Kids shows no gender picker on the web, every field but the
category, size (for sized product types), condition, price, and shipping is optional, and the
package size defaults to Depop's choice for the category (left as it is).

## Mapping Listora's details to Depop's

The mappings are tables in the repository, checked against the taxonomy by `mapping.test.ts`.

- **Text.** Depop listings have no title. The description field gets the copy, the SKU line, and
  the hashtags (`depopDescription`, shared with the item analysis and the API adapter). Listora's
  title is never posted and never read back (`capabilities.title` is `none`).
- **Category** (`categories.ts`): each of Listora's canonical categories names Depop's category
  and its product types in order of fit, and the first that Depop offers in the item's
  department is the one: women's items go to Women, men's and unisex ones to Men (Depop has no
  unisex department and lists unisex clothing under Men), kids' to Kids, and home items to
  Everything else whoever they are for. A men's blouse is a Shirt (men's tops have no Blouses),
  women's underwear Panties and men's Boxers and briefs. The test checks every canonical category
  in every department maps to a product type Depop offers there, except the few Depop has none
  for (a men's dress, kids' underwear, kids' suits). Those, and `other`, need the listing to name
  its category itself (`variant.categoryRef`): Depop's three names joined with `>`
  (`Women > Footwear > Boots`, and the former `Womenswear` names), its ids joined with `/`
  (`womenswear/footwear/boots`), or a product type id (`boots`). Any of the 281 can be named, so
  beauty, art, toys, and the rest list too; the List flow's picker offers them all.
- **Condition** (`conditions.ts`): the API adapter's mapping (`depopCondition`), so a listing gets
  the same grade in either mode.

  | Listora             | Depop            |
  | ------------------- | ---------------- |
  | new_with_tags       | Brand new        |
  | new_without_tags    | Brand new        |
  | new_with_defects    | Used - Excellent |
  | pre_owned_excellent | Used - Excellent |
  | pre_owned_good      | Used - Good      |
  | pre_owned_fair      | Used - Fair      |

- **Size** (`sizes.ts`): the label in the product type's own size list that names the tag size.
  Some examples:
  - `Small` becomes `S`, `2XL` becomes `XXL`, and `XXXL` becomes `3XL`.
  - Numbers are women's sizes where the list has them (`8`), waists in inches where it has only
    those (`32` and `32x30` become `32"`), and kids' ages on a kids' list (`8` and `8T` become
    `8 years`, `6-9M` becomes `6-9 months`).
  - US shoe sizes come in halves (`10 1/2` becomes `US 10.5`); kids' shoe sizes fall in Depop's
    ranges (`9.5` becomes `9-9.5`). UK and EU shoe sizes are not mapped.
  - Bras keep their band and cup (`34B`).
  - Women's sizes written with their fit or length read as the size itself, the fit being the
    body fit below: `4P`, `S Petite`, and `PS` are `4`, `S`, and `S`; `16W` is `16`; `1X`, `2X`,
    and `3X` are `XL`, `XXL`, and `3XL`, and `0X` is `14`; an inseam length is dropped (`0S`,
    `8 Short`, `10L`). A waist in inches (`27"`, `27 in.`, `W27`) is `27"`, and a tag with the
    waist and the size (Abercrombie's `27/4`) is the waist where the list has waists and the size
    where it doesn't (dresses). Women's bottoms list no `00`, so a `00` is their `XXS`, as
    Mercari's own `XXS (00)` says. `adapter/adult-size.ts` reads these parts, for Poshmark and
    Mercari too.

  A product type with a size list needs a size that maps; validation names a few of the sizes it
  offers otherwise. For a tag size the list doesn't have, a `Size` aspect that is one of the list's
  own labels is the size: the one the seller (or the AI) picked on the review ([marketplace-prefill.md](marketplace-prefill.md)).

- **Item details** (`attributes.ts`), each from Depop's own lists and only where the product type
  offers it (the live form showed each product type's own, 2026-10-27):
  - the item's colours (up to 2) and materials (up to 4), as Depop's own values (`gray` is Grey,
    `beige` Tan, `multicolor` Multi, `spandex` Elastane / Lycra / Spandex); a colour or material
    Depop has no value for is left out;
  - the body fit (Petite, Plus size, Tall, Maternity), from the size label (`4P`, `16W`,
    `XL Tall`) or the listing's name ("Petite", "Plus size", "Maternity");
  - from the words of the listing's own name (its title and the item's product name, never the
    photos): a dress's or skirt's length (Maxi, Midi, Mini), a dress's type (A-line, Babydoll,
    Bodycon, Pencil, Pleated, Shirt, Slip, ...), and a bottom's fit (Bootcut, Flare, High waisted
    for "high rise", Low rise, Skinny, Slim, Straight leg, Tailored, Wide leg; the form has no
    "tapered" or "relaxed") and type (Acid-washed, Cargo, Distressed, Ripped, ...);
  - the style (up to 3), from the listing's hashtags that are Depop styles (`#y2k` is Y2K,
    `#boho` Boho, `#western` Western).

  A detail Listora has no value for is left as it is on the form. Depop's occasion, source, and
  age are left for the seller.

- **Brand**: the script types the brand into Depop's brand search and picks the suggestion that
  matches exactly, ignoring case, or else the one brand Depop lists under a longer name (`PSD`
  is `PSD Underwear`). The form takes only brands from Depop's list, and asks for one: a Post
  with an empty brand box is answered by marking that box, and nothing is posted (Depop's own
  sell form, 2026-12-19). So when none matches, or Listora has no brand, the brand Depop
  suggests from the photos, if any, stays, as it does for a seller filling the form by hand;
  and where the box would stay empty, Listora picks Depop's own "Other", its brand list's name
  for no brand (its web API's `unbranded`, which Listora's reads already take as none). The
  listing's text is never touched: a brand the seller wrote there stays in her words.
- **Shipping**: left as the seller set it up on Depop. The form starts with the seller's own
  shipping choice and Depop's package size for the category. A seller who has set none up gets
  Depop's own message asking for one, which Listora shows as a rejection the user can fix.
- **Limits** (`payload.ts`, from the API adapter's `DEPOP_LIMITS`):
  - text: 1,000 characters, hashtags and the SKU line included; no email addresses
  - hashtags: at most 5, the copy's own included, none that Depop refuses
  - prices: at least $1.00, in dollars and cents
  - photos: 1 to 8, uploaded in posting order (the first is the cover)

## Prohibited items

`prohibited.ts` refuses, before anything is sent, a listing Depop would remove (and hold against
the seller's account), from Depop's list of prohibited and restricted items ("What are Depop's
prohibited items?", Depop Help Centre, last updated May 2025, read 2026-10-27):

- the hashtags Depop's form refuses (the taxonomy's list);
- words that name what Depop prohibits in any category: counterfeits, event tickets, gift cards
  and vouchers, raffles and mystery boxes;
- outside clothing and shoes, the items its list names: technology and electronics (phones,
  headphones, consoles, laptops, smartwatches, chargers, hair tools), tobacco and vapes, weapons,
  drugs, medical products, alcohol, and the restricted products for babies (car seats,
  strollers, cribs). Clothing is left out, where the same words are a print or a brand on a tee
  ("PlayStation graphic tee");
- used perfume and cosmetics (Depop takes them only unused);
- underwear the listing says is unwashed. Depop takes clean, used underwear (its list prohibits
  only "unclean and/or unwashed underwear"), unlike Poshmark and Mercari (`adapter/underwear.ts`).

Each refusal is a validation issue (`prohibited`) that says what was found, so the seller can fix
a listing it caught by mistake. It is a floor, not Depop's review: Depop still decides.

## Filling the form

The script adds the photos **first**, and fills the rest only once Depop is done with them.
Depop fills in item info from the photos itself (a category, brand, condition, and colour: its
mark "Item info added"), a while after they show as added and **over what the form holds**. So:

1. The photos go in, and the script waits until every one shows as added (30 seconds; Depop
   uploads them to its image server, and a Post before that is refused with "Please insert at
   least one image"). When they don't (a seller's phone showed 0 of 6 after 30 seconds on
   2026-11-07, and the same photos went through on the next try), the script opens a fresh form
   and adds them once more (the step "add the photos again"); only a second miss gives the
   listing to the seller as a task.
2. It waits for Depop's mark "Item info added" (15 seconds at most, `ITEM_INFO_MS`; without the
   mark the form is filled anyway).
3. It fills the description, the category (searched for by the product type, then by the category
   for a common name such as "Other", and picked in its group), the size, the brand, the
   condition, the item details, and the price, and turns Boost off. An open picker's options
   are waited for 10 seconds (`OPTIONS_MS`), not the step's whole time.
4. It reads every field back: the description to the letter, each pick by what its picker shows
   (the category in Depop's own words for it, below), the price as an amount, Boost off. A field Depop emptied or changed since is filled again
   after 1.5 seconds (`SETTLE_MS`, so Depop's fill is done), at most twice (`FILLS`), and the
   form counts as filled once two looks 1.5 seconds apart both show everything. A fill that
   stops at a part it didn't find is tried again only when a field it had just filled changed
   too (Depop's category took the size list from under a pick); otherwise the form is not as
   Listora knows it, and the step is the seller's task as before.
5. A form Depop keeps changing is never posted: the listing fails with a Retry, "Depop kept
   changing the category after Listora filled it in, so this listing is not on Depop. Tap Retry
   to try again." (`form_not_kept`).

**What a post that ends so keeps.** `form_not_kept` is the script's own answer, so the run has
no stopped step and no page evidence. On 2026-12-18 five posts on a seller's device ended so
("Depop kept changing the category", three fills each, 37 to 41 seconds), and the record held
neither the category Listora picked nor what Depop's Category box showed instead, so it could
not say whether Depop had put its own category back, another pick had reset it, or the box only
worded Listora's category differently. The script now notes what it saw at each read-back that
found a field changed (`FormSeen` in `pages/listing-form.ts`), and the run keeps it on its last
step ([activity.md](activity.md)); `admin activity` shows it under that step (`saw {...}`):

- `category`: the category Listora picked, department first, as the form names it;
- `looks`, one for each such read-back: the fill it followed (`fill`, 1 to 3), the fields that
  fill filled in order (`filled`: the last is the pick just before the look; none when the form
  changed while it was only left alone), in a fill made again the Category box's words right
  after each of its picks (`boxAfter`), the fields the form did not show as filled (`changed`),
  and the Category box then: its words (`box`), whether a category is set (`set`, its clear
  button), its menu (`menu`: `No option` before anything was searched in it, else its groups),
  the options the menu marks as picked (`picked`), and Depop's mark "Item info added"
  (`itemInfoAdded`).

These are Depop's own labels and the state of its form: none of the listing's text, price,
photos, or code. Only reads were added, on a form that already failed its read-back: a post
whose form is kept runs exactly as before, and the seller's words and the operation are the
same.

**The Category box's words.** Depop words a picked category in its Category box as the product
type after its department: on Depop's own sell form on 2026-12-18 (the product owner's test
shop, Listora's phone runtime and scripts, nothing posted), a pick of Jeans in the group "Women >
Bottoms" read "Jeans" for a tenth of a second and then "Women > Jeans", and kept reading so
through every later pick (size, condition, colour, material, price) and for ten seconds after;
the size picker came for that category and kept its size. On 2026-10-27 (the 18 recorded forms)
the same box read the product type alone ("Jeans"), and the read-back compared it with that. So
from Depop's change on, the read-back called every picked category changed, cleared it and
picked it again, and gave up after its fills:

- 2026-12-16 and -17, a seller's account: all 22 Depop posts stopped at "fill in the listing"
  with "Depop's listing form no longer shows the category", after the picks had been put back
  once, and became her tasks, while the same items' Poshmark listings went up.
- 2026-12-18, the same account, with the fill of 2026-12-17: 5 posts (2 items, 3 Retries) ended
  as "Depop kept changing the category after Listora filled it in" (`form_not_kept`), three
  fills each, 37 to 41 seconds, with every other field read back as filled.

The form held Listora's category the whole time. The read-back now takes the box's words for
the category when they end with its product type and what stands before it, if anything, is
its own department, its own category, or both in that order (`namesCategory`): "Women > Jeans"
and "Jeans" for women's jeans, never "Men > Jeans", which is another category (one Depop's own
fill could set). A category box worded any other way still fails the read-back with a Retry
and is never posted, and the failed run keeps the box's words (above). The category menu
holds its searched groups until another picker is opened, and "No option" from then on, with
the category still set: that, and not a category Depop's fill had set, is the "No option" menu
on the 22 stopped posts.

**Why the photos are first, and every field is read back.** From 2026-10-27 the description
went first and the photos last, with 1.5 seconds for Depop's fill, on the reading that its fill
took only fields still empty, and only the picks were looked at again. The form does not keep
what it is given that way:

- 2026-12-16 and -17, a seller's account: on every one of her 22 stopped posts the page had
  Depop's mark "Item info added" a moment after the photos, so its fill does run on a seller's
  device, over a form Listora had already filled. (Those stops were first read as that fill
  putting its own category over Listora's; their cause was the Category box's words, above.
  What Depop's fill changes on a form Listora filled has not been watched on Depop's own form:
  the look of 2026-12-18 could not add pictures from its browser.)
- 2026-10-27, the recorded real forms (`recordings/form-*.json`, no photos): on 8 of 18 the
  description, filled first as the form was drawn, was empty from the moment after and stayed
  so, and the script called the form filled. The form loses what it is given before it is
  ready.
- 2026-11-07, the product owner's test shop: a description Listora had filled was empty at
  Post, and Depop refused it with "Description: This field is required".

Filled after the photos, the description goes in seconds after the form is drawn, and the
read-back finds a field the form lost whenever it lost it (on the edit form too, where the
description still goes first).

The brand: Listora's own where Depop's list has it; where it doesn't, or Listora has none, the
brand Depop filled in from the photos stays, as it does for a seller filling the form by hand;
and with neither, Depop's "Other", since the form refuses a Post without a brand (above,
"Brand").

**Depop's answer to Post.** Depop opens its Done page (or the product), shows a message (a
refusal in Depop's words), or marks fields as needing a fix and stays on the form. A mark only
counts once it has lasted 2 seconds on the form (`MARK_SETTLE_MS`), so a submit Depop takes a
moment later is a post, never a refusal. Each marked field is read with its label, Depop's own
words for it (the element its `aria-errormessage` names, `error-pictureIds` for the photos), and
whether it is empty now. Marks mean nothing was sent, so:

- A field Depop explains while it still holds what Listora filled is about the listing's own
  content: "Depop didn't take the listing: Description: ...", with no Retry
  (`validation_failed`).
- Any other mark (a field Depop emptied, one it doesn't explain, or the photos, which Depop
  marks while it is still taking them) gets **one more try in the same run**: the step "fill in
  the listing again" fills every marked field and every field the form no longer shows as
  Listora filled it, on the same form, and "post again" clicks Post once more. A Post Depop took
  after all has left the form by then, which stops the run before a second Post, and the
  operation's read-back finds the listing.
- Marked again, with a field empty: "Depop emptied the description Listora filled in, so this
  listing is not on Depop. Tap Retry to try again." (`form_refused`, with a Retry; before
  2026-12-17 this read as the seller's mistake, "Description: This field is required", with
  none).
- Marked again without Depop's words (2026-11-05 and -07: the same content went through a minute
  later): the first attempt tries again on its own (`form_not_ready`; the next attempt looks for
  the listing by its SKU first), and a later one fails with a Retry that names the fields
  (`form_refused`).

Nothing is left behind by a post that fails: Listora never clicks "Save as a draft", the form
is simply left, and the listing shows as failed in Listora, never as listed.

Each picker is a combobox as Depop draws it: an input that shows the pick, a toggle button, and
a menu that keeps its options while closed. Every item detail's picker (colours, material, body
fit, length, fit, type, style), even one that takes a single value, shows each pick with its own
"Remove <value>" button.

## Structure

```text
depop/
  adapter.ts       the scripts, on the AutomationAdapter base
  scripts.ts       how each operation is done on Depop's pages
  site.ts          Depop's origins (site and web API), paths, slugs, pacing, challenge signs, private page parts
  payload.ts       the payload, validation, the listing text
  categories.ts conditions.ts sizes.ts attributes.ts   the mapping tables
  prohibited.ts    the items Depop prohibits
  taxonomy/        Depop's category tree and form fields (taxonomy.json), its schema, its refresh
  pages/           one module per page or API, with its selectors and data keys:
                   hub-page, listing-form (the sell and edit form), product-page, edit-page,
                   receipts and api (the web API reads); page-data and flight-data read data
  sales.ts         the seller's sales, from the receipts and the sold listings
  fake/            the fake Depop site, its conformance driver, its CLI
```

A page module throws `PageChangedError` when its page is not as it expects. The error message
names the page and what is missing, for example "Depop's listing form has no category group
"Men > Hovercraft"; the page may have changed.". The run records it as `element_missing`:

- If it happens before anything was sent, the step falls back to the user's task.
- If it happens after the change was sent, the outcome is unknown, and a read-back decides.
- In a read, the read fails and is retried.

So a change to Depop's site costs at most an assisted task. Fixing it means changing one page
module's selectors or data keys, or refreshing the taxonomy.

## Local development and tests

The tests never send traffic to Depop. They run in a real headless Chromium against the fake
Depop site (`fake/fake-depop-site.ts`, its pages in `fake/fake-depop-pages.ts`). The fake copies
Depop's pages and API as the seller's session showed them (2026-10-26 to 28): the selling hub,
the product page's streamed rows and schema.org price with Delete listing and its dialog, the
sell and edit form with every product type of the taxonomy (category groups, size lists, the
brand search, the condition, every item detail's picker with its Remove buttons, Boost, "Save as
a draft", photos that show as added a moment after they are picked, and Depop's item info from
them over what the form holds, with its mark), the Done page after Post, a 410 for a product deleted for good, the sold items
page and its receipts (a purchase's offer price, a bundle, shipped, canceled) and a listing marked
as sold, and the web API's reads of the seller's own product and listings (with the session's token
as the bearer token, which its pages keep in the `access_token` cookie). It can also inject each
failure:

- a bot-check page ("Please verify you are a human", a 403), on a page or in the API's place
- a CAPTCHA widget on a page
- a login-code step
- a logged-out session
- 429 and 5xx answers, and a 5xx that hides an applied change
- a form refusal
- an answer that comes after the step's timeout
- a stale read
- a redesigned page
- a form that starts with Boost on (`boostByDefault`)
- a form whose Post marks a field (the photos or the description), once or several times, with
  or without Depop's words, emptying it or not, and optionally takes the submit a moment later
  (`marks_on_post`)
- a form that never shows its photos as added (`photos_stall`)
- Depop's own fill from the photos landing late, several times, over the description, or again
  right after the seller picks another category than its own (`photo_fill`)
- a form that loses a description as soon as it is filled in (`description_lost`)

Five test files cover it:

- `adapter.conformance.int.test.ts` runs the shared adapter conformance suite.
- `adapter.int.test.ts` covers the Depop flows and each check.
- `phone-post.int.test.ts` posts a new listing through the phone runtime against Depop's own
  fill from the photos: the stopped posts' form, an emptied description, the second try in the
  same run, the failure with a Retry and nothing left on Depop, and that a post changes nothing
  else on the shop.
- `mapping.test.ts` covers the taxonomy, the mapping tables, and the payload;
  `prohibited.test.ts` the prohibited items; `taxonomy/refresh.test.ts` the refresh.

Run the fake by hand with `npm run dev:fake-depop-site` (`FAKE_DEPOP_SITE_URL`, see
`.env.example`). In development and tests, `FAKE_DEPOP_SITE_URL` points Depop's automation
adapter at the fake, which then serves the API's reads too. Otherwise `FAKE_AUTOMATION_SITE_URL`'s
generic fake site stands in for Depop. With neither set, the adapter runs against depop.com. The
fake Depop of the API adapter (`npm run dev:fake-depop`) is a different fake: it serves the
Selling API, not the website.

## Live verification

Verified on the owner's own account (2026-10-27) on the Mac, with Listora's own phone runtime
and scripts in a background tab of the signed-in Chrome, on the owner's real inventory items,
each one listed, confirmed, repriced, ended, relisted, and ended again, every listing deleted
after (Depop's own list of the seller's listings read back empty):

| Item                                                   | List (send + confirm) | Price      | End         | Relist      | End again   |
| ------------------------------------------------------ | --------------------- | ---------- | ----------- | ----------- | ----------- |
| Comfort Colors tee, unisex (Men > Tops > T-shirts, XL) | 28.8 s + 2.8 s        | 5.0 + 3.1  | 8.4 + 8.9   | 28.0 + 2.8  | 6.1 + 1.4   |
| Shaka Wear tee, unisex (Men > Tops > T-shirts, XXL)    | 23.7 s + 3.5 s        | 7.7 + 4.0  | 9.6 + 3.3   | 34.9 + 4.4  | 7.4 + 2.0   |
| PSD boxer briefs, used (Men > Underwear > Boxers, XL)  | 29.7 s + 3.1 s        | 5.2 + 2.6  | 6.7 + 1.6   | 28.9 + 3.3  | 6.8 + 2.3   |
| Before (2026-10-27, the earlier scripts, same tee)     | 61.5 s + 20.9 s       | 9.0 + 21.6 | 10.3 + 19.8 | 47.8 + 20.6 | 10.0 + 19.0 |

Confirm times include opening a fresh background tab per read on the Mac (most of the 8.9 s); the
read itself takes 1 to 3 seconds. Every listing came out with Boost off and Listora's own colour,
brand, and size.

The owner's inventory had only those three items, so every other kind of form was verified by
filling it without posting (the same scripts up to a complete form with its Post button, then
leaving the page): one product type for each of the 17 form shapes (department and size list):
Men's tops, bottoms (`32"`), outerwear, shoes (`US 10.5`), underwear, and unsized accessories;
Women's tops, bottoms (`8`), dresses, outerwear, shoes (`US 8`), underwear (`34B`), and bags; Kids'
clothing (`8 years`), shoes (`11`), and accessories; and Everything else (Home accessories, and
Makeup brand new).

**Women's dresses and bottoms** (2026-10-27): the sell form's women's Dresses (`Dresses` and
`Casual dresses`), Jeans, Skirts, and Shorts were read on the owner's session without posting:
every picker and its values (sizes `00` to `36` for dresses; numbers, waists `21"` to `68"`, and
letters for bottoms; Length on dresses and skirts; Type on dresses and jeans, and Fit on jeans;
Body fit on every one but the specific dress types; Style on every product type). The Length,
Type, Body fit, and Style pickers each took a pick and showed it with its Remove button.

**Women's dresses, jeans, shorts, and skirts, the whole cycle** (2026-10-27, after the owner
cleared Depop's check; one Depop session at a time machine-wide, at least 10 minutes apart, each
in a background tab of its own): one real item of each, listed, confirmed, repriced, ended,
relisted, and ended again, and every listing deleted after (each read back as gone for good).
Depop's End deletes the listing (410), so a relist posts a new one; both were deleted.

| Item                                 | Filed as (Depop's own data)                       | List (send + confirm) | Price     | End       | Relist     | End again |
| ------------------------------------ | ------------------------------------------------- | --------------------- | --------- | --------- | ---------- | --------- |
| Free People maxi dress (`M`)         | Dresses, Length Maxi, Orange and Cream, Excellent | 27.9 s + 2.3 s        | 4.0 + 2.4 | 5.5 + 0.8 | 25.9 + 2.3 | 5.6 + 1.2 |
| Abercrombie straight jeans (`27/4S`) | Jeans `27"`, High waisted and Straight leg, Denim | 31.1 s + 2.6 s        | 3.8 + 2.2 | 6.3 + 1.0 | 28.8 + 2.3 | 6.1 + 0.9 |
| Abercrombie shorts (`0`)             | Shorts `0`, Cotton, Navy, Good                    | 28.7 s + 2.3 s        | 3.9 + 2.4 | 5.8 + 1.0 | 28.6 + 2.4 | 5.8 + 1.1 |
| Wrangler denim maxi skirt (`S`)      | Skirts `S`, Length Maxi, Denim, Blue, Good        | 29.3 s + 2.4 s        | 4.1 + 2.1 | 5.5 + 0.9 | 30.9 + 2.5 | 5.9 + 0.8 |

On the way, two of the dress's earlier tries stopped and said so: once Depop refused the Post with
"Please insert at least one image" although the form showed both photos, and once the form never
showed the photos as added within 30 seconds (Listora stopped before Post). Neither repeated in
the next five posts; both are reported as failures with Depop's words or the step, never as a
listing. Once, the read right after a Post failed in the page ("Failed to fetch") while the page
was still on its way to the next one, so the run didn't know the listing it had made; a read of
Depop's API the page couldn't make is now made once more ([automation.md](automation.md)).

**A seller with sales** (2026-10-28, read-only, on a seller's own shop the owner connected: a
background tab of the Mac's signed-in Chrome, through the machine-wide Depop pacing): before
this change, the sale check refused her sold items page, which listed receipts ("lists sales in
a way Listora cannot read yet"), so none of her sales reached Listora, and the import reads only
listings for sale. Listora's own sale check (the phone runtime's page backend, the history read)
then read every sale her receipts show, a refunded one left out, each item at what the buyer
paid (the receipts' totals to the cent) and with its sold listing, and whether it shipped; her
listings marked as sold have no receipt and were left out. Her data stays off the repository:
the tests use invented receipts in the fake's real shape.

**The sell form's fill, looked at on Depop's own form** (2026-12-18, the product owner's test
shop, a second Chrome with Listora's own profile, a background tab, the phone runtime and the
scripts a seller's device runs, an invented women's jeans listing, never posted or saved): the
form took no pictures from that browser (two files in its photo input, no preview and no
message after 30 seconds), so it was filled without them: every field went in, the Category box
read "Women > Jeans" (above), and the read-back of that day called the category changed three
times. With the read-back that takes Depop's words (2026-12-19, the same look, which this time
got its two pictures added), the form was filled once: Depop had set the colour from the
pictures and nothing else, its mark "Item info added" never came, the read-back passed at the
first fill, no field was marked, and the look ended at a complete form with its Post button.

**A test listing on Depop's own form** (2026-12-19, the product owner's test shop and his yes
for one made-up listing, posted and deleted at once; Listora's Depop adapter over the phone
runtime, with the server's limits and pacing, as a seller's device runs a post): the form was
filled and kept at the first fill, and the run tapped Post. Depop marked the brand box (the
made-up listing had no brand, and Depop had suggested none) and stayed on the form; the same
run filled again and tapped Post once more, and Depop marked it again. Nothing was posted (the
shop's listings for sale did not hold it), and Listora said "Depop emptied the brand Listora
filled in", which was wrong: it had filled none. Hence Depop's "Other" where the box would stay
empty ("Brand", above).

With "Other" (the same day): the first form did not show the pictures as added in 30 seconds
and the script's own second form did; the form was filled once, with "Other" picked from
Depop's brand search; **Depop took the Post** (one Post); the listing was found by its code
line and read back for sale at its price, with its text to the letter, its category, size,
condition, colour, both pictures, and no brand. Its delete, 31 seconds later, deleted nothing
and ended as "kept its Delete listing dialog open"; the listing was deleted the next day with
one click on the same dialog, and read as gone from the shop ("An end is made only when a read
says so", above).

Still to verify: a run on the iPhone itself (the web API's reads from the app's web view); on
Depop's own form, Depop's own fill putting a category or a brand of its own over a filled form;
why Depop made no delete 31 seconds after a post; and the end with its read on Depop's own
pages.

When the live site differs, the step stops before it sends anything and the user does it, so a
change can never cause a false success. The run logs what the page has instead
([automation.md](automation.md#how-it-works), "When a page changes"). Fixing a mismatch means
changing one page module.
