# A listing that did not go through

When a listing (or a put back for sale) fails, the seller sees more than a sentence and a Retry:
the listing's details as the shop was given them, so she can check them, correct what is wrong,
and try again. This page is the server's part; the screens are in the app and on the website.

The owner, 2026-12-18: "when an item fail to list, the listing details should pop up so the
person can check and make sure things are filled in correctly".

## What the server says: `listFailedPosts`

`GET /v1/failed-posts` (`apps/api/src/failed-posts/`) answers the listings whose newest change
that was not canceled is a `create` or `relist` that `failed`, on items that can still be
listed, newest first, a page at a time; `itemId` and `listingId` narrow it. It is a read: it
writes nothing, queues nothing, and hands nothing to the seller's device
(`failed-posts.int.test.ts` compares every row of hers before and after).

Each `FailedPost` carries:

- `id` (the failed change's operation id) and `failedAt`: a later try that fails again keeps
  the id and moves the time, so the two together tell one failure from the next;
- the item (code, title, cover), the shop and its name, `title` ("Couldn't list it on Depop")
  and `message`, the sentence the listing's row shows;
- `tryAgain`: how trying again sends it. `retry` is `retryOperation` with `id`; `publish` and
  `relist` are the listing's own actions, for a listing Listora's own check refused (that
  failure has no Retry, [operations.md](operations.md)). Absent for a read-only shop;
- `canChange`, with a `note` when it is false (see "What Try again sends");
- `fields`: the shop's own form.

### The form

`listingFormFields` (`packages/automation/src/listing-form/fields.ts`) builds each shop's form
from the same payload its scripts fill (`buildDepopAutomationPayload`, `buildPoshmarkPayload`),
so what she checks is what the shop was given:

| Shop     | Fields, in the form's order                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Depop    | Photos, Description (the whole text: her words, the line with the item's code, the hashtags), Category, Size, Brand, Condition, Colours, Material, its smaller pickers, Price |
| Poshmark | Photos, Title, Description, Category, Size, Condition, Brand, Colors, Original price, Listing price                                                                           |
| Others   | Photos, Title, Description, Size, Brand, Price                                                                                                                                |

Each field has the form's own label, the value as the next try sends it (absent when Listora
fills nothing there), a `state`, a `reason` when refused, and an `editor`. The refused fields
come first; the rest keep the form's order.

### What the record says of each field

`formVerdicts` (`listing-form/refusal.ts`) reads what the failed change already keeps. Nothing
is recorded a second time.

| The failure                                                                              | Where the fields are named                                                            | The other fields |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------- |
| Listora's own check, before anything is sent (`validation_failed`)                       | the last step's `issues` (`item.sizeLabel`, `variant.categoryRef`), with its sentence | `unknown`        |
| The shop kept changing a field (`form_not_kept`)                                         | what the script saw at its last look (`seen` on the run's last step)                  | `kept`           |
| The shop marked or emptied a field at Post (`form_refused`, its own `validation_failed`) | the failure's sentence, in the scripts' own words ("the brand", "Brand: ...")         | `kept`           |
| Anything else (ran out of tries, a page that never answered)                             | nowhere                                                                               | `unknown`        |

`kept` means the shop's form showed the field as Listora filled it: the script reads every field
back before it posts. A field whose value now differs from what the failed try sent is
`changed`: no try has sent that value yet. A shop with no such record (Poshmark today, beyond
Listora's own check) answers the same shape with `unknown`.

The third row reads a sentence because the scripts keep no other record of a field the shop
marked. The follow-up is for the scripts to say those fields the way `seen` says the ones a form
did not keep; the sentence reader then has nothing left to do.

### Whose a field is to change

`editor` names the screen the seller already has: `item` (the item's own details: size, brand,
condition, colours, material), `photos` (the item's photos), or `listing` (this listing's own
text for its shop: title, description, hashtags, category, price). Nothing is corrected by
itself and her words are never rewritten: a change is hers, made on those screens, and is the
same change it would be on the item's own screen. A field of the item's own says so when the
item has a listing on another shop (`alsoChanges`): the item changes for every shop, a listing
already for sale keeps what it has there, and one not sent yet goes with the change.

The listing's own text is changed as a draft's is (`replaceListingDraft`), so it has an editor
only while the listing is a draft; a put back for sale that failed shows it without one.

## What Try again sends

Before this, Retry queued the failed change again with the content it was first queued with, so
a correction saved after the failure never reached the shop, and the listing's own text could
not be changed at all once a listing had been tried.

Now a failed listing or put back for sale goes again as the item and the listing are now, when
every earlier try is known to have left nothing on the shop:

- `mayBeOnMarketplace` (`packages/operations/src/history.ts`) is `mayHaveSentBefore`, except that
  a try the script itself answered "not yet" for (Depop marked the form and stayed on it,
  `form_not_ready`) left nothing either. The step that follows still reads the listing back
  first; only what is sent after it differs.
- `retryOperation` then takes `RetryOptions.currentContent`, which the API builds as a publish
  does (`currentListingContent`, `apps/api/src/listings/actions.ts`): the item, its photos, the
  listing's own text, checked against the shop's rules (`422 validation_failed` when they refuse
  it) and against the item still being one to list. The change's history says so
  (`content: 'current'` on the retry's entry).
- `replaceListingDraft` takes a draft whose every change failed that way (`mayBeOnShop`), where
  it used to refuse any draft that had been tried.

A try that may have reached the shop (its answer was lost, or the script stopped at its Post) is
as before: the retry reads the shop first and sends what was queued, because a copy may be
there to compare with. `canChange` is then false, the fields have no editor, and `note` says why.

## The website

The website lists nothing itself (listing, ending, and repricing stay in the app), so it has
the item's Edit and Edit photos and no screen for a listing's own text. A failed listing's
details there (`apps/web/src/features/items/FailedListingDialog.tsx`) are the same read:

- **From the item's page.** A shop's card whose newest change is a listing that failed has
  "Check details".
- **By itself.** The inventory and an item's page look for failed listings every 30 seconds
  while their tab is showing (`FailedListings`; four times as long after a look that failed).
  What had already failed when the page was opened is not news; one that fails after that
  opens its details, and several open one short list. A wrong or missing answer shows nothing.
- **The details.** The fields as the server orders them. The item's brand, size, and condition
  open Edit item; the photos open Edit photos; the listing's own text, and the item's colors and
  material, say "You can change it in the Listora app."
- **Try again** sends `tryAgain` (the retry, or the listing's publish or relist) with one
  `Idempotency-Key` for the try, says so in a toast, and closes. Depop and Poshmark run in the
  Listora app, so the try is taken there the next time it is open. **Not now** closes and asks
  nothing of the server.

## The app installed before this

The app on the seller's iPad shows the failure's sentence under the shop and a Retry. It was
built before `listFailedPosts` and never calls it, and every answer it does get is the one it
got before (`installed-app.int.test.ts`, held to answers recorded on main 19b410cd; the one
added key, in the retry's history entry, is named there).

Two things reach it through the server:

- its Retry now sends what she corrected on the item's Edit screen, under the rule above;
- where a failure's sentence names a field that screen changes (the size, brand, condition,
  colours, material, photos), the row's sentence ends with where: "To change the brand, tap Edit
  on the item's screen." (`whereToCheck`, `failed-posts/words.ts`). The stored sentence is not
  rewritten; the listing's own text has no screen in that build after a failed listing, so
  nothing is said of it.

## The app

The app (iPhone and iPad; it reaches the seller with the next cable install) reads
`listFailedPosts` every 15 seconds while it is open (`FailedPostsModel`, followed from
`RootView`).

- **By itself.** What had already failed when the app was opened is not news and opens
  nothing. A listing that fails after that opens its details once; several that fail at once
  open one short list ("2 could not be listed on Depop") whose rows each open their own details.
  Never one sheet per failure, and never over another sheet: while anything else is up over the
  app (`PresentedOverApp`), the failures wait for the next look.
- **At any later time.** A shop's card on the item's screen has "Check details" right after
  what sends the listing again (its Retry, or its List or Relist).
- **The details** (`FailedPostDetailsView`). The item, the failure's sentence, then the shop's
  form as the server orders it: the refused fields first, each on a tinted card with why; a field
  the shop kept says "Fine"; one she changed since says "Changed, not sent yet". A field with an
  editor has a "Change ..." button that opens the screen that already changes it: Edit item for
  the item's own fields and its photos, and the List flow's own review of that one listing for
  its title, description, price, and category (`ListingFlowModel(correcting:)`, which saves the
  draft and sends nothing). After either closes, the details are read again.
- **Try again** sends the listing through `tryAgain` (`retryOperation`, or the listing's
  `publish` or `relist`) and closes the details; the item's screen shows its progress. A refusal
  ("Depop needs one of its sizes...") shows above the fields. **Not now** closes the details
  and does nothing else: the listing keeps its Retry.

## Tests

- `packages/automation/src/listing-form/*.test.ts`: each shop's form, and what each kind of
  record says of its fields.
- `apps/web/src/features/items/FailedListings.test.tsx`: the website's details, what opens by
  itself, Try again, and that only reads are made until she changes something or tries again.
- `apps/api/src/failed-posts/failed-posts.int.test.ts`: on the fake Depop, with the real scripts
  on the seller's device: a failure that names a field, one that names none, one the shop kept
  changing, several at once, a correction followed by Try again that goes through, and one
  closed without a change, which stays as it was with its Retry.
- `apps/api/src/failed-posts/installed-app.int.test.ts`: the installed app's answers.
- `packages/operations/src/history.int.test.ts`: when a listing may be on the shop.
- `apps/ios/Packages/Features/Tests/InventoryFeatureTests/FailedPostsTests.swift` and
  `FailedPostDetailsTests.swift`: what opens by itself and when, the details, Try again, the
  listing's review as its editor, and that only reading happens until she changes something.
