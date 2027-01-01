# Measurements (iPhone review)

The seller adds an item's garment measurements on the review: pit to pit, length, waist, inseam,
and rise, laid flat. Buyers ask for them before buying vintage and denim, so they also go into
the item's Depop, Poshmark, and Vinted descriptions, the three sites a seller's own listing
layout is used on ([description-style.md](description-style.md)). They are saved in the item's
existing `measurements` detail ([items.md](items.md)); this feature adds no endpoint or table.

Where the code lives:

- `apps/ios/Packages/Core/Sources/Core/Measurements/`: the measurements the review asks for and
  which fit each category (`MeasurementKind`), one measurement and its text (`ItemMeasurement`),
  and writing them into a description (`MeasurementCopy`). Core, so the List flow
  (`InventoryFeature`'s `SuggestedCopy`) writes them the same way.
- `ReviewFeature`: the form's measurements and the keypad entry (`ReviewMeasurements.swift`), the
  view model (`ReviewFlowModel+Measurements.swift`), the section and the keypad sheet
  (`MeasurementsSection.swift`), and the spoken rule (`VoiceCorrectionParser+Measurements.swift`).

## How it works

- **Only what fits the category.** Tops and outerwear: pit to pit and length. Bottoms: waist,
  inseam, rise, and length (skirts: waist and length). Dresses: pit to pit, waist, and length
  (jumpsuits and rompers: all five). Activewear, swimwear, sleep and lounge, and suits and sets by
  their subcategory (`MeasurementKind.fitting`). Shoes, intimates, bags, accessories, jewelry,
  home, and an item without a category get no section. A measurement the item already has stays
  in the list after its category changes, so a value is never hidden.
- **Typed on the keypad.** Tapping a row opens the in-app number pad (the cost screen's keys, no
  system keyboard) with where to measure; up to three whole digits and two decimals (21.25).
  Save keeps it, Remove (when it has a value) clears it, Cancel changes nothing. New
  measurements are in inches; one the item has in centimeters keeps its unit.
- **Or spoken.** The review's mic takes "pit to pit 21", "p2p twenty two", "inseam thirty and a
  half", "length 27 point 5", "waist 40 cm", and several in one breath ("pit to pit 21 length
  28"). Each is a chip like any other change ([voice.md](voice.md)): nothing changes until the
  seller accepts it, and undo puts the earlier value back. A phrase that only mentions a
  measurement ("high rise", "length is cropped") is not one; it goes to the text model as before.
- **Saved with Continue.** Measurements are the seller's edits to the details, sent with the
  others in Continue's `replaceItem` (provenance "You"). A failed save keeps them on the review
  and shows the error, so Continue tries again.
- **Under the size, on the item's own screen.** A saved item's Details list its measurements
  right under its Size, in the order a buyer reads them for the category
  (`Item.orderedMeasurements`), since a buyer reads the measurements as the size. They are
  changed with Edit. The website's item page lists them the same way
  (`apps/web/src/features/items/measurements.ts`).
- **Into the description, on Depop, Poshmark, and Vinted.** Listora writes one spec line per
  measurement in the order a buyer reads them for the category, in the description's own style
  ([description-style.md](description-style.md)): with the bullet of its details list
  (`• Pit to pit: 21"`), right under the list's size line (`• Size: Medium`, however the layout
  labels it: `- Tagged size: 32`). A list with no size line gets them after its last line, and a
  description with no bullets as its own lines at the end. Writing again replaces the lines
  Listora wrote (and any line the seller typed for a measurement being written), so a changed or
  removed measurement changes the copy and nothing is listed twice. A draft listing that already
  exists and a listing already on a shop keep their copy: the lines are placed when a listing's
  text is filled, never afterwards. eBay's and Mercari's copy is unchanged
  (`MeasurementCopy.marketplaces`).
- **Where each site takes them.**

  | Site     | Which copy                                                                                              | Where the lines land                                                                                                     | The limit they count toward                               |
  | -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
  | Depop    | The Depop draft, on the review and when the List flow fills it                                          | Under the size line of the details list; the hashtags are a field of their own                                           | 1,000 with the hashtags and the code line                 |
  | Poshmark | The Poshmark draft, on the review and when the List flow fills it                                       | Under the size line of the details list, above the hashtags that end the description                                     | 1,500; the item's code is in Poshmark's private SKU field |
  | Vinted   | The item's own description, which a Vinted listing starts from, when the List flow or List all fills it | The same as Poshmark; the scripts add the code line after the hashtags when the listing is sent ([vinted.md](vinted.md)) | 2,000 with the code line                                  |

  A description with no bullets that ends with a line of hashtags (Poshmark and Vinted have no
  hashtag field, so a seller's layout ends the description with them) gets the measurements
  above that line, so the hashtags stay last.

- **Room is kept for them.** Five lines of the longest kind take 120 characters
  (`MEASUREMENT_LINES_RESERVE` in `packages/analysis/src/marketplace-copy.ts`). The analysis
  holds the Depop copy and its hashtags to 1,000 less that room and the 71 characters of the
  code line ([description-style.md](description-style.md#listing-rules)), writes the Poshmark
  description within 1,500 less that room, and the item's own description
  within 2,000 less that room and the 71 characters of the code line; the item's own copy is also
  held to it in code after the AI answers ([ai.md](ai.md)), so a Vinted listing with every
  measurement and its code line fits Vinted's 2,000. The lines still count toward each site's
  limit like any copy: a description the seller made longer shows the review's usual warning
  (Depop, Poshmark), or is refused with the reason when the listing is sent (Vinted).
- **On the review.** The Depop and Poshmark copy show the lines at once, and the seller's own
  edited copy gets them too. Vinted has no copy of its own on the review; its listing gets them
  when it is filled.

## Local development

Nothing extra: no credential, no server change. `MeasurementCopyTests` (Core) covers the copy on
each site (a seller's layout with its hashtags, the size line however it is labeled, a list
without one, a description without bullets, the room the lines take) and the categories;
`ReviewMeasurementsTests` (ReviewFeature) covers the spoken rule, the keypad entry, the section's
rows, the save, the copy on the review, undo, and a failed save. `ItemMeasurementsTests`
(InventoryFeature) and `ItemMeasurementsUITests` cover the item's screen, and
`measurements.test.ts` with `ItemPage.test.tsx` the website's page.
On the server side, `description-style.test.ts` holds invented items in the details-list layout,
with five measurement lines, to each site's limit, and `marketplace-copy.test.ts` holds the room
kept for them. Fixtures are invented.

## Open items

- The server's text model (`interpretVoiceCorrection`) does not return measurements; the phone's
  parser reads them.
- The batch rapid review has no measurements section yet.
- eBay item specifics and Mercari's copy do not carry the measurements; they could later.
- The lines are written by the app (`MeasurementCopy` in Core), not the server, so the web
  version will need the same rule on the server or in its own code once it fills a listing's
  text. The order and the names of the measurements are in both already (`ItemMeasurement` in
  Core, `measurements.ts` on the web), to be kept the same.
- The website's Edit has no measurement fields: they are set on the iPad.

## Data

No tables of its own: the item's `measurements` detail ([items.md](items.md)).
