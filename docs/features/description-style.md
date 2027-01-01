# Listing layout (description style)

How Listora's AI writes a seller's listing copy. Each account has a listing layout: the
instructions the item analysis follows when it writes the listing. It starts as Listora's
default, which is used on Depop and Poshmark, and a seller who sells differently picks another of
Listora's layouts or writes their own in Settings. A seller's own layout is used on Depop, on
Poshmark, and on Vinted ("On Poshmark and Vinted" below). Whatever the layout, a listing is
held to the listing rules: complete, searchable, alive, exactly three hashtags, short enough
to post, and no code line of the model's ("Listing rules" below). The titles also learn from
the seller's own sold items ("Title words" below).

The seller reads "Listing layout" everywhere. The code, the API, and the table still say
"description style", and the field that holds the layout is still `depop`: both names date from
when it shaped the Depop draft only, and renaming them would break the stored rows and the apps
that have the contract ("Settings and the API" below).
The code is `packages/analysis/src/description-style.ts` (the default, the layouts, and the
setting), `listing-rules.ts` (the rules' checker and the repair step), `listing-rewrite.ts` (the
one rewrite of a weak listing), `own-title-words.ts` beside them, the prompt in `packages/analysis/src/prompt.ts`, each site's limits in
`packages/analysis/src/marketplace-copy.ts`, the API in
`apps/api/src/description-style/`, and the screen in `SettingsFeature/DescriptionStyle/`.
The analysis itself is in [ai.md](ai.md).

## Listora's default style

The default is the structure a working Depop shop's current listings follow, measured on 180 of
them (read only, [read-only.md](read-only.md)), written to the listing rules below. The
repository holds only the structure and an invented example, never a real listing's text. In
order:

1. A title line: brand, key details, and item type in title case, then the size ("– Size M"),
   then one emoji matched to the item's main color (🤍 white or cream, 🖤 black, 💙 blue or denim,
   and so on). No hashtags on it.
2. The lead, two or three sentences: an opening with some life in it, then the fabric, the cut,
   and the details in the words a buyer would search for.
3. The styling, one or two sentences: a real outfit or a real place for this piece, with an era
   or aesthetic when it truly fits (Y2K, boho).
4. A details list with "• ": `Brand:`, `Size:` (spelled out), `Material:` (as the tag gives it,
   with its percentages), `Color:`, then up to three lines for facts worth a line each (the
   origin, a feature). A line is left out when the photos and tags do not show its value. The
   seller's measurements are Listora's to add, under the size
   ([measurements.md](measurements.md)).
5. The condition, said to the buyer: the condition in plain words, every flaw named plainly
   with where it is, then a pointer to the photos. With no flaw to name it says so; it never
   says the condition is unknown.
6. Exactly 3 lowercase hashtags: the brand, the item type ("truckerjacket", not "jacket"), and
   the style or era.

The tone is the seller telling a friend about the piece: warm, specific, a little playful, never
pushy, and it never mentions shipping, bundles, or offers. The style aims at 600 to 780
characters with the hashtags.

The default was a looser version of the same parts until 2026-12-16 (an upbeat paragraph that
opened with a set phrase, an optional styling sentence, 4 or 5 hashtags). The owner asked for
listings like the detailed ones the seller had been writing with a chat assistant: every
detail, searchable words, more personality and styling, three hashtags, under Depop's 1,000
characters, and ready to post. An evaluation on ten invented items with the real provider is
what the wording above was settled on; the old default opened five of the ten with the same
two words.

## Listing rules

What a listing is, whatever its layout. The system prompt asks the model for each rule
(`ITEM_ANALYSIS_SYSTEM`, "The listing"); `listing-rules.ts` checks each one and repairs what
code can repair, on every answer, when it is decoded (`decodeAnalysisAnswer`). The repair never
fails an analysis and never invents anything: what it writes in is the answer's own details, in
the answer's own words. A listing that follows the rules comes back exactly as written. The one
rule code cannot repair is "alive": a listing that fails it is written once more by the model
("Alive, or written once more" below).

| Rule                   | What it asks                                                                                                                                                              | What the repair does                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Complete               | Every detail the answer has: the brand, the size, the material, the color, the condition, and every flaw. Under the default on Depop, the copy opens with its title line. | Writes a missing detail as a line of the details list, in the list's order (a list of its own when the copy has none). States the condition when nothing does. Adds each flaw the copy leaves out ("Flaws: …"). Puts back a title line the model wrote only into the draft's title. |
| Nothing guessed        | No measurement (only the seller knows them), no flaw the analysis did not find, no sentence telling the buyer the condition is unknown.                                   | Takes out a measurement line and a sentence that only says the condition is unknown. A measurement inside a sentence and a flaw the analysis did not find are the checker's to report.                                                                                              |
| Searchable             | Two of the item's keywords (all of them when it has fewer) are in the text.                                                                                               | Adds them as one line of the list ("• Style: …") when the text has too few.                                                                                                                                                                                                         |
| Alive                  | A lead, a styling suggestion, no stock opener ("This is a", "Introducing", "Such a cute"), no filler ("a must-have", "wardrobe staple").                                  | Nothing: wording is the model's. The lead and the styling are written once more (below).                                                                                                                                                                                            |
| Exactly three hashtags | Three, each about the item, none generic ("fashion", "thrifted", an item type by itself), none typed into the Depop copy.                                                 | Keeps the answer's first three that are about the item, fills up from its brand, keywords, type, pattern, material, and color, and falls back on a generic one only when the item gives nothing else.                                                                               |
| Short enough to post   | Depop: 809 characters with the hashtags. Poshmark: 1,380 with its line of hashtags.                                                                                       | Drops chat, whole sentences, the last first: the styling down to its first suggestion, then the lead down to its opening, then those too. Never a detail, the condition, or a flaw; a listing whose facts alone are over the length stays over it, for the seller to shorten.       |
| No code line           | The model writes no item code; Listora's scripts add the line.                                                                                                            | Takes out a code line however it is labeled (`SKU:`, `Item code:`).                                                                                                                                                                                                                 |

- **Which drafts.** The Depop draft and the Poshmark draft, under either layout. eBay's and
  Mercari's copy and, under Listora's default, the item's own are not touched.
- **How long.** 809 is Depop's 1,000 less the 71 the scripts keep for the code line and the 120
  five measurement lines take (`DEPOP_COPY_LENGTH`), so a listing with its hashtags, every
  measurement, and the longest code line fits Depop as it stands. Lengths are UTF-16 units, as
  the app and the scripts count and as a form's own counter does, which is never fewer than any
  other way of counting: an emoji counts as two.
- **Where the code line goes.** The scripts type the copy, a blank line, `SKU: JR044`, a blank
  line, and the hashtags ([depop-automation.md](depop-automation.md#finding-a-listing-again)),
  so a client's code sits just above the hashtags. The draft the seller reads never shows a
  code. The scripts add the line to every listing they post: a client's item carries its client
  code, one of the seller's own its system code ([clients.md](clients.md)).
- **How each lead starts.** Every call is the model's first, so told nothing it starts every
  listing alike. The request names how this item's lead starts (`opening`, one of eight in
  `LISTING_OPENINGS`: a reaction, the color, the fabric, the fit, the era, the day it is for,
  the detail that sets it apart, what one notices first), picked from the photo set's hash, so
  the same photos always get the same one and a shop's listings do not all open alike.
- **What only the checker does.** `checkListing` gives each rule's verdict with its reasons, and
  `repeatedOpenings` tells listings that open alike. Production does not act on a guessed flaw:
  it cannot be repaired without a look at the photos.

## Alive, or written once more

A listing that fails "alive" is given back to the model once before anyone sees it, and the better
of the two is the listing (`rewriteWeakListing`, `listing-rewrite.ts`). Until 2026-12-31 the rule
was only scored.

- **What is weak** (`writingProblems`): no lead, no styling suggestion, a stock opener, or filler.
  "A pair of jeans" is no styling suggestion. In a seller's own layout only a stock opener and
  filler count, and not a phrase the layout itself uses: a layout of theirs may want no lead and
  no styling, and may have a set phrase.
- **What is written again:** the lead and the styling only. The title line, the details list, the
  condition, every flaw, and the hashtags are kept by code, word for word. In a seller's own
  layout only the paragraphs with a problem are, so whatever else the layout says stays, and the
  new paragraph goes to each text that follows the layout (Depop, Poshmark, and the item's own).
- **The call:** the standard tier whatever the analysis's, text only (the known details without the
  condition or the flaws, the paragraphs, what is wrong with them, how the lead starts, and the
  room there is), thinking off, purpose `listing_rewrite`, no plan unit.
- **The better of the two** (`isBetter`): the rewrite must have fewer of those problems and break no
  rule the first listing keeps; one that is still weak but less so is taken, and a tie keeps the
  first. A rewrite is refused outright when it has a number that neither the listing nor the item
  has, speaks of the condition, or carries a hashtag, a link, an email address, or "inspired by":
  the model has not seen the photos, so anything new in it is made up.
- **The caps:** one call per analysis, never retried, and at most 8 seconds of waiting
  (`REWRITE_TIMEOUT_MS`). When the facts leave under 120 characters for chat nothing is asked. A
  call that a guard refuses, that fails, or that takes too long leaves the first listing: it never
  fails an analysis. The job's log line says what came of it (`rewrite`: `not_needed`, `no_room`,
  `kept`, `not_better`, `failed`).
- **The cost:** about $0.00012 for a listing that needs it (measured, up to $0.00025), in 0.9 to
  1.5 seconds, and nothing for one that does not. A unit test holds it under $0.0003. An item
  that is also identified harder can have one for each analysis.
- **How it opens** (`rewriteOpening`): one of four openings that words alone can answer (a reaction,
  the color, the day it is for, a named detail). Asked how a fabric feels, the model, which sees no
  photo, made it up.
- **Judged on ten invented weak listings** with the real provider (2026-12-31, 40 calls, $0.005 in
  all). With the first wording about half had a defect a buyer would notice: the instruction said
  back ("Start with the fit: ..."), a run of fields, a clasp's invented "satisfying click", black
  dots for a black skirt with dots. The wording and the openings were changed for those; in the last
  20 rewrites none came back and 18 were kept.
- **Never what she has.** It runs inside an analysis, on that analysis's own answer.

## The details-list layout

A second layout Listora offers (`DETAILS_LIST_DEPOP_DESCRIPTION_STYLE`), for a seller who wants
the facts in a list a buyer can scan. Like the default, the repository holds only its rules and
an invented example. In order:

1. A title line: brand, main color, key details, and item type in title case, then the size
   ("Size M"). No emoji and no hashtags on it.
2. One short paragraph of 2 or 3 sentences: what the item is, its features, and the style or
   occasion it suits.
3. A details list of "• " lines: `Brand:`, `Size:` (spelled out), `Material:`, `Condition:` (with
   each flaw and where it is). A line is left out when the photos and tags do not show its value.
4. Exactly 3 lowercase hashtags: the brand, the item type, and the style or era.

Two lines are Listora's, so the layout tells the model never to write them:

- **The measurements.** The seller says or types them on the review
  ([measurements.md](measurements.md)), and Listora writes one line each right under the list's
  size line. The model never guesses a measurement.
- **The item's code.** The automation scripts add the code line just above the hashtags
  ([depop-automation.md](depop-automation.md#finding-a-listing-again)); it carries the item's
  client code when it has one ([clients.md](clients.md)). The system prompt keeps a code out of
  every copy, whatever the style.

The layout aims at 350 to 600 characters, which leaves room for five measurement lines and the
code line inside Depop's limit (a unit test holds its example to that).

A layout other than the default is saved as the seller's own style, word for word, so it is
theirs to edit and a later change to Listora's layout does not rewrite it. One they have not edited
is still read as Listora's when its text changes (`FORMER_LAYOUT_TEXTS`), so Settings shows the
layout as chosen and its corrections reach them; their row is not touched.

## On Poshmark and Vinted

A seller's own style is their layout on every site that takes one: the same parts in the same
order on Depop, on Poshmark, and on Vinted. Listora's default is the layout on Depop and Poshmark;
an account on it keeps the item's neutral copy, which a Vinted listing starts from. Under either,
the Poshmark draft is the same listing as Depop's and is held to the same listing rules, as far as
Poshmark's form allows.

**Under the default the model writes the listing once, for Depop**, and `listingVariants` makes
Poshmark's description from it: without the title line, which Poshmark has a field for, with the
three hashtags as its last line, and held to Poshmark's own length, so chat that Depop's shorter
limit takes out can stay. The two can never state different facts, and Poshmark's costs no second
telling. Until 2026-12-31 the default was used on Depop only, and Poshmark's draft was separate
fashion copy.

A seller's own style is written once, in Depop's terms, and saved once (`description_style.depop`).
The system prompt tells the model how the other two take it:

- **Poshmark** gets it in its own draft (the `poshmark` variant).
- **Vinted** has no draft of its own: a Vinted listing starts from the item's own title and
  description ([vinted.md](vinted.md)), so the model writes those in the style. The item's own
  copy is therefore the seller's layout too, wherever the app shows it.

Where a site forces a difference:

| Part of the style          | Depop                                                | Poshmark                                                                         | Vinted                                                                |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Title line                 | The description's first line (Depop has no title)    | The title, at most 80 characters; not repeated in the description                | The title, 3 to 100 characters; not repeated in the description       |
| Paragraph and details list | In the description                                   | The same                                                                         | The same                                                              |
| Hashtags                   | Their own field, exactly 3, never in the description | No field: the description's last line, the same 3, each with its `#`             | The same as Poshmark, as the model wrote them                         |
| Description length         | 1,000 with the hashtags; the draft is held to 809    | 1,500; the draft is held to 1,380                                                | 2,000; the item's own description is held to 1,809                    |
| The item's code            | A line above the hashtags, added by the scripts      | Poshmark's private SKU field, never the description ([poshmark.md](poshmark.md)) | The description's last line, after the hashtags, added by the scripts |
| Measurements               | Added by the app under the size in the details list  | The same, above the hashtags                                                     | The same as Poshmark                                                  |

- **A title too long for the title field** drops its least telling words; the brand, the item
  type, and the size stay.
- **Hashtags.** Neither Poshmark nor Vinted has a hashtag field, and both show a hashtag typed
  in a description, so the listing's hashtags, the same ones as Depop's, end the description. A
  style that asks for more than three, or for none, still gets exactly three on Depop and on
  Poshmark ("Listing rules"). Vinted allows them with one condition: "Do not
  add hashtags of unrelated brand names in your item description" (Help Center, "Uploading step
  by step"; its Catalog Rules say the same). Poshmark's Community Guidelines name no rule on
  hashtags. The system prompt holds every hashtag, on every site, to the item itself: its own
  brand, its type, its style or era, never another brand's name.
- **What both forbid in a description.** Contact details and anything that takes a sale off the
  site (Poshmark's Community Guidelines), and links to other websites (Vinted's Catalog Rules).
  The system prompt keeps contact details and links out of every copy, whatever the style.
  Poshmark's own word list (replicas, "inspired by") is checked before a listing is sent
  ([poshmark.md](poshmark.md)).
- **The limits.** The output schema refuses a Poshmark title over 80 characters or description
  over 1,500, as before; the prompt aims the description at 1,380 (`POSHMARK_DRAFT_LENGTH`), so
  the seller's measurements fit in it, and the repair holds it to that by dropping chat. Vinted's are enforced in code after the AI answers: the
  schema allows the item's own copy more than Vinted takes, so `fitVintedCopy` holds the title
  to 100 characters and the description to 1,809 (`VINTED_COPY_LIMITS`, `VINTED_DRAFT_LENGTH`:
  2,000 less the 71 its code line takes and the 120 five measurement lines take). It shortens
  between words, keeps the hashtags and the details list, and never fails an analysis
  ([ai.md](ai.md), "The item's own copy is held to Vinted's form"). Copy the seller made longer
  afterwards is still refused with the reason when the listing is sent to Vinted.
- **The measurements.** The app writes them into all three, right under the details list's size
  line ([measurements.md](measurements.md)).
- **The same facts.** The three state one brand, size, material, and condition, and every flaw.
- **Listora's lines.** A part the style leaves to Listora (the measurements, the item's code)
  is left out of all three.

The sites' rules were read 2026-12-13; the pages are named beside the limits in
`marketplace-copy.ts`.

## Title words

"On trend" titles come from the seller's own record: the words in the titles of the items the
account sold, with how many sold and how fast (`own-title-words.ts`).

- **Which sales.** Sales that stand (not canceled or returned) in the last 365 days, the newest
  2,000 sold items, a bundle's items each counted. eBay sales stay out, as they stay out of
  every computed price until the eBay API License review clears them
  ([pricing.md](pricing.md)). Nothing here reads another seller's listing.
- **Which title.** The title the item sold under: the sold listing's, else the item's.
- **Which words.** Lowercase words of letters and digits. Grammar words, sizes, and plain numbers
  are dropped; an era ("90s", "y2k") is a word. The item's own brand is not counted for that
  item, since it names the item rather than describing it. A word counts once per item, and only
  once it is in two sold items' titles.
- **How fast.** The median whole days from the item's first listing that Listora itself created
  to the sale. An imported listing's day is when Listora read it, so it gives no speed; a word
  whose items have no known day has none (`medianDaysToSell: null`).
- **Which ones are sent.** The 40 most sold, then the fastest, then by the alphabet, so the same
  sales always give the same list.

`loadAnalysisInput` reads them when an analysis starts, and the request carries them as
`ownTitleWords`. The system prompt tells the model to prefer one of these words over a synonym
in every title it writes (the item's, each marketplace's, and the Depop description's title
line) wherever it truthfully describes the item, and never to use a word the photos and tags do
not support or to mention sales. An account with no sales sends none, and its titles are the
model's own. The words are the seller's own records, never market data, so they are no price
source and carry no "sold" label ([pricing.md](pricing.md)).

To see what sold elsewhere and under which titles, the price screen's research links open each
marketplace's own search in the browser, on its sold listings where it has them
([pricing.md](pricing.md#research-links)).

## How the analysis uses it

- **The default is in the system prompt.** `ITEM_ANALYSIS_SYSTEM` holds the default style, so it
  is cached with the rest of the prompt and costs nothing extra per call.
- **A seller's own style travels with the item.** When the account saved one,
  `loadAnalysisInput` reads it (`description_style.depop`) and the request carries it as
  `depopStyle`; the system prompt tells the model to follow it instead of the default, and to
  write Poshmark's draft and the item's own copy in it too. The system prompt stays the same for
  every account, so caching is unchanged; only a seller's own style adds its tokens to a call.
- **The rules still hold.** A style shapes only wording and layout. The analysis's accuracy
  rules (describe only what the photos show, name every flaw, no claims of value or rarity, no
  contact details or links), the listing rules, each site's limits, and Depop's hashtags in
  their own field come first, and the output schema checks the answer as before
  ([ai.md](ai.md)).
- **Room for the SKU line and the measurements.** The Depop copy and hashtags are held to 809
  characters (`DEPOP_COPY_LENGTH`): what the scripts can post, 929 (`DEPOP_DRAFT_LENGTH`,
  Depop's 1,000 less the 71 they keep for the SKU line,
  [depop-automation.md](depop-automation.md#finding-a-listing-again)), less the 120 the seller's
  measurements take. A unit test in `@listora/automation` keeps the scripts' number in step. The
  output schema still allows Depop's 1,000, so an answer between the two is shortened by the
  repair, never a failed analysis.
- **Analyze once.** A saved style, and a change to the default or to the rules, apply to
  analyses requested afterwards; existing analyses keep their copy and are not re-run, and
  nothing rewrites an item's own text or a draft listing (`job.int.test.ts`, "rewrites nothing
  the seller already has").

## Settings and the API

Settings > Selling > Listing layout ("How Listora writes your listings on Depop, Poshmark, and
Vinted") shows Listora's layouts under "Start from", the one in use checked, above an editor
filled with the account's layout. The screen says in its own words only what holds for any
layout of the seller's own: it is used on Depop, Poshmark, and Vinted, so a listing reads the
same on each of them. Where each of Listora's layouts is used is the server's to say, at the end
of the layout's summary ("Used on Depop and Poshmark.", "Used on Depop, Poshmark, and Vinted."), so the
screen stays true when the server uses one on another shop.
Tapping a layout fills the editor with its instructions; nothing is saved until Save, so the
seller reads them first and can make them theirs. Once the text is no layout's, word for word,
the screen says "Your own words". Save keeps the text on the server (it is off until something
changed, and while the text is blank or over 4,000 characters); a failed save keeps the text and
says why. Picking "Listora's default" and saving goes back to the default.

`getDescriptionStyle` and `replaceDescriptionStyle` (`GET` and `PUT
/v1/account/description-style`, tag `account`; summaries "Get my listing layout" and "Replace my
listing layout"). The path, the operations, the schemas, and the `depop` fields keep their
names, so stored rows and the apps that have the contract are untouched; only the words changed:

- `DescriptionStyle` has `depop`, the layout in use, written in Depop's terms (the seller's own,
  which Depop, Poshmark, and Vinted listings follow, or Listora's default, which Depop and Poshmark
  listings follow), `depopIsDefault`, true when it is Listora's default (an account that never saved its
  own gets the default's text, so the app can show it as the starting point), and `layouts`, the
  layouts Listora offers, its default first: each a `DescriptionStyleLayout` with an `id`
  (`default`, `details_list`), a `name` and a `summary` for the seller, and its instructions in
  `depop`. The names and words live on the server, so every app shows the same ones. The layout
  in use is one of them while its `depop` equals that layout's.
- `PUT` saves `depop`, trimmed; one blank after trimming is `422 validation_failed` with the
  field ("Enter a layout, or leave it out to use Listora's default."), and one over 4,000
  characters breaks the contract's schema (also `422`). A body without `depop` goes back to the
  default, and so does saving the default's own text unchanged, so the account keeps getting the
  default's updates.
- The layout is the account's (the shop's voice), so a member who is not its owner or an admin
  changing it gets `403 forbidden` ("Only the account's owner can change the listing layout.").

## Local development

Nothing extra: the fake AI answers from fixtures whatever the layout and the title words
([ai.md](ai.md), "Providers"), so a layout's wording is only seen with the real provider.
`description-style.test.ts` holds each layout's example to its own rules (the default's to
every listing rule), and invented items in the details-list layout, with their measurements, to
Poshmark's and Vinted's limits as each site takes them; `listing-rules.test.ts` holds the
checker and the repair step (three hashtags exactly, Depop's 1,000 with five measurements and
the longest code line, no detail or flaw dropped when a listing is shortened, every flaw
stated, the code line's place), through the analysis with the fake AI too;
`listing-rewrite.test.ts` holds the one rewrite (what is replaced and what never is, the better of
the two, one call, its cost, its time limit, and each way it can fail);
`marketplace-copy.test.ts` holds the fit of the item's own copy to Vinted's
form (at the limit, one over, the hashtags and the details list kept, room for the code line),
through the analysis with the fake AI too; `prompt.test.ts` holds the system prompt to the rules
above; `own-title-words.test.ts` has the golden cases on invented sales, and
`own-title-words.int.test.ts` reads them from Postgres. `description-style.int.test.ts` covers
the API. `StubAPIServer+DescriptionStyle.swift` answers the endpoints for the UI tests, and
`SettingsUITests` covers the screen's name and words, picking a layout, editing it, and going
back to the default.

## Open items

- The stored field and the API still name the layout `depop` and "description style", kept so
  that existing rows and clients keep working; only the words a seller or a developer reads
  were renamed.
- A Vinted listing has no draft of its own from the analysis, so the item's own description
  carries the hashtags a Vinted listing needs.
- How closely the model keeps a layout on the other two sites, and how alive its writing is,
  are only seen with the real provider; the fake AI answers from fixtures.
- A rewrite still says a small thing now and then that nobody told it (a boot's "sturdy sole"),
  most of all for a copy that had no text to start from.
- Under the default, the model often writes the title line into the Depop draft's title and
  leaves it out of the copy; the repair puts it back. A seller's own layout may have no title
  line, so there nothing is added.
- The app decides where the measurement lines go (`MeasurementCopy`): right under the size line
  of the details list; an older build of the app writes them at the list's end.
- The scripts add their code line to every listing they post, the seller's own stock included
  (its system code): it is how a post whose answer was lost is found again rather than posted
  twice ([depop-automation.md](depop-automation.md#finding-a-listing-again)).
- The measurements are one line each inside the details list, on every site, rather than one
  "Measurements:" line.
- The fit of the item's own copy runs when the AI answers. Copy the seller edits afterwards is
  checked, not shortened, when the listing is sent to Vinted.

## Data

- `description_style` (migration `20261028104431_description_style`): one row per account that
  saved its own style, `depop` 1 to 4,000 characters. No row means Listora's default. It is
  deleted with its account.
