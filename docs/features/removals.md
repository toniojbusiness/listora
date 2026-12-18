# The typed confirmation before a removal

Before the app or the website ends a listing on a shop, or deletes, hides, or wipes something in
Listora, it asks one question, the same everywhere: a plain sentence that says what will happen
on the shop and in Listora and what will not, then a box where the seller types the word
**remove**. Only then does the button that goes ahead work. Keeping things as they are takes one
tap: the keep button, Cancel, a swipe down in the app, Escape or a click outside on the website.

It exists because a seller once ended real listings by following an unclear message. A tap can
slip; a typed word cannot.

The server asks the same question ([shop-removal.md](shop-removal.md#before-anything-is-removed)):
it ends a listing, or deletes an item, a shop's link, a client, or the account, only for a
request that carries the word the seller typed, in the header `Listora-Confirm: remove`. The app
that was installed before this box has no way to send it: there the first tap only says what
would happen, and the same tap again does it.

## Where the code lives

| Piece                                                                                  | Where                                                                                      |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The app's question: `RemovalConfirmation`, `removalConfirmation(_:perform:)`           | `apps/ios/Packages/DesignSystem/Sources/DesignSystem/Components/RemovalConfirmation.swift` |
| Each feature's sentences: `InventoryRemovals`, `PickupRemovals`, `ClientRemovals`, ... | `<Feature>/Model/*Removals.swift` (Add Item and Settings: at the feature's root)           |
| The word on a confirmed removal's requests: `TypedRemoval`, `TypedRemovalMiddleware`   | `apps/ios/Packages/APIClient/Sources/APIClient/TypedRemoval.swift`; wired in `RootView`    |
| The website's question: `RemovalDialog`, `isRemovalWord`                               | `apps/web/src/design/components/Dialog.tsx`                                                |

## Rules

- **One component.** A screen never builds its own confirmation for a removal. The app's is a
  sheet (`RemovalConfirmation`), the website's a dialog (`RemovalDialog`); both take a title (the
  question), a message, the button or buttons that go ahead, and the button that keeps things.
- **The sentence** says what happens on the shop, what happens in Listora, and what does not
  happen, in the words of the glossary (`docs/features/wording.md`): shop, listing, for sale, end
  the listing, delete from Listora. It names the shop, the code, or the count where the screen
  knows it.
- **The word** is `remove`, in any capitals, with spaces, quotes, or a full stop around it (a
  keyboard capitalizes the first letter). The box is never filled in for her, and its
  placeholder is never the word itself. It is asked for again each time the question is.
- **The buttons that go ahead** are off until the word is there. Return in the app's box does
  nothing; Enter on the website goes ahead only once the word is typed. A choice that removes
  nothing ("Check the items" instead of discarding their photos) works without the word.
- **Keeping is easy.** The keep button is named for what stays ("Keep it for sale", "Keep the
  client") and is the brand-filled one in the app.
- **A swipe to delete** opens the question; the row stays until she has answered.
- **The word goes with the removal.** In the app, what a confirmed removal does runs with the
  word bound (`TypedRemoval`), so every change it sends, and those of the tasks it starts, carry
  `Listora-Confirm`; reads never do, and nothing outside a confirmed removal sends it. "Try
  again" on a bulk End or Delete repeats the confirmed removal and carries the word again. On
  the website each call made from the question's own button passes `TYPED_REMOVAL`
  (`src/api/client.ts`). A test that asks the API itself to end a listing or unlink a shop
  (`E2EStack.endListing`, `E2EStack.unlink`) sends the word too.

## What asks

The app:

| Action                                                | Screen                           | On her shop                                             |
| ----------------------------------------------------- | -------------------------------- | ------------------------------------------------------- |
| End listing                                           | Item, a shop's card              | Ends that listing (a task where she lists by hand)      |
| End all                                               | Item                             | Ends the item's listing on each shop named              |
| End the listings (of chosen items)                    | Inventory, select mode           | Ends every listing of those items; asked nothing before |
| Delete (chosen items)                                 | Inventory, select mode           | Only "End the listings, then delete" ends them          |
| Returned (give back to its client)                    | Pickups, a pickup's page         | Ends the item's listings                                |
| Take down (a returned item still for sale)            | Pickups, a pickup's page         | Ends the item's listings; asked nothing before          |
| Unlink                                                | Link accounts                    | Nothing; Listora deletes what it has from it            |
| Delete my account                                     | Settings                         | Nothing; the listings stay for sale                     |
| Delete client; remove a signed agreement              | Edit client; a client's page     | Nothing                                                 |
| Move, when it takes codes away                        | Move items (item sheet, To sort) | Nothing; asked nothing before                           |
| Cancel sale; Record return                            | Sale                             | Nothing                                                 |
| Save (a change to a sale on a paid statement)         | Edit sale                        | Nothing; the paid statement stays as it was paid        |
| Delete an expense; delete a supplies purchase (swipe) | Expenses; Supplies               | Nothing; asked nothing before                           |
| Undo payout; Go back to the estimate                  | Statement; a sale's payout       | Nothing; the second asked nothing before                |
| Delete pickup                                         | A pickup's page                  | Nothing                                                 |
| Dismiss task; Hide this offer                         | Task                             | Nothing                                                 |
| Delete rule                                           | Price drop                       | Nothing                                                 |
| Delete bin                                            | Bin                              | Nothing                                                 |
| Unpack this order; remove its package photo           | Pack check                       | Nothing; both asked nothing before                      |
| Delete draft (menu, and a swipe on its row)           | Add Item                         | Nothing; the swipe asked nothing before                 |
| Remove photo (a draft's, a batch's)                   | Add Item                         | Nothing                                                 |
| Remove photo (a saved item's)                         | Edit item                        | Nothing; a listing keeps the photos it has there        |
| Delete batch; discard a batch's new photos            | Add Item                         | Nothing                                                 |
| Delete a backup file                                  | Backup                           | Nothing                                                 |
| Remove the profile photo                              | Edit profile                     | Nothing; asked nothing before                           |

The website (nothing there touches a shop): Delete client, Delete pickup, Delete a supplies
purchase, Save on a sale that is on a paid statement, Undo payout, Go back to the estimate, and
Move when it takes codes away. The last two asked nothing before.

## What does not ask for the word, and why

- **A step she just made and can make again with one tap**: Undo on a return and on a sent
  client update, Take out of a bin, Don't put back for sale, Don't import, Skip on the cost step. Nothing is
  lost that the same tap does not bring back.
- **Photos not kept yet**: closing the item camera with photos taken (it keeps its own "Discard
  photos?" question) and removing the last photo in the camera, which is the shutter's undo.
- **A value cleared in a form before Save** (a measurement, a detail set to None, a field emptied
  in Edit item): Cancel still brings it back.
- **Settings that are switches**: Sign out, turning the weekly backup off, Relist on Depop,
  revoking an invite (her access can be restored). Each keeps the question it had.
- **Decline on an offer**: it answers a buyer and removes nothing of hers. It keeps its question.
- **Finishing a thrift run without checking out**: a hidden feature; it keeps its question.

## Tests

- The word and the choices: `RemovalConfirmationTests` (DesignSystem), `Dialog.test.tsx`
  (`RemovalDialog`), and in a real browser `gallery.spec.ts`.
- The sentences: `InventoryRemovalsTests`, the pickups and move tests in `PickupsFeatureTests`
  and `ItemMoveModelTests`.
- The word on the requests: `TypedRemovalTests` (APIClient).
- Nothing she set changes until she confirms: `ItemMoveModelTests` ("a move names the codes it
  takes away ...": the item keeps its code and nothing is sent) and the website's
  `clients.test.tsx` ("Check codes: the item sheet types a code, and an item moved to My own
  leaves": the item keeps `JR007` until the word is typed).
- Every UI test that removes something answers the question through `confirmRemoval(_:)`
  (`ListoraUITests/Removal.swift`); the website's tests through `typeRemove`.

## Open items

- **The sentence is the client's.** The server knows more in places (which shops a return ends,
  how many listings), and its refusal carries its own words for this box (`fieldErrors[0]`,
  `field: "listora-confirm"`). The box does not ask for them yet: it would take a first request
  without the word, which the box replaces.
- **A task that ends a listing** ("still for sale") is answered by the server's question, as in
  the installed app (the same button again), until the task's screen shows this box.
