# Listing layout (description style)

How Listora's AI writes a seller's listing copy. Each account has a listing layout: the
instructions the item analysis follows when it writes the listing. It starts as Listora's
default, which shapes the Depop draft, and a seller who sells differently picks another of
Listora's layouts or writes their own in Settings. A seller's own layout is used on Depop, on
Poshmark, and on Vinted ("On Poshmark and Vinted" below). The titles also learn from the
seller's own sold items ("Title words" below).

The seller reads "Listing layout" everywhere. The code, the API, and the table still say
"description style", and the field that holds the layout is still `depop`: both names date from
when it shaped the Depop draft only, and renaming them would break the stored rows and the apps
that have the contract ("Settings and the API" below).
The code is `packages/analysis/src/description-style.ts` (the default, the layouts, and the
setting), `own-title-words.ts` beside it, the prompt in `packages/analysis/src/prompt.ts`, each
site's limits in `packages/analysis/src/marketplace-copy.ts`, the API in
`apps/api/src/description-style/`, and the screen in `SettingsFeature/DescriptionStyle/`.
The analysis itself is in [ai.md](ai.md).

## Listora's default style

The default is the structure a working Depop shop's current listings follow, measured on 180 of
them (read only, [read-only.md](read-only.md)). The repository holds only the structure and an
invented example, never a real listing's text. In order:

1. A title line: brand, key details, and item type in title case, then the size ("– Size M"),
   then one emoji matched to the item's main color (🤍 white or cream, 🖤 black, 💙 blue or denim,
   and so on). No hashtags on it.
2. One to three sentences opening with an enthusiastic lead ("Such a cute…"), then the fabric,
   construction, and details.
3. Optionally, a sentence on how to style it or its vibe, with an era or aesthetic (Y2K, boho).
4. A bulleted spec list with "• ", `Brand:` and `Size:` first (sizes spelled out), then color,
   material as percentages, origin, and one feature per line.
5. A hedged condition sentence that points at the photos ("Please review photos for overall
   condition and normal signs of wear."), naming each flaw and where it is.
6. 4 or 5 lowercase hashtags, the brand first, then the item type and the aesthetic.

The tone is warm and upbeat and never mentions shipping, bundles, or offers. The style aims at
500 to 800 characters before the hashtags.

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
  ([measurements.md](measurements.md)), and Listora writes one line each after the list's last
  bulleted line, so they end the details list. The model never guesses a measurement.
- **The item's code.** The automation scripts add the code line just above the hashtags
  ([depop-automation.md](depop-automation.md#finding-a-listing-again)); it carries the item's
  client code when it has one ([clients.md](clients.md)). The system prompt keeps a code out of
  every copy, whatever the style.

The layout aims at 350 to 600 characters, which leaves room for five measurement lines and the
code line inside Depop's limit (a unit test holds its example to that).

A layout other than the default is saved as the seller's own style, word for word, so it is
theirs to edit and a later change to Listora's layout does not rewrite it.

## On Poshmark and Vinted

A seller's own style is their layout on every site that takes one: the same parts in the same
order on Depop, on Poshmark, and on Vinted. Listora's default stays on Depop only, where it was
measured; an account on the default keeps Poshmark's fashion copy and the item's neutral copy.

The style is written once, in Depop's terms, and saved once (`description_style.depop`). The
system prompt tells the model how the other two take it:

- **Poshmark** gets it in its own draft (the `poshmark` variant).
- **Vinted** has no draft of its own: a Vinted listing starts from the item's own title and
  description ([vinted.md](vinted.md)), so the model writes those in the style. The item's own
  copy is therefore the seller's layout too, wherever the app shows it.

Where a site forces a difference:

| Part of the style          | Depop                                                | Poshmark                                                                         | Vinted                                                                |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Title line                 | The description's first line (Depop has no title)    | The title, at most 80 characters; not repeated in the description                | The title, 3 to 100 characters; not repeated in the description       |
| Paragraph and details list | In the description                                   | The same                                                                         | The same                                                              |
| Hashtags                   | Their own field, at most 5, never in the description | No field: the description's last line, each with its `#`                         | The same as Poshmark                                                  |
| Description length         | 1,000 with the hashtags; the draft aims at 929       | 1,500; the draft aims at 1,380                                                   | 2,000; the item's own description is held to 1,809                    |
| The item's code            | A line above the hashtags, added by the scripts      | Poshmark's private SKU field, never the description ([poshmark.md](poshmark.md)) | The description's last line, after the hashtags, added by the scripts |
| Measurements               | Added by the app at the end of the details list      | The same, above the hashtags                                                     | The same as Poshmark                                                  |

- **A title too long for the title field** drops its least telling words; the brand, the item
  type, and the size stay.
- **Hashtags.** Neither Poshmark nor Vinted has a hashtag field, and both show a hashtag typed
  in a description, so the style's hashtags, the same ones as Depop's, end the description. A
  style that asks for none gets no such line. Vinted allows them with one condition: "Do not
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
  the seller's measurements fit in it. Vinted's are enforced in code after the AI answers: the
  schema allows the item's own copy more than Vinted takes, so `fitVintedCopy` holds the title
  to 100 characters and the description to 1,809 (`VINTED_COPY_LIMITS`, `VINTED_DRAFT_LENGTH`:
  2,000 less the 71 its code line takes and the 120 five measurement lines take). It shortens
  between words, keeps the hashtags and the details list, and never fails an analysis
  ([ai.md](ai.md), "The item's own copy is held to Vinted's form"). Copy the seller made longer
  afterwards is still refused with the reason when the listing is sent to Vinted.
- **The measurements.** The app writes them into all three: after the details list's last
  line, which on Poshmark and Vinted is above the hashtags ([measurements.md](measurements.md)).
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
  contact details or links), each site's limits, and Depop's hashtags in their own field come
  first, and the output schema checks the answer as before ([ai.md](ai.md)).
- **Room for the SKU line.** The analysis aims the Depop copy and hashtags at 929 characters
  (`DEPOP_DRAFT_LENGTH`): Depop's 1,000 less the 71 the automation scripts keep for the SKU line
  ([depop-automation.md](depop-automation.md#finding-a-listing-again)). A unit test in
  `@listora/automation` keeps the two numbers in step. The output schema still allows Depop's
  1,000, so a draft a little over is copy the seller shortens on the review, never a failed
  analysis.
- **Analyze once.** A saved style applies to analyses requested afterwards; existing analyses
  keep their copy and are not re-run.

## Settings and the API

Settings > Selling > Listing layout ("How Listora writes your listings on Depop, Poshmark, and
Vinted") shows Listora's layouts under "Start from", the one in use checked, above an editor
filled with the account's layout. The screen says where a layout is used: one of the seller's
own on Depop, Poshmark, and Vinted, Listora's default on the Depop drafts only; each layout's
summary ends with the same ("Used on Depop only.", "Used on Depop, Poshmark, and Vinted.").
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
  which Depop, Poshmark, and Vinted listings follow, or Listora's default, which the Depop draft
  follows), `depopIsDefault`, true when it is Listora's default (an account that never saved its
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
`description-style.test.ts` holds each layout's example to its own rules, and invented items in
the details-list layout, with their measurements, to Poshmark's and Vinted's limits as each
site takes them; `marketplace-copy.test.ts` holds the fit of the item's own copy to Vinted's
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
- How closely the model keeps a layout on the other two sites is only seen with the real
  provider; the fake AI answers from fixtures.
- The measurements are one line each inside the details list, on every site, rather than one
  "Measurements:" line.
- The fit of the item's own copy runs when the AI answers. Copy the seller edits afterwards is
  checked, not shortened, when the listing is sent to Vinted.

## Data

- `description_style` (migration `20261028104431_description_style`): one row per account that
  saved its own style, `depop` 1 to 4,000 characters. No row means Listora's default. It is
  deleted with its account.
